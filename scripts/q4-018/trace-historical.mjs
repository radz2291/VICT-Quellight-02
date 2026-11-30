import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mastraThreadIdForConversation } from '@victframework/mastra';
import { fixtureDsn, withDatabase } from '../q4-014/database.mjs';

const require = createRequire(import.meta.url);
const runtime = pathToFileURL(require.resolve('@victframework/runtime'));
// The historical JSON bytea envelope belongs to the installed indexed adapter.
// Decode with the exact pinned VICT codec inside a read-only SQL snapshot.
const { restoreRuntimeStoreSnapshot } = await import(new URL('./store-snapshot.js', runtime));
function indexedRecord(bytes) {
  const record = [];
  restoreRuntimeStoreSnapshot(JSON.parse(bytes.toString('utf8')), 'VHOST003-indexed-record@1', { record });
  assert.equal(record.length, 1);
  return record[0];
}

const [previousRun, postgresLog, output] = process.argv.slice(2);
assert.ok(previousRun && postgresLog && output,
  'Usage: node --preserve-symlinks scripts/q4-018/trace-historical.mjs PREVIOUS_RUN POSTGRES_LOG NEW_REPORT_JSON');
const parse = async file => JSON.parse(await readFile(file, 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const textOf = content => content.parts?.filter(part => part.type === 'text').map(part => part.text).join('') ?? content.content ?? '';
const utf16be = text => Buffer.from(text, 'utf16le').swap16();
const product = 'quellight_product_v1';
const ops = 'quellight_ops_v1';
const namespace = 'quellight-v1';

const previous = await parse(join(previousRun, 'paired-private.json'));
assert.equal(previous.commit, '701df71a52b26416f7e426c51bb864a1d3549121');
assert.equal(previous.mode, 'authorized-zai');
const faults = (await readFile(postgresLog, 'utf8')).split(/\r?\n/u).flatMap(line => {
  const match = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3}) ([+-]\d\d) \[(\d+)\] FATAL:  terminating connection due to (transaction timeout|idle-in-transaction timeout)$/u.exec(line);
  if (!match) return [];
  const [, date, time, zone, pid, reason] = match;
  return [{ at: new Date(date + 'T' + time + zone + ':00').toISOString(), backendPid: Number(pid), reason }];
});

async function turnWitnesses(client, turnId, actorId, outputText) {
  const { rows: [turn] } = await client.query(`SELECT conversation_id,execution_state,error_code,created_at,updated_at,
    published_sequence,output_text,input_text FROM ${product}.conversation_turns WHERE turn_id=$1 AND actor_id=$2`,
  [turnId, actorId]);
  assert.ok(turn);
  const { rows: fragments } = await client.query(`SELECT sequence,delta FROM ${product}.turn_fragments
    WHERE turn_id=$1 ORDER BY sequence`, [turnId]);
  const fragmentText = fragments.map(item => item.delta).join('');
  const streamId = 'stream:' + turnId;
  const { rows: [head] } = await client.query(`SELECT is_open,payload FROM ${ops}.turn_head WHERE namespace=$1 AND key_bytes=$2`,
    [namespace, utf16be(turnId)]);
  const { rows: [clock] } = await client.query(`SELECT seq FROM ${ops}.stream_clock WHERE namespace=$1 AND stream_key=$2`,
    [namespace, utf16be(streamId)]);
  const { rows: ledger } = await client.query(`SELECT seq,payload FROM ${ops}.stream_events
    WHERE namespace=$1 AND stream_key=$2 ORDER BY seq`, [namespace, utf16be(streamId)]);
  const indexed = indexedRecord(head.payload);
  assert.equal(indexed.turnId, turnId);
  assert.equal(indexed.threadId, mastraThreadIdForConversation(turn.conversation_id));
  assert.equal(indexed.actorId, actorId);
  const { rows: native } = await client.query(`SELECT role,content,"createdAt" FROM quellight_memory_v2.mastra_messages
    WHERE thread_id=$1 AND "resourceId"=$2 ORDER BY "createdAt",id`, [indexed.threadId, 'vict-actor-' + actorId]);
  const nativeText = native.map(item => ({ role: item.role, text: textOf(JSON.parse(item.content)) }));
  const { rows: [lease] } = await client.query(`SELECT fence,expires_at,owner_id IS NOT NULL AS has_owner
    FROM ${ops}.coordination WHERE namespace=$1 AND scope_id=$2 AND actor_id=$3`,
  [namespace, 'quellight:conversation:' + turn.conversation_id, actorId]);
  const { rows: [recovery] } = await client.query(`SELECT EXISTS (SELECT 1 FROM ${product}.recoverable_conversation_turns
    WHERE conversation_id=$1 AND actor_id=$2) AS eligible`, [turn.conversation_id, actorId]);
  const instant = timestamp => timestamp == null ? null : new Date(timestamp).toISOString();

  return {
    product: { state: turn.execution_state, errorCode: turn.error_code, admittedAt: turn.created_at,
      lastWriteAt: turn.updated_at, publishedSequence: Number(turn.published_sequence),
      terminalTextBytes: turn.output_text === null ? null : Buffer.byteLength(turn.output_text),
      terminalTextMatchesSdk: turn.output_text === outputText,
      textFragments: fragments.length,
      fragmentSequenceRange: fragments.length ? [Number(fragments[0].sequence), Number(fragments.at(-1).sequence)] : null,
      fragmentTextBytes: Buffer.byteLength(fragmentText), fragmentTextSha256: sha(fragmentText),
      nonemptyFragmentTextIsSdkPrefix: fragmentText.length ? outputText.startsWith(fragmentText) : null },
    indexed: { state: indexed.status, isOpen: head.is_open, lastWriteAt: instant(indexed.updatedAt),
      terminalAt: instant(indexed.terminalAt),
      streamClock: Number(clock?.seq ?? 0),
      durableMilestones: ledger.map(row => {
        const entry = indexedRecord(row.payload);
        return { sequence: Number(row.seq), kind: entry.kind,
          at: new Date(entry.createdAt).toISOString() };
      }) },
    native: { inputWitnesses: nativeText.filter(item => item.role === 'user' && item.text === turn.input_text).length,
      matchingAssistantWitnesses: nativeText.filter(item => item.role === 'assistant' && item.text === outputText).length },
    conversationRecovery: { eligibleAtAudit: recovery.eligible,
      lease: lease ? { fence: Number(lease.fence), expiresAt: lease.expires_at, ownerRecorded: lease.has_owner } : null },
  };
}

