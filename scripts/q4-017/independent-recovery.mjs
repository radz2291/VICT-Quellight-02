import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { canonicalJson } from '@victframework/kernel';
import { createIndexedPostgresStores } from '@victframework/store-postgres';
import { app, fixtureDsn, settings, withDatabase } from '../q4-014/database.mjs';
import { fixtureClient, until } from '../q4-014/http.mjs';
import { mira } from '../q4-014/cases.mjs';
import { fixtureOwner } from '../q4-014/synth-auth.mjs';

const [directory, database, port = '4354', authPort = '4355', pgPort = '55443'] = process.argv.slice(2);
assert.ok(directory, 'Use a fresh private evidence directory.');
assert.match(database ?? '', /^q4_014_q17_independent_[a-z0-9_]+$/);
assert.ok(port !== authPort && ![port, authPort].some(value => ['4317', '4330', '55443'].includes(value)));
const output = resolve(directory);
await mkdir(output);
const dsn = fixtureDsn(database, pgPort);
const product = 'quellight_product_v1';
const native = 'quellight_memory_v2';
const digest = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 'quellight.q4-017.independent-recovery@1', transport: 'deterministic-fixture',
  runtime: process.version, database, recovery: {}, eligibility: {} };
const save = () => writeFile(join(output, 'recovery.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
const query = (sql, args = []) => withDatabase(dsn, async db => (await db.query(sql, args)).rows);
const appDigest = async file => digest(await readFile(join(app, file)));
const expectedPins = {
  'package-lock.json': '9b9c90361392dd0af0f282834ad231011554f04a3e5ac2ab20eff734874563be',
  'packs/victframework-mastra-0.4.0-rc.1-q4-007.1.tgz': '9f75998297af4755bfa1abe567f198c7b0731dd304fca1c6c06163f480e03184',
  'packs/mastra-memory-1.28.2-q4-007.1.tgz': 'ed2e8db8e55c60afe1dd4eb3b93b3c5308f35d7accaeff939d488724339c0ea6',
};
report.pins = Object.fromEntries(await Promise.all(Object.keys(expectedPins).map(async path => [path, await appDigest(path)])));
assert.deepEqual(report.pins, expectedPins);
const runtimeFiles = ['src/lib/server/memory/foreground.ts', 'src/lib/server/memory/worker.ts', 'src/lib/server/room-learning/worker.ts',
  'src/lib/server/prompts/conversation-context.json', 'node_modules/@victframework/mastra/dist/native-memory.js'];
report.sourceDigests = Object.fromEntries(await Promise.all(runtimeFiles.map(async path => [path, await appDigest(path)])));
const [existing] = await withDatabase(new URL('/postgres', dsn).href, async db =>
  (await db.query('SELECT datname FROM pg_database WHERE datname=$1', [database])).rows);
assert.equal(existing, undefined, 'Use a new database for independent replay.');

let processNo = 0;
let server;
async function start(interruption) {
  const privateDir = join(output, 'host-' + ++processNo);
  await mkdir(privateDir);
  const hitFile = join(privateDir, 'interruption.json');
  const session = join(privateDir, 'session.json');
  const args = ['--preserve-symlinks', '--experimental-import-meta-resolve', 'scripts/q4-017/independent-launch.mjs',
    interruption, hitFile, '--database', database, '--pg-port', pgPort, '--port', port, '--auth-port', authPort, '--private-dir', privateDir];
  const fd = openSync(join(privateDir, 'app.log'), 'wx');
  const child = spawn(process.execPath, args, { cwd: app, stdio: ['ignore', fd, fd], windowsHide: true });
  closeSync(fd);
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  server = { child, exit };
  await until(async () => {
    assert.equal(child.exitCode, null, 'Fixture exited during startup. Inspect its private log.');
    try { return JSON.parse(await readFile(session, 'utf8')).pid === child.pid; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }, { timeout: 65_000, label: 'new isolated fixture listener' });
  const client = await fixtureClient(session, { retryEventAuth: true });
  assert.equal(client.config.mode, report.transport);
  await client.signIn();
  await client.operator('freeze');
  return { client, hitFile, exit, pid: child.pid };
}

async function stop() {
  const old = server;
  server = undefined;
  if (!old) return;
  if (old.child.exitCode === null && old.child.signalCode === null) old.child.kill();
  await old.exit;
}

async function traces(client) {
  try {
    const lines = (await readFile(client.config.trace, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
    assert.ok(!lines.some(line => line.kind.startsWith('wire-')), 'Independent replay is fixture-only.');
    return lines.filter(line => line.kind === 'sdk-input');
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

async function jobFor(conversationId) {
  const [job] = await query(`SELECT id,actor_id,conversation_id,kind,state,attempts,claim_expires,source_revision,
    configuration_revision,authority_revision FROM ${product}.memory_jobs
    WHERE actor_id=$1 AND conversation_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1`, [fixtureOwner, conversationId]);
  assert.ok(job, 'The ordinary authenticated turn must enqueue a memory job.');
  return job;
}

async function witness(job) {
  const operationId = 'memory-job:' + job.id;
  const [row] = await query(`SELECT operation_id,thread_id,resource_id,request_digest,source_digest,authority_revision,
    configuration_revision,kind,status,events,checkpoint->'sourceMembership' AS prepared_membership,
    result->'sourceMembership' AS published_membership, encode(sha256(convert_to(checkpoint::text,'UTF8')),'hex') AS checkpoint_digest,
    encode(sha256(convert_to(result::text,'UTF8')),'hex') AS result_digest
    FROM ${native}.vict_memory_recovery WHERE operation_id=$1`, [operationId]);
  assert.equal(row?.operation_id, operationId);
  assert.equal(row.thread_id, 'vict-conv-' + job.conversation_id);
  assert.equal(row.resource_id, 'vict-actor-' + fixtureOwner);
  assert.equal(row.kind, job.kind);
  assert.equal(row.authority_revision, job.authority_revision);
  const args = { authorityRevision: row.authority_revision, configurationRevision: row.configuration_revision,
    conversationId: job.conversation_id, kind: job.kind, operationId };
  assert.equal(row.request_digest, digest(canonicalJson(args)));
  const stores = await createIndexedPostgresStores({ ...settings, connectionString: dsn });
  try {
    const receipts = [];
    for (const turn of await stores.turns.listTurns()) {
      if (turn.actorId !== fixtureOwner || !turn.inputSummary?.endsWith(':' + operationId)) continue;
      const kind = /^memory:([^:]+):/.exec(turn.inputSummary)?.[1];
      assert.equal(turn.inputSummary, `memory:${kind}:${operationId}`);
      const invocations = await stores.invocations.listInvocationsForTurn(turn.turnId);
      assert.equal(invocations.length, 1);
      const [{ invocationId, status, effect, capabilityId, argDigest }] = invocations;
      assert.equal(effect, 'write');
      assert.equal(capabilityId, 'quellight.memory.maintain');
      assert.equal(argDigest, digest(canonicalJson({ ...args, kind, actorId: fixtureOwner, sourceRevision: row.source_digest })));
      receipts.push({ kind, turnId: turn.turnId, turnStatus: turn.status, invocationId, status, argDigest });
    }
    return { ...row, events: row.events.map(event => event.name), receipts };
  } finally { await stores.close(); }
}

const roomJob = async jobId => (await query(`SELECT state,attempt_id,source_revision,candidate IS NOT NULL AS candidate,execution_ref
  FROM ${product}.room_learning_jobs WHERE job_id=$1`, [jobId]))[0];
const publications = jobId => query(`SELECT revision,source_revision,execution_ref FROM ${product}.room_learning_revisions WHERE job_id=$1`, [jobId]);
const sources = async (client, id) => (await client.request('/api/conversations/' + id + '/memory?view=sources')).body;
const roles = async client => (await traces(client)).map(entry => entry.role);

async function replay(point) {
  const first = await start(point);
  const { client } = first;
  const room = await client.room('Recovery at ' + point, 'A synthetic review packet.');
  const source = await client.conversation(room.id, 'Original evidence');
  const turn = await client.say(source.id, mira.training);
  const enqueued = await jobFor(source.id);
  assert.equal(enqueued.state, 'queued');
  const originals = await sources(client, source.id);
  assert.equal(originals.nextCursor, null);
  const originalIds = originals.sources.filter(row => !row.excluded).map(row => row.id);
  const expectedSource = originals.sources.find(row => row.role === 'user');
  assert.ok(expectedSource);
  const aborted = client.operator('dispatch').then(() => false, () => true);
  const dispatchExit = aborted.then(connectionClosed => {
    assert.ok(connectionClosed, 'Delivery returned before the interruption seam fired.');
    return first.exit;
  });
  const deadline = AbortSignal.timeout(60_000);
  const exit = await Promise.race([first.exit, dispatchExit, new Promise((_, reject) => deadline.addEventListener('abort',
    () => reject(new Error('Timed out waiting for actual fixture process exit')), { once: true }))]);
  assert.equal(exit.code, 85);
  assert.equal(await aborted, true);
  const hit = JSON.parse(await readFile(first.hitFile, 'utf8'));
  assert.deepEqual([hit.point, hit.operationId, hit.pid], [point, 'memory-job:' + enqueued.id, first.pid]);

  const abandoned = await jobFor(source.id);
  assert.deepEqual([abandoned.id, abandoned.state, abandoned.attempts], [enqueued.id, 'running', 1]);
  const before = await witness(abandoned);
  const held = await roomJob(abandoned.id);
  const nativeOnly = point === 'native-prepared';
  assert.equal(before.status, nativeOnly ? 'prepared' : 'completed');
  assert.equal(Boolean(before.result_digest), !nativeOnly);
  assert.equal(before.events.filter(event => event === 'prepared').length, 1);
  assert.equal(before.events.filter(event => event === 'published').length, nativeOnly ? 0 : 1);
  assert.equal(before.events.filter(event => event === 'observer-completed').length, 1);
  assert.match(before.checkpoint_digest, /^[a-f0-9]{64}$/);
  assert.equal(before.prepared_membership.schema, 'vict.mastra-observation-membership@1');
  assert.equal(before.prepared_membership.groups.length, 1);
  const [group] = before.prepared_membership.groups;
  assert.equal(group.status, 'available');
  assert.deepEqual(group.messageIds, originalIds);
  assert.equal(held?.state, nativeOnly ? undefined : 'prepared');
  if (!nativeOnly) assert.equal(held.candidate, true);
  assert.equal((await publications(abandoned.id)).length, 0);
  const beforeModels = await roles(client);
  assert.deepEqual(beforeModels, nativeOnly ? ['conversation', 'native-observe'] : ['conversation', 'native-observe', 'room-learning']);
  assert.equal(before.receipts.length, 1);
  assert.deepEqual([before.receipts[0].kind, before.receipts[0].status === 'completed'], ['observe', !nativeOnly]);
  await stop();

  const resumed = await start('none');
  assert.notEqual(resumed.pid, first.pid);
  // No fixture writes to a lease, journal or revision. Wait on the database clock.
  await until(async () => (await query(`SELECT claim_expires<=now() AND NOT EXISTS (
    SELECT 1 FROM quellight_ops_v1.coordination WHERE owner_id IS NOT NULL AND expires_at>now()
    ) AS expired FROM ${product}.memory_jobs WHERE id=$1`, [abandoned.id]))[0].expired,
  { timeout: 35_000, label: 'real database claim and coordination expiry' });
  const wake = await resumed.client.operator('dispatch');
  assert.deepEqual(wake, { handled: 1, busy: false });
  const recovered = await jobFor(source.id);
  assert.deepEqual([recovered.id, recovered.state, recovered.attempts], [abandoned.id, 'completed', 2]);
  for (const pin of ['source_revision', 'configuration_revision', 'authority_revision']) assert.equal(recovered[pin], abandoned[pin]);
  const after = await witness(recovered);
  for (const pin of ['operation_id', 'request_digest', 'source_digest', 'authority_revision', 'configuration_revision', 'checkpoint_digest'])
    assert.equal(after[pin], before[pin]);
  assert.equal(after.status, 'completed');
  assert.equal(after.events.filter(event => event === 'prepared').length, 1);
  assert.equal(after.events.filter(event => event === 'published').length, 1);
  assert.equal(after.events.filter(event => event === 'observer-started').length, 1);
  assert.deepEqual(after.published_membership, before.prepared_membership);
  assert.match(after.result_digest, /^[a-f0-9]{64}$/);
  if (!nativeOnly) assert.equal(after.result_digest, before.result_digest);
  assert.equal(after.receipts.length, 2);
  assert.deepEqual(after.receipts.find(entry => entry.kind === 'observe'), before.receipts[0]);
  const reconcile = after.receipts.find(entry => entry.kind === 'reconcile');
  assert.deepEqual([reconcile?.turnStatus, reconcile?.status], ['completed', 'completed']);
  assert.notEqual(reconcile.invocationId, before.receipts[0].invocationId);

  const settledRoom = await roomJob(abandoned.id);
  assert.equal(settledRoom.state, 'published');
  const [revision, extra] = await publications(abandoned.id);
  assert.equal(revision.revision, 1);
  assert.equal(extra, undefined);
  assert.equal(revision.source_revision, enqueued.source_revision);
  assert.deepEqual(revision.execution_ref, settledRoom.execution_ref);
  assert.deepEqual([revision.execution_ref.jobId, revision.execution_ref.attemptId], [abandoned.id, settledRoom.attempt_id]);
  if (held) assert.deepEqual(revision.execution_ref, held.execution_ref);
  const afterModels = await roles(resumed.client);
  assert.deepEqual(afterModels, nativeOnly ? ['room-learning'] : []);
  assert.deepEqual(await resumed.client.operator('dispatch'), { handled: 0, busy: false });
  assert.deepEqual(await roles(resumed.client), afterModels);
  assert.deepEqual(await witness(recovered), after);
  assert.deepEqual(await publications(abandoned.id), [revision]);
  const events = await query(`SELECT state,code,at FROM ${product}.memory_job_events WHERE job_id=$1 ORDER BY id`, [abandoned.id]);
  assert.deepEqual(events.map(event => [event.state, event.code]), [
    ['queued', null], ['running', null], ['retryable', 'HOST_INTERRUPTED'], ['running', null], ['completed', null],
  ]);
  assert.ok(events[2].at >= abandoned.claim_expires);
  const view = await resumed.client.inspect(source.id);
  assert.equal(view.revision, 1);
  assert.equal(view.fields.length, 3);
  assert.ok(view.fields.every(field => field.sources.length && field.sources.every(ref =>
    ref.id === expectedSource.id && ref.conversationId === source.id && mira.training.includes(ref.quote))));

  report.recovery[point] = { turnId: turn.turnId, roomId: room.id, conversationId: source.id, jobId: abandoned.id,
    interruption: hit, resumedPid: resumed.pid, before, after, roomStateBefore: held?.state ?? null,
    roomStateAfter: settledRoom.state, roomExecution: revision.execution_ref, roomPublicationsBefore: 0, roomPublicationsAfter: 1,
    sourceIds: originalIds, beforeModels, afterModels, duplicateModels: [], events };
  await save();
  console.log('Recovered ' + point + ' with one native and one room publication and zero repeated model calls.');
  return { client: resumed.client, room, source, view };
}

const viewState = view => ({ expectedRevision: view.revision, expectedAuthorityRevision: view.authorityRevision });
const sdkText = entry => entry.inputs.prompt.map(message => Array.isArray(message.content)
  ? message.content.filter(value => value.type === 'text').map(value => value.text).join('') : message.content).join('\n');

async function eligibility({ client, room, source, view }) {
  const correction = await client.say(source.id, mira.correction);
  assert.equal((await client.operator('dispatch')).handled, 1);
  const corrected = await client.inspect(source.id);
  const intent = current => current.fields.find(field => field.dimension === 'intent');
  assert.equal(corrected.revision, view.revision + 1);
  assert.match(intent(corrected).text, /owner gives final approval/i);
  const ref = intent(corrected).sources[0];
  assert.notEqual(ref.id, intent(view).sources[0].id);
  const fresh = await client.conversation(room.id, 'Post-correction fresh chat');
  const otherRoom = await client.room('Other review room', 'An unrelated synthetic task.');
  const other = await client.conversation(otherRoom.id, 'Different-room fresh chat');

  async function foreground(conversationId, messageText) {
    const prior = (await traces(client)).length;
    const result = await client.say(conversationId, messageText);
    const added = (await traces(client)).slice(prior);
    assert.deepEqual(added.map(entry => entry.role), ['conversation']);
    const [turn] = await query(`SELECT room_guidance_revision FROM ${product}.conversation_turns WHERE turn_id=$1`, [result.turnId]);
    return { id: result.turnId, revision: turn.room_guidance_revision, input: sdkText(added[0]) };
  }

  const current = await foreground(fresh.id, mira.fresh);
  assert.equal(current.revision, corrected.revision);
  assert.match(current.input, /The owner gives final approval for Cedar-47\. Mira checks wording only\./);
  assert.doesNotMatch(current.input, /Mira might give final approval/);
  const separate = await foreground(other.id, 'Provide a brief status in this unrelated room.');
  assert.equal(separate.revision, null);
  assert.doesNotMatch(separate.input, /<room-guidance>|Cedar-47/);
  const forgetInput = { ...viewState(corrected), sourceId: ref.id, sourceConversationId: ref.conversationId };
  const crossed = await client.care(other.id, 'forget', forgetInput, undefined, [404]);
  assert.equal(crossed.body.code, 'ROOM_GUIDANCE_SOURCE_NOT_FOUND');
  assert.equal((await client.inspect(source.id)).authorityRevision, corrected.authorityRevision);

  const care = await client.care(fresh.id, 'forget', forgetInput);
  assert.ok(care.body.ok);
  const after = await client.inspect(source.id);
  assert.ok(after.revision > corrected.revision);
  assert.notEqual(after.authorityRevision, corrected.authorityRevision);
  assert.equal(after.authorityRevision, care.body.value.authorityRevision);
  assert.ok(after.fields.every(field => field.sources.every(item => item.id !== ref.id)));
  assert.equal(after.history.find(entry => entry.revision === corrected.revision).eligible, false);
  const nativeSources = await sources(client, source.id);
  assert.equal(nativeSources.authorityRevision, after.authorityRevision);
  const excluded = nativeSources.sources.find(row => row.id === ref.id);
  assert.equal(excluded?.excluded, true);
  assert.equal(excluded.label, 'Excluded by you');
  const stale = await client.care(fresh.id, 'restore', { ...viewState(corrected), revision: corrected.revision }, undefined, [409]);
  assert.equal(stale.body.code, 'ROOM_GUIDANCE_CHANGED');
  const restore = await client.care(fresh.id, 'restore', { ...viewState(after), revision: corrected.revision }, undefined, [409]);
  assert.equal(restore.body.code, 'ROOM_GUIDANCE_RESTORE_INELIGIBLE');
  const afterConversation = await client.conversation(room.id, 'Post-Forget fresh chat');
  const afterForget = await foreground(afterConversation.id, 'Check the current decision roles in a fresh context.');
  assert.doesNotMatch(afterForget.input, /The owner gives final approval for Cedar-47\. Mira checks wording only\./);
  assert.ok((await client.detail(source.id)).messages.some(message => message.text.includes(ref.quote)));

  report.eligibility = { correctionTurnId: correction.turnId, correctedRevision: corrected.revision,
    supersededSourceId: intent(view).sources[0].id, forgottenSourceId: ref.id, forgetRevision: after.revision,
    previousAuthority: corrected.authorityRevision, currentAuthority: after.authorityRevision, crossRoomForget: crossed.body.code,
    staleAuthorityRestore: stale.body.code, ineligibleRestore: restore.body.code, sourceExcluded: true, originalTranscriptReadable: true,
    foreground: [current, separate, afterForget].map(({ id, revision, input }) => ({ id, revision, inputDigest: digest(input) })),
    unrelatedRoomBlockPresent: false, forgottenSourcePresent: false };
}

try {
  await replay('native-prepared');
  await stop();
  await eligibility(await replay('room-prepared'));
  report.passed = true;
  await save();
  console.log('Independent recovery, authority, scope and Forget checks passed.');
} finally {
  await stop();
}
