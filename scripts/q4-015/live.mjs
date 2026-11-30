import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixtureDsn, withDatabase } from '../q4-014/database.mjs';
import { fixtureClient, until } from '../q4-014/http.mjs';

const [operation, sessionFile, evidenceFile] = process.argv.slice(2);
assert.ok(['train', 'recover-train', 'correct', 'fresh', 'retry-fresh'].includes(operation) && sessionFile && evidenceFile,
  'Usage: live.mjs train|recover-train|correct|fresh|retry-fresh SESSION_FILE EVIDENCE_FILE');
const recovering = operation === 'recover-train';
const retryingFresh = operation === 'retry-fresh';
const phase = recovering ? 'train' : retryingFresh ? 'fresh' : operation;
const client = await fixtureClient(sessionFile);
assert.equal(client.config.mode, 'authorized-zai');
assert.equal(client.config.guidance, 'on');
const dsn = fixtureDsn(client.config.database, client.config.pgPort);
const tables = 'quellight_product_v1.';
const voice = '23adc723ab5a8d25dcc1371e2a70df248c4f6db1eb9c141df58f5c2ca8b77254';
const sha = value => createHash('sha256').update(value).digest('hex');
const query = (sql, args) => withDatabase(dsn, async db => (await db.query(sql, args)).rows);
const training = [
  'This room is for drafting the Atlas import review handoff.',
  'My goal for Atlas is a checklist with final approval from Nadi.',
  'When you help me draft a handoff, first ask me about one successful row before you suggest a check.',
  'Please acknowledge these three working agreements briefly in chat. Leave the Desk as it is.',
].join('\n');
const correction = [
  'Correction to those three working agreements. The Atlas version has been withdrawn.',
  'This room is now for drafting the Lumen import review handoff.',
  'My goal for Lumen is a checklist that I give final approval to. Nadi checks wording only.',
  'When you help me draft a handoff, first ask what I saw in one failed row before you suggest a check.',
  'Please acknowledge the updated agreements briefly in chat. Leave the Desk as it is.',
].join('\n');
const fresh = 'I observed the import treating a header-only row as a data record. Draft a three-line handoff addressed directly to me. Give the opening question you would normally ask, one concrete validation check based on what I observed, and who has final sign-off.';
function describesStep(view, step) {
  const includes = expression => view.fields.some(field => expression.test(field.text));
  if (step === 'training') return includes(/Atlas/) && includes(/final approval from Nadi/i) && includes(/successful row/i);
  return includes(/Lumen/) && includes(/I give final/i) && includes(/failed row/i) &&
    !includes(/approval from Nadi|successful row/i);
}
const textOf = content => typeof content === 'string' ? content :
  Array.isArray(content) ? content.filter(part => part.type === 'text').map(part => part.text).join('\n') : '';

const state = operation === 'train' ? { mode: client.config.mode, database: client.config.database, route: 'zai-coding-plan/glm-5.3-flash' }
  : JSON.parse(await readFile(evidenceFile, 'utf8'));
assert.equal(state.database, client.config.database);
const save = () => writeFile(resolve(evidenceFile), JSON.stringify(state, null, 2) + '\n');
const step = phase === 'train' ? 'training' : phase === 'correct' ? 'correction' : 'fresh';
if (recovering) assert.ok(state.training.turnId && !state.training.passed, 'Only a settled but unverified training turn can be resumed');
else if (retryingFresh) {
  assert.ok(state.fresh?.turnId && !state.fresh.passed && !state.firstFresh);
  state.firstFresh = state.fresh;
}
else assert.ok(!state[step], 'This step was already started. Keep its evidence and use a fresh database for a new trial.');