const results = [];
for (const pair of previous.pairs) {
  for (const arm of ['off', 'on']) {
    const run = pair[arm];
    if (run.status !== 'incomplete') continue;
    const failure = /^GET \/api\/turns\/(quellight:[0-9a-f-]+)\/events\?after=(\d+) returned 503 (\{.*\})$/u.exec(run.failure.message);
    assert.ok(failure);
    const [, turnId, after, errorBody] = failure;
    const { code: readCode } = JSON.parse(errorBody);
    assert.equal(readCode, 'CONVERSATION_UNAVAILABLE');
    assert.match(run.retainedSyntheticDatabase, /^q4_014_q16_eval_[a-f0-9]{24}$/u);
    assert.match(pair.id, /^[a-f0-9]+$/u);
    const folder = join(previousRun, pair.id + '-' + arm);
    const session = await parse(join(folder, 'session.json'));
    assert.equal(session.database, run.retainedSyntheticDatabase);
    assert.equal(session.mode, 'authorized-zai');
    const capture = (await readFile(join(folder, 'model-trace.ndjson'), 'utf8')).trim().split(/\r?\n/u).map(line => JSON.parse(line));
    const finishes = capture.filter(event => event.kind === 'sdk-output');
    const completed = finishes.at(-1);
    assert.ok(completed.text);
    const input = capture.find(event => event.kind === 'sdk-input' && event.id === completed.id);
    const wire = capture.find(event => event.kind === 'wire-input' && event.sdkId === input.id);
    const status = capture.find(event => event.kind === 'wire-status' && event.wire === wire.wire);
    const end = capture.find(event => event.kind === 'wire-end' && event.wire === wire.wire);
    assert.equal(status.status, 200);
    const prior = run.turns.at(-1);
    const priorFinish = prior ? finishes.at(-2) : null;
    if (prior) assert.equal(priorFinish.text, prior.reply);
    const witnesses = await withDatabase(fixtureDsn(session.database, session.pgPort), async client => {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      try {
        const { rows: [subject] } = await client.query(`SELECT actor_id FROM ${product}.conversation_turns WHERE turn_id=$1`, [turnId]);
        assert.equal(subject.actor_id, 'c1000000-0000-4000-8000-000000000014');
        const failed = await turnWitnesses(client, turnId, subject.actor_id, completed.text);
        const earlier = prior ? await turnWitnesses(client, prior.turnId, subject.actor_id, prior.reply) : null;
        return { failed, earlier };
      } finally {
        await client.query('ROLLBACK');
      }
    });
    results.push({
      caseId: pair.caseId, repeat: pair.repeat, arm, stage: prior ? 'clarification-continuation' : 'initial',
      turnId, authenticatedObservation: { status: 503, code: readCode, after: Number(after), exactTimeRecorded: false },
      provider: { model: wire.payload.model, http: status.status, wireInputAt: new Date(wire.at).toISOString(),
        responseAt: new Date(status.at).toISOString(), wireEndAt: new Date(end.at).toISOString(),
        sdkFinishAt: new Date(completed.at).toISOString(), elapsedMs: completed.at - wire.at,
        sdkPublicTextBytes: Buffer.byteLength(completed.text), sdkPublicTextSha256: sha(completed.text) },
      databaseTimeoutsDuringRequest: faults.filter(fault => Date.parse(fault.at) >= wire.at && Date.parse(fault.at) <= completed.at)
        .map(fault => ({ ...fault, beforeSdkFinishMs: completed.at - Date.parse(fault.at), attribution: 'shared local log, backend only' })),
      ...witnesses.failed,
      previousSettledTurn: prior ? { turnId: prior.turnId, sdkFinishAt: new Date(priorFinish.at).toISOString(),
        ...witnesses.earlier } : null,
    });
  }
}
assert.equal(results.length, 3);
const report = { schema: 'quellight.q4-018.historical-turn-trace@1', application: previous.commit,
  providerRequestsIssuedByTrace: 0, databaseWritesIssuedByTrace: 0, results };
await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log('Wrote a read-only audit of three retained qualification turns.');
