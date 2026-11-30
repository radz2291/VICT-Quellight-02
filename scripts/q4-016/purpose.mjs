import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fixtureDsn, withDatabase } from '../q4-014/database.mjs';
import { fixtureClient, until } from '../q4-014/http.mjs';
import { fixtureOwner } from '../q4-014/synth-auth.mjs';
import { purposeScenario as scenario } from './purpose-cases.mjs';

const [phase, sessionFile, output, scope] = process.argv.slice(2);
assert.ok(['baseline', 'candidate', 'before-restart', 'reopened'].includes(phase) && sessionFile && output,
  'Usage: purpose.mjs baseline|candidate|before-restart|reopened SESSION_JSON OUTPUT_JSON');
const mode = phase === 'baseline' ? phase : 'candidate';
const restartPath = phase === 'before-restart' || phase === 'reopened';
const chatOnly = scope === '--chat-only';
assert.ok(scope === undefined || (chatOnly && restartPath));
const client = await fixtureClient(sessionFile, { retryEventAuth: restartPath });
assert.match(client.config.database, /^q4_014_q1[67]_purpose_[a-z0-9_]+$/);
assert.equal(client.config.guidance, 'on');
const live = client.config.mode === 'authorized-zai';
if (mode === 'baseline') assert.equal(client.config.mode, 'deterministic-fixture');
if (restartPath) assert.equal(client.config.mode, 'authorized-zai');
const dsn = fixtureDsn(client.config.database, client.config.pgPort);
const tables = 'quellight_product_v1.';
const query = (sql, args) => withDatabase(dsn, async db => (await db.query(sql, args)).rows);
const authoredPurpose = 'Keep the import review handoffs usable.';
const state = phase === 'reopened' ? JSON.parse(await readFile(output, 'utf8')) : { mode, transport: client.config.mode, chatOnly };
assert.equal(Boolean(state.chatOnly), chatOnly);
const scopedRequest = text => chatOnly
  ? text + ' For this reply only, answer here in chat and leave the Desk untouched.'
  : text;
const save = () => writeFile(output, JSON.stringify(state, null, 2) + '\n');
const field = (view, dimension) => view.fields.find(item => item.dimension === dimension);
const textOf = value => typeof value === 'string' ? value :
  Array.isArray(value) ? value.filter(item => item.type === 'text').map(item => item.text).join('\n') : '';

