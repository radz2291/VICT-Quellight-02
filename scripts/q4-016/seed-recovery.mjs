import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fixtureOwner } from '../q4-014/synth-auth.mjs';
import { until } from '../q4-014/http.mjs';
import { captureRows, requestReceipts } from './eval-capture.mjs';
import { checkpointState, currentCommit, hash, hostFixture, load, query, save, settleMemory, snapshot, trainingInput } from './eval-support.mjs';

const { values: options } = parseArgs({ options: {
  prior: { type: 'string' }, training: { type: 'string' }, 'training-sha256': { type: 'string' },
  output: { type: 'string' }, commit: { type: 'string' }, 'scope-file': { type: 'string' },
  'pg-bin': { type: 'string' }, 'pg-port': { type: 'string', default: '55443' }, port: { type: 'string', default: '4348' },
  'auth-port': { type: 'string', default: '4349' }, 'provider-key-file': { type: 'string' },
} });
assert.ok(['prior', 'training', 'training-sha256', 'output', 'commit', 'pg-bin', 'provider-key-file'].every(key => options[key]),
  'Supply the existing live seed directory, frozen training file and SHA, fresh output, commit, PostgreSQL bin and approved credential file');
const commit = await currentCommit(options.commit, true);
const mode = 'authorized-zai';
const prior = resolve(options.prior), output = resolve(options.output);
const previous = await load(join(prior, 'training-progress.json'));
const oldSession = await load(join(prior, 'fixture', 'session.json'));
const database = oldSession.database;
assert.match(database, /^q4_014_q16_eval_[a-z0-9_]+$/);
assert.equal(oldSession.pgPort, options['pg-port']);
assert.equal(oldSession.mode, mode);
assert.equal(oldSession.guidance, 'on');
assert.equal(previous.mode, mode);
assert.equal(previous.commit, commit);
const trainingBytes = await readFile(options.training);
const trainingSha256 = hash(trainingBytes);
assert.equal(trainingSha256, options['training-sha256']);
assert.equal(previous.trainingSha256, trainingSha256);
assert.match(oldSession.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const { rooms } = trainingInput(JSON.parse(trainingBytes.toString('utf8')));
assert.equal(rooms.length, 1, 'Recovery is scoped to the existing single-room seed');
const [fixture] = rooms;
const messages = fixture.conversations.flatMap(story => story.messages.map(input => ({ title: story.title, input })));
assert.equal(previous.training.length, messages.length - 1, 'The original seed must have exactly one missing receipt');
for (const [index, receipt] of previous.training.entries()) {
  assert.equal(receipt.roomId, fixture.id);
  assert.equal(receipt.userInputSha256, hash(messages[index].input));
}

const existingModel = (await captureRows(join(prior, 'fixture'))).model;
const savedSdk = new Set(previous.training.flatMap(entry => entry.calls.map(call => call.sdkId)));
const extraSdk = new Set(existingModel.filter(e => e.kind === 'sdk-input' && !savedSdk.has(e.id)).map(e => e.id));
const extraWire = new Set(existingModel.filter(e => e.kind === 'wire-input' && extraSdk.has(e.sdkId)).map(e => e.wire));
const oldUnsettledCalls = requestReceipts(existingModel.filter(e => extraSdk.has(e.id) || extraWire.has(e.wire)));
const oldLogDir = join(prior, 'fixture');
const product = 'quellight_product_v1';
const archive = join(output, 'checkpoint.pgdump');
const summary = { mode, commit, trainingSha256, rooms: {}, training: [...previous.training], recovery: {
  recordedAt: new Date().toISOString(), originalProgressSha256: hash(await readFile(join(prior, 'training-progress.json'))),
  originalTraceSha256: hash(await readFile(join(oldLogDir, 'model-trace.ndjson'))), originalUnsettledCalls: oldUnsettledCalls,
  pauses: { oldObservationUnauthorized: null, newAuthenticationRetries: 0, transientReads: 0, scheduledReconciliations: [] },
} };
await mkdir(output, { recursive: false });
const progress = () => save(join(output, 'training-progress.json'), summary);
await progress();

const host = await hostFixture(join(output, 'fixture'), database, 'on', options);
try {
  const { client } = host;
  async function authenticated(path, request = {}) {
    const accept = [...new Set([...(request.accept ?? [200]), 401])];
    const result = await client.request(path, { ...request, accept });
    if (result.status !== 401) return result;
    summary.recovery.pauses.newAuthenticationRetries++;
    await client.signIn();
    return client.request(path, { ...request, accept: accept.filter(status => status !== 401) });
  }

  async function turnState(id) {
    const [row] = await query(host, `SELECT t.turn_id,t.input_text,t.conversation_id,t.execution_state,t.error_code,t.published_sequence,
      t.created_at,c.room_id,c.title FROM ${product}.conversation_turns t JOIN ${product}.conversations c
      ON c.id=t.conversation_id AND c.actor_id=t.actor_id WHERE t.turn_id=$1 AND t.actor_id=$2`, [id, fixtureOwner]);
    assert.ok(row);
    return row;
  }
  const { input_text: _unused, ...first } = await turnState(previous.training[0].turnId);
  assert.ok(first.room_id);
  for (const receipt of previous.training) {
    const stored = await turnState(receipt.turnId);
    assert.equal(stored.room_id, first.room_id);
    assert.equal(stored.conversation_id, receipt.sourceConversationId);
    assert.equal(stored.execution_state, 'settled');
    assert.equal(stored.error_code, null);
    assert.equal(hash(stored.input_text), receipt.userInputSha256);
  }
  const [orphan] = await query(host, `SELECT t.turn_id FROM ${product}.conversation_turns t JOIN ${product}.conversations c
    ON c.id=t.conversation_id AND c.actor_id=t.actor_id WHERE t.actor_id=$1 AND c.room_id=$2 AND NOT(t.turn_id=ANY($3))`,
  [fixtureOwner, first.room_id, previous.training.map(entry => entry.turnId)]);
  assert.ok(orphan, 'Recovery must reconcile the already admitted training turn');
  const original = await turnState(orphan.turn_id), last = messages.at(-1);
  assert.equal(original.title, last.title);
  assert.equal(original.input_text, last.input);
  const state = ({ input_text, ...record }) => ({ ...record, originalInputSha256: hash(input_text) });
  summary.recovery.originalBefore = state(original);
  await progress();

  async function settled(turnId, reconcile) {
    let cursor = 0;
    return await until(async () => {
      if (reconcile) {
        const wake = await client.operator('dispatch');
        summary.recovery.pauses.scheduledReconciliations.push({ at: new Date().toISOString(), handled: wake.handled, busy: wake.busy });
      }
      const reply = await authenticated('/api/turns/' + turnId + '/events?after=' + cursor, { accept: [200, 503] });
      if (reply.status === 503) { summary.recovery.pauses.transientReads++; return false; }
      cursor = reply.body.nextCursor ?? cursor;
      return reply.body.turn?.projectionSettled && reply.body;
    }, { timeout: 320_000, interval: reconcile ? 2500 : 300, label: 'durable foreground settlement' });
  }

  async function recordTraining(conversation, input, tag) {
    const before = (await captureRows(host.directory)).model.length;
    const started = Date.now();
    const idempotencyKey = randomUUID();
    summary.recovery.lastAdmission = { tag, conversationId: conversation.id, idempotencyKey, inputSha256: hash(input) };
    await progress();
    const reply = await authenticated('/api/conversations/' + conversation.id + '/turns', { method: 'POST',
      body: { input, idempotencyKey }, accept: [202] });
    assert.ok(reply.body.turnId);
    summary.recovery.lastAdmission.turnId = reply.body.turnId;
    await progress();
    const completed = await settled(reply.body.turnId, false);
    assert.equal(completed.turn.status, 'completed');
    assert.ok(completed.assistantMessage?.text);
    const foregroundMs = Date.now() - started;
    const jobs = await settleMemory(host, conversation.id, 0);
    summary.training.push({ roomId: fixture.id, sourceConversationId: conversation.id, turnId: reply.body.turnId,
      userInputSha256: hash(input), foregroundMs, completedMs: Date.now() - started, settledJobs: jobs,
      calls: requestReceipts((await captureRows(host.directory)).model.slice(before)), recovery: tag });
    await progress();
  }

  const recovered = await settled(original.turn_id, true);
  summary.recovery.originalAfter = { ...state(await turnState(original.turn_id)), publicStatus: recovered.turn.status,
    projectionSettled: recovered.turn.projectionSettled };
  await progress();
  if (recovered.turn.status === 'completed') {
    assert.ok(recovered.assistantMessage?.text);
    const jobs = await settleMemory(host, original.conversation_id, 0);
    const newCalls = requestReceipts((await captureRows(host.directory)).model);
    summary.training.push({ roomId: fixture.id, sourceConversationId: original.conversation_id, turnId: original.turn_id,
      userInputSha256: hash(last.input), foregroundMs: null, completedMs: null, settledJobs: jobs,
      calls: [...oldUnsettledCalls, ...newCalls], recovery: 'original-turn-completed' });
  } else {
    assert.ok(['failed', 'cancelled', 'blocked'].includes(recovered.turn.status));
    assert.equal(summary.recovery.originalAfter.execution_state, 'interrupted');
    const retry = await client.conversation(first.room_id, last.title + ' recovery');
    await recordTraining(retry, last.input, 'new-turn-after-durable-failure');
  }

  let view = await client.inspect(original.conversation_id);
  if (view.fields.length < 3 && options['scope-file']) {
    assert.deepEqual(view.fields.map(field => field.dimension).sort(), ['attunement', 'intent']);
    const before = view.fields;
    const message = (await readFile(options['scope-file'], 'utf8')).trim();
    assert.ok(message && !messages.some(turn => turn.input === message));
    const scope = await client.conversation(first.room_id, 'Room scope clarification');
    await recordTraining(scope, message, 'scope-only-clarification');
    view = await client.inspect(scope.id);
    for (const field of before) assert.deepEqual(view.fields.find(item => item.dimension === field.dimension), field);
    const understanding = view.fields.find(field => field.dimension === 'understanding');
    assert.ok(understanding?.sources.some(source => source.conversationId === scope.id && message.includes(source.quote)));
  }
  assert.ok(view.revision > 0 && view.fields.length === 3 && view.fields.every(field => field.origin === 'learned' && field.sources?.length),
    'The recovered seed requires three learned dimensions with ordinary sources');
  const [published] = await query(host, `SELECT v.block,v.kind FROM ${product}.room_learning_revisions v
    JOIN ${product}.room_learning_jobs j ON j.job_id=v.job_id AND j.state='published' AND j.execution_ref->>'status'='completed'
    WHERE v.actor_id=$1 AND v.room_id=$2 AND v.revision=$3`, [fixtureOwner, first.room_id, view.revision]);
  assert.ok(published?.block && published.kind === 'learned');
  const [unsettled] = await query(host, `SELECT count(*)::int AS count FROM ${product}.memory_jobs WHERE state NOT IN ('completed','superseded')`);
  assert.equal(unsettled.count, 0);
  const fresh = await client.conversation(first.room_id, 'Qualification work');
  summary.rooms[fixture.id] = { roomId: first.room_id, freshConversationId: fresh.id, revision: view.revision, block: published.block,
    sources: view.fields.flatMap(field => field.sources.map(source => ({ dimension: field.dimension, originalId: source.id,
      conversationId: source.conversationId, sourceSha256: hash(source.quote) }))) };
  summary.checkpoint = await checkpointState(host);
} finally {
  await progress();
  await host.close();
}
await snapshot('save', database, options, archive);
summary.archiveSha256 = hash(await readFile(archive));
await save(join(output, 'seed.json'), summary);
console.log(JSON.stringify({ mode, recoveredFrom: summary.recovery.originalAfter.publicStatus, trainingTurns: summary.training.length,
  checkpointSha256: summary.archiveSha256 }));