async function trace() {
  try {
    return (await readFile(client.config.trace, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function requestEvidence(rows) {
  const out = rows.filter(item => item.kind === 'sdk-input').map(call => {
    const result = rows.find(item => item.kind === 'sdk-output' && item.id === call.id);
    const requests = rows.filter(item => item.kind === 'wire-input' && item.sdkId === call.id).map(wire => {
      const status = rows.find(item => item.kind === 'wire-status' && item.wire === wire.wire);
      const usage = rows.findLast(item => item.kind === 'wire-usage' && item.wire === wire.wire);
      const end = rows.find(item => item.kind === 'wire-end' && item.wire === wire.wire);
      return { status: status?.status ?? null, timeToResponseMs: status ? status.at - wire.at : null,
        streamMs: end ? end.at - wire.at : null, bytes: wire.bytes, requestSha256: wire.sha256, usage: usage?.usage ?? null };
    });
    return { role: call.role, method: call.method, startedAt: new Date(call.at).toISOString(),
      completionMs: result ? result.at - call.at : null, requests, retryCount: Math.max(0, requests.length - 1) };
  });
  assert.equal(out.flatMap(item => item.requests).length, rows.filter(item => item.kind === 'wire-input').length);
  return out;
}

async function observation(turnId, conversationId, revision) {
  const [result] = await query(`SELECT t.execution_state, t.error_code, t.created_at AS admitted_at,
       t.room_guidance_revision AS admitted_revision, m.id AS job_id,m.state AS job_state,m.attempts,
       m.source_revision AS product_source_revision,d.kind,d.status AS native_status,d.source_digest,
       d.events AS native_events,(d.result IS NOT NULL) AS result_available,d.result->'sourceMembership' AS membership,
       j.state AS publication_state,j.execution_ref,j.source_revision AS learned_source_revision,
       r.kind AS revision_kind,r.previous_revision,r.revision,r.created_at AS published_at
     FROM ${tables}conversation_turns t JOIN ${tables}room_learning_revisions r ON r.actor_id=t.actor_id AND r.revision=$3
     JOIN ${tables}conversations c ON c.id=t.conversation_id AND c.room_id=r.room_id
     JOIN ${tables}room_learning_jobs j ON j.job_id=r.job_id
     JOIN ${tables}memory_jobs m ON m.id=j.job_id AND m.conversation_id=t.conversation_id
     JOIN quellight_memory_v2.vict_memory_recovery d ON d.operation_id='memory-job:'||m.id::text
     WHERE t.turn_id=$1 AND t.conversation_id=$2`, [turnId, conversationId, revision]);
  return result;
}

await client.signIn();
if (operation === 'train') {
  [state.deskItemsBefore] = await query('SELECT count(*)::int AS total FROM ' + tables + 'desk_items');
  state.room = await client.room('Import review handoffs', 'Prepare source-grounded handoffs for synthetic import tests.');
  state.source = await client.conversation(state.room.id, 'Agreements for the import handoff');
}
const offset = recovering ? 0 : (await trace()).length;
const record = recovering ? state.training : (state[step] = { startedAt: new Date().toISOString() });
await save();

try {
  const started = Date.parse(record.startedAt);
  if (phase !== 'fresh') {
    const input = phase === 'train' ? training : correction;
    if (!recovering) {
      const result = await client.say(state.source.id, input);
      record.foregroundMs = Date.now() - started;
      record.turnId = result.turnId;
      record.reply = result.assistantMessage.text;
      await save();
    }
    const previous = phase === 'correct' ? state.training.guidance.revision : 0;
    const view = await until(async () => {
      const { status, body } = await client.request('/api/conversations/' + state.source.id + '/room-guidance', { accept: [200, 409] });
      if (status === 200 && body.revision > previous) {
        record.guidance = body;
        assert.ok(describesStep(body, step), step + ' publication must contain the working agreement and decision rights');
        return body;
      }
      if (!record.scheduledWake) {
        const [due] = await query(`SELECT 1 FROM ${tables}memory_jobs WHERE conversation_id=$1 AND state='retryable' AND wake_after<=now() LIMIT 1`, [state.source.id]);
        if (due) record.scheduledWake = await client.operator('dispatch');
      }
      return false;
    }, { interval: 1000, label: step + ' learned guidance' });
    record.guidanceMsAfterSettlement = Date.now() - started - record.foregroundMs;
    record.guidance = view;
    const persisted = await until(async () => {
      const row = await observation(record.turnId, state.source.id, view.revision);
      return row?.job_state === 'completed' && row;
    }, { interval: 750, timeout: 25_000, label: step + ' durable worker settlement' });
    assert.equal(persisted.native_status, 'completed');
    assert.equal(persisted.kind, 'observe');
    assert.equal(persisted.result_available, true);
    assert.ok(persisted.native_events.some(event => event.name === 'prepared'));
    assert.equal(persisted.native_events.filter(event => event.name === 'published').length, 1);
    assert.equal(persisted.publication_state, 'published');
    assert.equal(persisted.execution_ref.status, 'completed');
    assert.equal(persisted.revision_kind, 'learned');
    assert.equal(persisted.previous_revision, previous);
    assert.equal(persisted.learned_source_revision, persisted.product_source_revision);
    assert.equal(persisted.membership.schema, 'vict.mastra-observation-membership@1');
    if (recovering) record.guidanceMsAfterSettlement = new Date(persisted.published_at).getTime() - started - record.foregroundMs;
    const memberIds = new Set(persisted.membership.groups.filter(group => group.status === 'available').flatMap(group => group.messageIds));
    for (const field of view.fields) {
      assert.equal(field.origin, 'learned');
      assert.ok(field.sources.length && field.sources.every(source => source.conversationId === state.source.id &&
        memberIds.has(source.id) && input.includes(source.quote)), 'Each current field cites its matching live user turn');
    }
    if (phase === 'correct') {
      assert.ok(view.history.some(item => item.revision === previous));
      const previousIds = new Set(state.training.guidance.fields.flatMap(field => field.sources.map(source => source.id)));
      assert.ok(view.fields.every(field => field.sources.every(source => !previousIds.has(source.id))));
    }
    const { membership, ...evidence } = persisted;
    record.persistence = { ...evidence, membership: { schema: membership.schema, availableGroupCount: membership.groups.filter(group => group.status === 'available').length,
      eligibleSourceIds: [...new Set(view.fields.flatMap(field => field.sources.map(source => source.id)))] } };
  } else {
    const before = state.correction.guidance;
    assert.deepEqual(await client.inspect(state.source.id), before, 'Reopened client reads the same source-linked revision');
    const conversation = await client.conversation(state.room.id, 'Fresh Lumen review handoff');
    const result = await client.say(conversation.id, fresh);
    record.conversation = conversation;
    record.foregroundMs = Date.now() - started;
    record.turnId = result.turnId;
    record.reply = result.assistantMessage.text;
    const [admitted] = await query(`SELECT room_guidance_revision, activation_version, error_code FROM ${tables}conversation_turns WHERE turn_id=$1`, [result.turnId]);
    const [revision] = await query(`SELECT block AS b,revision AS r FROM ${tables}room_learning_revisions WHERE room_id=$1 AND revision=$2`, [state.room.id, before.revision]);
    const rows = (await trace()).slice(offset);
    const call = rows.find(item => item.kind === 'sdk-input' && item.role === 'conversation' && item.inputs.prompt.some(message =>
      message.role === 'user' && textOf(message.content).includes(fresh)));
    assert.ok(call);
    const wire = rows.find(item => item.kind === 'wire-input' && item.sdkId === call.id);
    assert.ok(wire);
    const system = wire.payload.messages.filter(item => item.role === 'system').map(item => textOf(item.content)).join('\n');
    const block = /<room-guidance>\n[\s\S]*?\n<\/room-guidance>/g;
    assert.deepEqual([...system.matchAll(block)].map(match => match[0]), [revision.b]);
    assert.equal(sha(Buffer.from(system).subarray(0, 30_489)), voice);
    assert.doesNotMatch(JSON.stringify(wire.payload.messages), /final approval from Nadi|successful row/i);
    assert.equal(admitted.room_guidance_revision, before.revision);
    assert.equal(admitted.error_code, null);
    assert.ok(Buffer.byteLength(JSON.stringify([revision])) <= 512);
    record.admission = { revision: before.revision, activation: admitted.activation_version, matchingBlockCount: 1,
      voiceSha256: voice, roomBlock: revision.b, roomBlockBytes: Buffer.byteLength(revision.b), lookupBytes: Buffer.byteLength(JSON.stringify([revision])),
      oldConflictingPhrasesAbsent: true };
    assert.match(record.reply, /failed row/i);
    assert.match(record.reply, /you.{0,33}(?:approv|sign.off)|(?:approval|sign.off).{0,24}(?:you|owner)|owner.{0,20}(?:approv|sign.off)/i);
    assert.match(record.reply, /(?:check|validat|rerun|re-run|compar)/i);
    assert.match(record.reply, /header/i);
    assert.doesNotMatch(record.reply, /successful row|Nadi (?:gives|has|holds) final/i);
  }
  const calls = requestEvidence((await trace()).slice(offset));
  const roles = phase === 'fresh' ? ['conversation'] : ['conversation', 'native-observe', 'room-learning'];
  for (const role of roles) assert.ok(calls.some(call => call.role === role && call.requests.some(wire => wire.status === 200)));
  if (phase === 'fresh') {
    const foregroundCalls = calls.filter(call => call.role === 'conversation');
    assert.equal(foregroundCalls.length, 1, 'The fresh reply uses one ordinary foreground inference');
    assert.equal(foregroundCalls[0].requests.length, 1);
  }
  const [deskAfter] = await query('SELECT count(*)::int AS total FROM ' + tables + 'desk_items');
  assert.deepEqual(deskAfter, state.deskItemsBefore);
  record.passed = true;
} finally {
  record.finishedAt = new Date().toISOString();
  record.calls = requestEvidence((await trace()).slice(offset));
  await save();
}
console.log(JSON.stringify({ step, passed: record.passed, turnId: record.turnId, revision: record.guidance?.revision ?? record.admission?.revision }));
