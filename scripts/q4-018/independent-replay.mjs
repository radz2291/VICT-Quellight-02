import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createIndexedPostgresStores } from '@victframework/store-postgres';
import { fixtureDsn, settings, withDatabase } from '../q4-014/database.mjs';
import { fixtureClient, until } from '../q4-014/http.mjs';

const [session, output] = process.argv.slice(2);
assert.ok(session && output, 'Use independent-replay.mjs SESSION_JSON REPORT_JSON');
const sender = await fixtureClient(session);
const reopened = await fixtureClient(session);
const anonymous = await fixtureClient(session);
assert.match(sender.config.database, /^q4_014_q18_independent_[a-z0-9_]+$/);
assert.equal(sender.config.mode, 'deterministic-fixture');
const connectionString = fixtureDsn(sender.config.database, sender.config.pgPort);
const installed = await createIndexedPostgresStores({ ...settings, connectionString });
const faultPath = join(dirname(session), 'independent-faults.ndjson');
const hash = text => createHash('sha256').update(text).digest('hex');
const result = { schema: 'quellight.q4-018.independent-replay@1', passed: false,
  transport: 'deterministic installed application fixture', externalProviderRequests: 0,
  runtime: { node: process.versions.node, sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() },
  sourceDigests: {}, steps: [] };
const save = () => writeFile(output, JSON.stringify(result, null, 2) + '\n');