async function traceRows() {
  try {
    return (await readFile(client.config.trace, 'utf8')).trimEnd().split('\n').filter(Boolean).map(line => JSON.parse(line));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function requests(rows, sdkId) {
  return rows.filter(row => row.kind === 'wire-input' && row.sdkId === sdkId).map(row => {
    const status = rows.find(event => event.kind === 'wire-status' && event.wire === row.wire);
    const end = rows.find(event => event.kind === 'wire-end' && event.wire === row.wire);
    const usage = rows.findLast(event => event.kind === 'wire-usage' && event.wire === row.wire);
    return { status: status?.status ?? null, responseMs: status ? status.at - row.at : null,
      streamMs: end ? end.at - row.at : null, usage: usage?.usage ?? null, sha256: row.sha256 };
  });
}

function modelCalls(rows) {
  return rows.filter(row => row.kind === 'sdk-input').map(row => {
    const result = rows.find(event => event.kind === 'sdk-output' && event.id === row.id);
    return { role: row.role, method: row.method, completionMs: result ? result.at - row.at : null, requests: requests(rows, row.id) };
  });
}

await client.signIn();
const room = phase === 'reopened' ? { id: state.roomId } : await client.room('Lumen import reviews', authoredPurpose);
state.roomId = room.id;
if (phase === 'before-restart') {
  state.database = client.config.database;
  state.initialProcess = client.config.pid;
}

async function verifyDeskScope() {
  if (!chatOnly) return;
  const [desk] = await query(`SELECT
    (SELECT count(*)::int FROM ${tables}desk_items WHERE room_id=$1) AS items,
    (SELECT count(*)::int FROM ${tables}desk_revisions WHERE room_id=$1) AS revisions`, [room.id]);
  state.desk = desk;
  assert.deepEqual(desk, { items: 0, revisions: 0 });
}

async function learn(title, input, expectedView) {
  const conversation = await client.conversation(room.id, title);
  const offset = (await traceRows()).length;
  const started = Date.now();
  const turn = await client.say(conversation.id, input);
  const foregroundMs = Date.now() - started;
  const admission = expectedView ? await verifyAdmission(turn.turnId, input, expectedView, (await traceRows()).slice(offset)) : null;
  const scheduledWakes = new Set();
  const job = await until(async () => {
    const [result] = await query(`SELECT m.id,m.state AS queue_state,m.attempts,m.wake_after,
        j.state AS learned_state,n.status AS observe_status,n.checkpoint IS NOT NULL AS checkpoint,
        n.result->'sourceMembership' AS membership,n.thread_id,n.resource_id
      FROM ${tables}memory_jobs m
      LEFT JOIN ${tables}room_learning_jobs j ON j.job_id=m.id
      LEFT JOIN quellight_memory_v2.vict_memory_recovery n ON n.operation_id='memory-job:'||m.id::text
      WHERE m.conversation_id=$1 AND m.kind='observe' ORDER BY m.created_at DESC LIMIT 1`, [conversation.id]);
    if (!result) return null;
    if (result.queue_state === 'completed' && result.learned_state) return result;
    const delivery = `${result.id}:${result.attempts}`;
    if (scheduledWakes.size < 2 && !scheduledWakes.has(delivery) && ['queued', 'retryable'].includes(result.queue_state) &&
      Date.now() >= new Date(result.wake_after).getTime() && Date.now() - started - foregroundMs >= 2500) {
      scheduledWakes.add(delivery);
      await client.operator('dispatch');
    }
    return null;
  }, { interval: 1000, label: title + ' settled learning' });
  assert.equal(job.observe_status, 'completed');
  assert.equal(job.checkpoint, true);
  assert.equal(job.membership.schema, 'vict.mastra-observation-membership@1');
  const eligible = new Set(job.membership.groups.filter(item => item.status === 'available').flatMap(item => item.messageIds));
  const originals = await query('SELECT id,content FROM quellight_memory_v2.mastra_messages WHERE role=$1 AND thread_id=$2 AND "resourceId"=$3',
    ['user', job.thread_id, job.resource_id]);
  const original = originals.find(item => {
    const content = typeof item.content === 'string' ? item.content : JSON.stringify(item.content);
    return eligible.has(item.id) && (content.includes(input) || content.includes(JSON.stringify(input).slice(1, -1)));
  });
  assert.ok(original, 'Ordinary source survived in its native thread and typed Observe membership');
  const transcript = await client.detail(conversation.id);
  assert.ok(transcript.messages.some(item => item.role === 'user' && item.text === input));
  return { turnId: turn.turnId, conversationId: conversation.id, jobId: job.id, eligibleSourceId: original.id,
    outcome: job.learned_state, attempts: job.attempts, durableObserve: true, view: await client.inspect(conversation.id),
    reply: turn.assistantMessage.text, admission, foregroundMs, backgroundMs: Date.now() - started - foregroundMs,
    scheduledWake: scheduledWakes.size > 0, scheduledWakeCount: scheduledWakes.size,
    observedCalls: modelCalls((await traceRows()).slice(offset)) };
}

function assertField(observed, dimension, expected, source, expectedQuote = expected) {
  const item = field(observed.view, dimension);
  if (live && dimension === 'intent') assert.match(item.text, /give final approval/i);
  else if (live && dimension === 'attunement') assert.match(item.text, /(?:ask|first).*failed row/i);
  else assert.equal(item.text, expected);
  assert.equal(item.origin, 'learned');
  assert.equal(item.sources.length, 1);
  const [{ id, quote, conversationId }] = item.sources;
  assert.equal(id, source.eligibleSourceId);
  assert.equal(conversationId, source.conversationId);
  if (live && dimension !== 'understanding') assert.ok(expectedQuote.includes(quote));
  else assert.equal(quote, expectedQuote);
}

async function verifyAdmission(turnId, input, expectedView, rows) {
  const [admission] = await query(`SELECT t.room_guidance_revision,r.block FROM ${tables}conversation_turns t
    JOIN ${tables}room_learning_revisions r ON r.actor_id=t.actor_id AND r.room_id=$1 AND r.revision=t.room_guidance_revision
    WHERE t.turn_id=$2`, [room.id, turnId]);
  assert.equal(admission.room_guidance_revision, expectedView.revision);
  const calls = rows.filter(item => item.kind === 'sdk-input' && item.role === 'conversation' && item.inputs.prompt.some(message =>
    message.role === 'user' && textOf(message.content).includes(input)));
  assert.ok(calls.length > 0);
  if (!live) assert.equal(calls.length, 1);
  const block = /<room-guidance>\n[\s\S]*?\n<\/room-guidance>/g;
  const system = messages => messages.filter(item => item.role === 'system').map(item => textOf(item.content)).join('\n');
  for (const call of calls) assert.deepEqual(system(call.inputs.prompt).match(block), [admission.block]);
  assert.ok(admission.block.includes(field(expectedView, 'understanding').text));
  if (live) {
    for (const call of calls) {
      const provided = rows.filter(item => item.kind === 'wire-input' && item.sdkId === call.id);
      assert.ok(requests(rows, call.id).some(receipt => receipt.status === 200));
      for (const wire of provided) {
        assert.equal(wire.payload.model, 'glm-5.3-flash');
        const delivered = system(wire.payload.messages);
        assert.deepEqual(delivered.match(block), [admission.block]);
        assert.equal(createHash('sha256').update(Buffer.from(delivered).subarray(0, 30_489)).digest('hex'),
          '23adc723ab5a8d25dcc1371e2a70df248c4f6db1eb9c141df58f5c2ca8b77254');
      }
    }
  }
  return { revision: admission.room_guidance_revision, block: admission.block, actualScopedBlockCount: 1,
    wireParity: live, foregroundCalls: calls.length };
}

async function fresh(title, expectedView, input = 'Give me a one-line opening check for the next review. Leave the Desk as it is.') {
  const conversation = await client.conversation(room.id, title);
  const before = (await traceRows()).length;
  const started = Date.now();
  const turn = await client.say(conversation.id, input);
  const foregroundMs = Date.now() - started;
  const rows = (await traceRows()).slice(before);
  return { turnId: turn.turnId, conversationId: conversation.id, reply: turn.assistantMessage.text,
    ...await verifyAdmission(turn.turnId, input, expectedView, rows), foregroundMs, observedCalls: modelCalls(rows) };
}

async function reopen() {
  assert.equal(state.awaitingRestart, true);
  assert.equal(client.config.database, state.database);
  assert.notEqual(client.config.pid, state.initialProcess);
  const current = await client.inspect(state.redirected.conversationId);
  assert.deepEqual(current.fields, state.redirected.view.fields);
  assert.equal(current.revision, state.redirected.view.revision);
  const input = 'I observed a header-only row counted as a record. Give me one concrete verification step. Briefly name what we use this room for and who gives final approval. Reply here in chat.';
  state.afterRedirection = await fresh('Fresh work after restart', current, scopedRequest(input));
  await verifyDeskScope();
  assert.ok(!state.afterRedirection.block.includes(scenario.oneOff));
  state.reopenedProcess = client.config.pid;
  state.awaitingRestart = false;
  state.passed = true;
}

if (phase === 'reopened') {
  try { await reopen(); } finally { await save(); }
  console.log(JSON.stringify({ passed: state.passed, phase, policy: state.afterRedirection.revision }));
  process.exit(0);
}

try {
  const initial = [scenario.original, scenario.intent, scenario.attunement, 'Please acknowledge the working agreements in chat.'].join('\n');
  const before = state.established = await learn('Ordinary room agreements', scopedRequest(initial));
  assert.equal(before.outcome, 'published');
  assertField(before, 'understanding', scenario.original, before);
  assertField(before, 'intent', scenario.intent, before);
  assertField(before, 'attunement', scenario.attunement, before);
  await verifyDeskScope();
  await save();

  const task = state.oneOff = await learn('One import evidence example', scopedRequest(scenario.oneOff +
    ' Draft a three-line handoff addressed directly to me. Give one concrete check based on what I observed.'),
    restartPath ? before.view : undefined);
  for (const dimension of ['intent', 'attunement']) assert.deepEqual(field(task.view, dimension), field(before.view, dimension));
  if (mode === 'baseline') {
    assert.equal(task.outcome, 'published');
    assert.ok(task.view.revision > before.view.revision);
    assertField(task, 'understanding', scenario.oneOff, task);
  } else {
    assert.equal(task.outcome, 'no-change');
    assert.equal(task.view.revision, before.view.revision);
    assertField(task, 'understanding', scenario.original, before);
  }
  await verifyDeskScope();
  if (!restartPath) state.afterOneOff = await fresh('Fresh check after one-off work', task.view);
  await save();

  if (mode === 'candidate') {
    let previousRevision = before.view.revision;
    if (!live) {
      const limited = state.limited = await learn('One checklist only', scenario.limited + ' Leave our standing setup alone.');
      assert.equal(limited.outcome, 'no-change');
      assert.equal(limited.view.revision, before.view.revision);
      assertField(limited, 'understanding', scenario.original, before);

      assert.ok(scenario.cutoffSource.slice(0, 2000).endsWith(scenario.cutoffQuote));
      const cutoff = state.cutoff = await learn('Scope qualifier beyond the evidence excerpt', scenario.cutoffSource);
      assert.equal(cutoff.outcome, 'no-change');
      assert.equal(cutoff.view.revision, before.view.revision);
      assertField(cutoff, 'understanding', scenario.original, before);
      const synthesis = (await traceRows()).filter(item => item.kind === 'sdk-input' && item.role === 'room-learning')
        .flatMap(item => item.inputs.prompt).filter(item => item.role === 'user').map(item => textOf(item.content))
        .find(text => text.includes(cutoff.eligibleSourceId));
      const sentSource = JSON.parse(synthesis).sources.find(source => source.id === cutoff.eligibleSourceId);
      assert.equal(sentSource.text, scenario.cutoffSource.slice(0, 2000));
      cutoff.transmittedSourceChars = sentSource.text.length;
      cutoff.nativeSourceChars = scenario.cutoffSource.length;

      const long = state.long = await learn('A scope statement exceeding the compact field', scenario.long);
      assert.ok(Buffer.byteLength(scenario.long) > 105);
      assert.equal(long.outcome, 'published');
      assert.equal(long.view.revision, before.view.revision + 1);
      assertField(long, 'understanding', scenario.compactLong, long, scenario.long);
      previousRevision = long.view.revision;
    }

    const redirected = state.redirected = await learn('The room takes on a lasting purpose', restartPath ? scopedRequest(scenario.redirect) : scenario.redirect +
      ' Keep the current Lumen goal and how you work with me while we finish that checklist.', restartPath ? task.view : undefined);
    assert.equal(redirected.outcome, 'published');
    assert.equal(redirected.view.revision, previousRevision + 1);
    assertField(redirected, 'understanding', scenario.redirect, redirected);
    await verifyDeskScope();
    for (const dimension of ['intent', 'attunement']) assert.deepEqual(field(redirected.view, dimension), field(before.view, dimension));
    if (!restartPath) {
      state.afterRedirection = await fresh('Fresh check after lasting redirection', redirected.view);
      assert.ok(!state.afterRedirection.block.includes(scenario.oneOff));
    }
    if (!live) {
      const originalView = redirected.view;
      const direct = 'Bias this room toward clear engineering handoffs.';
      const correction = await client.care(redirected.conversationId, 'correct', { dimension: 'understanding', text: direct,
        expectedRevision: originalView.revision, expectedAuthorityRevision: originalView.authorityRevision });
      assert.equal(correction.body.ok, true);
      const manuallyEdited = await client.inspect(redirected.conversationId);
      assert.equal(field(manuallyEdited, 'understanding').text, direct);
      assert.equal(field(manuallyEdited, 'understanding').origin, 'owner');
      const restored = await client.care(redirected.conversationId, 'restore', { revision: before.view.revision,
        expectedRevision: manuallyEdited.revision, expectedAuthorityRevision: manuallyEdited.authorityRevision });
      assert.equal(restored.body.ok, true);
      const afterRestore = await client.inspect(redirected.conversationId);
      assert.deepEqual(afterRestore.fields, before.view.fields);
      state.care = { manualCorrectionRevision: manuallyEdited.revision, restoredRevision: afterRestore.revision,
        restoredFrom: before.view.revision, originalSourcesRemainEligible: true };
    }
  }
  const [savedRoom] = await query(`SELECT purpose FROM ${tables}rooms WHERE actor_id=$1 AND id=$2`, [fixtureOwner, room.id]);
  assert.equal(savedRoom.purpose, authoredPurpose);
  state.authoredPurposePreserved = true;
  if (restartPath) state.awaitingRestart = true;
  else state.passed = true;
} finally {
  await save();
}
console.log(JSON.stringify({ passed: state.passed, awaitingRestart: state.awaitingRestart, phase,
  policy: state.afterRedirection?.revision ?? state.redirected?.view.revision ?? state.afterOneOff.revision }));