async function rows(path) {
  try { return (await readFile(path, 'utf8')).split('\n').filter(line => line.trim()).map(line => JSON.parse(line)); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
const capture = () => rows(sender.config.trace);
const faults = turnId => rows(faultPath).then(items => items.filter(item => item.turnId === turnId));
const foreground = items => items.filter(item => item.kind === 'sdk-input' && item.role === 'conversation');
const deadline = { timeout: 35_000, interval: 125 };
const arm = (what, turnId) => sender.request('/__q4_014/independent-' + what + (turnId ? '?turn=' + encodeURIComponent(turnId) : ''),
  { method: 'POST', operator: true });
const events = (client, turnId, after = 0, accept = [200]) =>
  client.request('/api/turns/' + turnId + '/events?after=' + after, { accept });
const post = (client, conversation, request, accept = [202]) => client.request('/api/conversations/' + conversation.id + '/turns',
  { method: 'POST', body: request, accept });
const knownRequest = input => ({ input, idempotencyKey: randomUUID() });

async function productState(turnId) {
  const state = await withDatabase(connectionString, async db => {
    await db.query('BEGIN READ ONLY');
    try {
      const { rows: [value] } = await db.query(`SELECT t.execution_state AS state, t.error_code AS code,
        t.published_sequence::int AS watermark, t.output_text AS output,
        (SELECT string_agg(f.delta,'' ORDER BY f.sequence) FROM quellight_product_v1.turn_fragments f WHERE f.turn_id=t.turn_id) AS fragments,
        (SELECT count(*)::int FROM quellight_product_v1.turn_fragments f WHERE f.turn_id=t.turn_id) AS fragment_count
        FROM quellight_product_v1.conversation_turns t WHERE t.turn_id=$1`, [turnId]);
      return value;
    } finally { await db.query('ROLLBACK'); }
  });
  const indexed = await installed.turns.getTurn(turnId);
  const ledger = await installed.streamLedger.listEventsFrom('stream:' + turnId, 0, 100);
  return { ...state, indexedStatus: indexed?.status, indexedError: indexed?.errorCode ?? null,
    terminalAt: indexed?.terminalAt ?? null, milestones: ledger.map(item => ({ kind: item.kind, sequence: item.seq })) };
}
async function memoryJobs(conversationId) {
  return withDatabase(connectionString, async db => (await db.query(
    'SELECT id,source_revision FROM quellight_product_v1.memory_jobs WHERE conversation_id=$1 ORDER BY created_at,id',
    [conversationId])).rows);
}
const snapshot = value => ({ ...value, output: value.output === null ? null : hash(value.output),
  fragments: value.fragments === null ? null : hash(value.fragments) });

async function waitSettled(client, turnId, initial = []) {
  let cursor = initial.at(-1)?.cursor ?? 0;
  const observed = initial.flatMap(item => item.events);
  const final = await until(async () => {
    const { body } = await events(client, turnId, cursor);
    assert.equal(body.turn.id, turnId);
    assert.ok(body.nextCursor >= cursor);
    cursor = body.nextCursor;
    observed.push(...body.events);
    return body.turn.projectionSettled ? body : false;
  }, { ...deadline, label: 'application projection settlement ' + turnId });
  assert.equal(new Set(observed.map(event => event.sequence)).size, observed.length);
  assert.ok(observed.every((event, i) => i === 0 || event.sequence > observed[i - 1].sequence));
  return { final, cursor, observed };
}

async function durableCompletion(client, turnId, continuation) {
  const delivered = await waitSettled(client, turnId, continuation);
  assert.equal(delivered.final.turn.status, 'completed');
  const text = delivered.final.assistantMessage.text;
  assert.equal(delivered.observed.filter(event => event.kind === 'text.delta').map(event => event.delta).join(''), text);
  assert.equal(delivered.observed.filter(event => event.kind === 'response.completed').length, 1);
  const durable = await productState(turnId);
  assert.equal(durable.state, 'settled');
  assert.equal(durable.indexedStatus, 'completed');
  assert.ok(durable.terminalAt);
  assert.equal(durable.output, text);
  assert.equal(durable.fragments, text);
  assert.equal(durable.milestones.filter(event => event.kind === 'response.completed').length, 1);
  return { ...delivered, durable, text };
}

async function afterSdk(start, turnId) {
  const model = (await capture()).slice(start);
  const calls = foreground(model);
  assert.equal(calls.length, 1);
  assert.equal(model.filter(item => item.kind === 'wire-input').length, 0);
  const completion = model.find(item => item.kind === 'sdk-output' && item.id === calls[0].id);
  assert.ok(completion);
  const injection = await faults(turnId);
  assert.ok(injection.every(item => item.at >= completion.at));
  return { foregroundCalls: calls.length, completedAt: completion.at, sdkReplyHash: hash(completion.text), faults: injection };
}

try {
  for (const file of ['package-lock.json', 'src/lib/server/conversation/service.ts', 'src/lib/server/conversation/stream-persistence.ts']) {
    result.sourceDigests[file] = hash(await readFile(file));
  }
  result.runtime.postgres = await withDatabase(connectionString, async db =>
    (await db.query('SHOW server_version')).rows[0].server_version);
  await sender.signIn();
  await reopened.signIn();
  assert.equal((await sender.operator('freeze')).automatic, false);
  const room = await sender.room('Isolated replay', 'Keep the release check inspectable.');
  const thread = await sender.conversation(room.id, 'Original draft and clarification');

  await arm('initial');
  const initialRequest = knownRequest('Q4-018 isolated initial.');
  const start = (await capture()).length;
  const { body: initial } = await post(sender, thread, initialRequest);
  const finished = await durableCompletion(sender, initial.turnId);
  assert.match(finished.text, /Which label should the draft check use/);
  const firstProvider = await afterSdk(start, initial.turnId);
  assert.equal(firstProvider.sdkReplyHash, hash(finished.text));
  assert.deepEqual(firstProvider.faults.map(item => item.kind), ['correlation-write-fault', 'indexed-terminal-commit-ack-lost']);
  assert.equal(firstProvider.faults[1].status, 'completed');
  const wakesBeforeRead = await memoryJobs(thread.id);
  assert.equal(wakesBeforeRead.length, 1);
  assert.equal((await events(anonymous, initial.turnId, finished.cursor, [401])).status, 401);

  await arm('read', initial.turnId);
  const failure = await events(sender, initial.turnId, finished.cursor, [503]);
  assert.equal(failure.body.code, 'CONVERSATION_UNAVAILABLE');
  const resumed = await events(reopened, initial.turnId, finished.cursor);
  assert.equal(resumed.body.turn.id, initial.turnId);
  assert.equal(resumed.body.turn.status, 'completed');
  assert.equal(resumed.body.assistantMessage.text, finished.text);
  assert.deepEqual(resumed.body.events, []);
  const replay = await post(reopened, thread, initialRequest);
  assert.equal(replay.body.turnId, initial.turnId);
  assert.equal(replay.body.status, 'completed');
  const conflict = await post(reopened, thread, { ...initialRequest, input: 'Different text with the same key.' }, [409]);
  assert.equal(conflict.body.code, 'TURN_IDEMPOTENCY_CONFLICT');
  assert.equal(foreground((await capture()).slice(start)).length, 1);
  assert.deepEqual(await memoryJobs(thread.id), wakesBeforeRead);
  result.steps.push({ step: 'same-turn recovery across indexed acknowledgement and authenticated read', turnId: initial.turnId,
    provider: firstProvider, durable: snapshot(finished.durable),
    transientRead: { status: failure.status, code: failure.body.code, cursor: finished.cursor,
      faults: (await faults(initial.turnId)).filter(item => item.kind === 'authenticated-read-fault').length },
    resumedStatus: resumed.body.turn.status, exactReplayTurn: replay.body.turnId, conflictingReplayCode: conflict.body.code,
    unauthenticatedReadStatus: 401, durableMemoryWakeCount: wakesBeforeRead.length });
  await save();

  await arm('clarification');
  const clarificationRequest = knownRequest('Q4-018 isolated clarification. Use green.');
  const beforeClarification = (await capture()).length;
  const { body: clarification } = await post(reopened, thread, clarificationRequest);
  assert.notEqual(clarification.turnId, initial.turnId);
  await until(async () => (await faults(clarification.turnId)).some(item => item.kind === 'projection-held-before-write'),
    { ...deadline, label: 'independent held projection boundary' });
  let pending;
  try {
    pending = await productState(clarification.turnId);
    assert.equal(pending.indexedStatus, 'completed');
    assert.equal(pending.state, 'running');
    assert.equal(pending.output, null);
    assert.ok(pending.fragment_count > 1);
  } finally { await arm('release'); }
  const continued = await durableCompletion(sender, clarification.turnId);
  assert.match(continued.text, /^Use green as the verification label\. /);
  assert.match(continued.text, /End of the synthetic reply\.$/);
  const clarificationProvider = await afterSdk(beforeClarification, clarification.turnId);
  assert.equal(clarificationProvider.sdkReplyHash, hash(continued.text));
  assert.deepEqual(clarificationProvider.faults.map(item => item.kind), ['projection-held-before-write', 'projection-write-fault']);
  const clarificationReplay = await post(sender, thread, clarificationRequest);
  assert.equal(clarificationReplay.body.turnId, clarification.turnId);
  const threadAfter = await reopened.detail(thread.id);
  assert.equal(threadAfter.activeTurn, null);
  assert.deepEqual(threadAfter.messages.map(message => message.text),
    [initialRequest.input, finished.text, clarificationRequest.input, continued.text]);
  assert.equal(foreground((await capture()).slice(beforeClarification)).length, 1);
  const wakesAfterClarification = await memoryJobs(thread.id);
  assert.equal(wakesAfterClarification.length, 2);
  assert.deepEqual(wakesAfterClarification[0], wakesBeforeRead[0]);
  result.steps.push({ step: 'clarification continuation and delayed public projection', turnId: clarification.turnId,
    previousTurnId: initial.turnId, provider: clarificationProvider, beforeProjection: snapshot(pending),
    durable: snapshot(continued.durable), originalReplyCount: 1, continuationReplyCount: 1,
    exactReplayTurn: clarificationReplay.body.turnId, durableMemoryWakeCount: wakesAfterClarification.length });
  await save();

  const failedThread = await sender.conversation(room.id, 'Honest synthetic provider failure');
  const failedRequest = knownRequest('Q4-018 isolated failure.');
  const beforeFailure = (await capture()).length;
  const { body: failed } = await post(sender, failedThread, failedRequest);
  const bad = await waitSettled(reopened, failed.turnId);
  assert.equal(bad.final.turn.status, 'failed');
  assert.ok(bad.final.turn.errorCode);
  assert.ok(!JSON.stringify(bad.final).includes('PRIVATE_SYNTHETIC_ERROR_CANARY'));
  const failedRow = await productState(failed.turnId);
  assert.equal(failedRow.state, 'interrupted');
  assert.equal(failedRow.indexedStatus, 'failed');
  const failedReplay = await post(reopened, failedThread, failedRequest);
  assert.equal(failedReplay.body.turnId, failed.turnId);
  assert.equal(failedReplay.body.status, 'failed');
  assert.equal(foreground((await capture()).slice(beforeFailure)).length, 1);
  result.steps.push({ step: 'truthful failure, private provider detail stays out, exact replay', turnId: failed.turnId,
    durable: snapshot(failedRow), stableCode: bad.final.turn.errorCode, originalForegroundCalls: 1,
    exactReplayTurn: failedReplay.body.turnId });
  await save();

  const stoppedThread = await sender.conversation(room.id, 'User Stop and exact replay');
  const stoppedRequest = knownRequest('Q4-018 isolated stop.');
  const beforeStop = (await capture()).length;
  const { body: stopped } = await post(sender, stoppedThread, stoppedRequest);
  const partial = await until(async () => {
    const { body } = await events(reopened, stopped.turnId);
    return body.events.some(event => event.kind === 'text.delta') ? body : false;
  }, { ...deadline, label: 'committed partial text before Stop' });
  assert.equal(partial.turn.projectionSettled, false);
  const stop = await reopened.request('/api/turns/' + stopped.turnId + '/cancel', { method: 'POST' });
  assert.equal(stop.body.turnId, stopped.turnId);
  const terminal = await waitSettled(reopened, stopped.turnId, [{ cursor: partial.nextCursor, events: partial.events }]);
  assert.equal(terminal.final.turn.status, 'cancelled');
  const stopRecord = await productState(stopped.turnId);
  assert.equal(stopRecord.state, 'interrupted');
  assert.equal(stopRecord.indexedStatus, 'cancelled');
  assert.match(stopRecord.output, /verification reply started/);
  const cancellation = await installed.turns.listCancelIntents(stopped.turnId);
  assert.ok(cancellation.some(intent => intent.reasonCode === 'USER_CANCELLED'));
  const repeatStop = await reopened.request('/api/turns/' + stopped.turnId + '/cancel', { method: 'POST' });
  assert.equal(repeatStop.body.status, 'cancelled');
  assert.deepEqual(await installed.turns.listCancelIntents(stopped.turnId), cancellation);
  const stopReplay = await post(reopened, stoppedThread, stoppedRequest);
  assert.equal(stopReplay.body.turnId, stopped.turnId);
  assert.equal(stopReplay.body.status, 'cancelled');
  assert.equal(foreground((await capture()).slice(beforeStop)).length, 1);
  result.steps.push({ step: 'recorded Stop preserves partial text and repeated Stop is idempotent', turnId: stopped.turnId,
    durable: snapshot(stopRecord), cancelIntentCount: cancellation.length, originalForegroundCalls: 1,
    exactReplayTurn: stopReplay.body.turnId });
  assert.equal(foreground(await capture()).length, 4);
  result.foregroundFixtureCalls = 4;
  result.passed = true;
} finally {
  await installed.close();
  await save();
}
console.log(JSON.stringify({ passed: result.passed, checks: result.steps.length, foregroundFixtureCalls: result.foregroundFixtureCalls }));
