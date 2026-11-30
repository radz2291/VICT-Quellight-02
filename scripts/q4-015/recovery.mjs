import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtureDsn, withDatabase } from '../q4-014/database.mjs';
import { fixtureClient, until } from '../q4-014/http.mjs';
import { mira } from '../q4-014/cases.mjs';
import { fixtureOwner } from '../q4-014/synth-auth.mjs';

const [directory, database = 'q4_014_q15_reviewer', port = '4336', authPort = '4337', pgPort = '55443'] = process.argv.slice(2);
assert.ok(directory, 'Use a fresh private evidence directory.');
assert.match(database, /^q4_014_q15_reviewer[a-z0-9_]*$/);
assert.ok(port !== authPort && ![port, authPort].some(value => ['4317', '4318', '55443'].includes(value)));
const output = resolve(directory);
await mkdir(output);
const dsn = fixtureDsn(database, pgPort);
const app = fileURLToPath(new URL('../../', import.meta.url));
const product = 'quellight_product_v1';
const native = 'quellight_memory_v2.vict_memory_recovery';
const report = { transport: 'deterministic-fixture', recovery: {}, eligibility: {} };
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
let processNo = 0;
let server;
const save = () => writeFile(join(output, 'recovery.json'), JSON.stringify(report, null, 2) + '\n');
const query = (sql, args = []) => withDatabase(dsn, async db => (await db.query(sql, args)).rows);

async function start(interruption) {
  const privateDir = join(output, 'host-' + ++processNo);
  await mkdir(privateDir);
  const hitFile = join(privateDir, 'interruption.json');
  const session = join(privateDir, 'session.json');
  const args = ['--preserve-symlinks', '--experimental-import-meta-resolve'];
  if (interruption) args.push('scripts/q4-015/recovery-launch.mjs', interruption, hitFile);
  else args.push('scripts/q4-014/start.mjs');
  args.push('--database', database, '--pg-port', pgPort, '--port', port, '--auth-port', authPort, '--private-dir', privateDir);
  const fd = openSync(join(privateDir, 'app.log'), 'wx');
  const child = spawn(process.execPath, args, { cwd: app, stdio: ['ignore', fd, fd], windowsHide: true });
  closeSync(fd);
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  server = { child, exit, privateDir };
  await until(async () => {
    assert.equal(child.exitCode, null, 'Fixture process quit during startup. See its private log.');
    try { return JSON.parse(await readFile(session, 'utf8')).pid === child.pid; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }, { timeout: 50_000, label: 'new isolated fixture listener' });
  const client = await fixtureClient(session);
  assert.equal(client.config.mode, 'deterministic-fixture');
  await client.signIn();
  await client.operator('freeze');
  return { client, hitFile, exit };
}

async function traces(client) {
  try {
    return (await readFile(client.config.trace, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line))
      .filter(message => message.kind === 'sdk-input');
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
async function jobFor(conversationId) {
  const [job] = await query('SELECT id,state,attempts,claim_expires,source_revision FROM ' + product +
    '.memory_jobs WHERE actor_id=$1 AND conversation_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1', [fixtureOwner, conversationId]);
  assert.ok(job, 'The authenticated turn must enqueue an ordinary memory job');
  return job;
}
async function receipt(jobId) {
  const [row] = await query('SELECT status,checkpoint IS NOT NULL AS checkpoint,source_digest,events FROM ' + native +
    ' WHERE operation_id=$1', ['memory-job:' + jobId]);
  assert.equal(row?.status, 'completed');
  assert.equal(row.checkpoint, true);
  assert.ok(row.events.some(event => event.name === 'prepared'));
  assert.equal(row.events.filter(event => event.name === 'published').length, 1);
  return { status: row.status, checkpoint: row.checkpoint, sourceDigest: row.source_digest,
    events: row.events.map(event => event.name) };
}
async function journal(jobId) {
  const [row] = await query('SELECT state,attempt_id,source_revision,candidate,execution_ref FROM ' + product +
    '.room_learning_jobs WHERE job_id=$1', [jobId]);
  assert.ok(row);
  return row;
}
const published = jobId => query('SELECT revision,source_revision,execution_ref FROM ' + product +
  '.room_learning_revisions WHERE job_id=$1', [jobId]);
async function stop() {
  const old = server;
  server = undefined;
  if (!old) return;
  if (old.child.exitCode === null && old.child.signalCode === null) old.child.kill();
  await old.exit;
}
const viewState = view => ({ expectedRevision: view.revision, expectedAuthorityRevision: view.authorityRevision });
const sdkText = entry => entry.inputs.prompt.map(message => Array.isArray(message.content)
  ? message.content.filter(value => value.type === 'text').map(value => value.text).join('') : message.content).join('\n');
let later;

try {
  for (const interruption of ['pending', 'prepared', 'published']) {
    const first = await start(interruption);
    const { client } = first;
    const room = await client.room('Recovery at ' + interruption, 'A synthetic review packet.');
    const source = await client.conversation(room.id, 'Original evidence');
    const turn = await client.say(source.id, mira.training);
    const enqueued = await jobFor(source.id);
    assert.equal(enqueued.state, 'queued');
    const abruptlyClosed = client.operator('dispatch').then(() => false, () => true);
    const timeout = AbortSignal.timeout(40_000);
    const exit = await Promise.race([first.exit, new Promise((_, reject) =>
      timeout.addEventListener('abort', () => reject(new Error('Timed out waiting for injected host exit')), { once: true }))]);
    assert.equal(exit.code, 85);
    assert.equal(await abruptlyClosed, true);
    const hit = JSON.parse(await readFile(first.hitFile, 'utf8'));
    assert.equal(hit.point, interruption);
    assert.equal(hit.pid, server.child.pid);

    const abandoned = await jobFor(source.id);
    const held = await journal(abandoned.id);
    const publications = await published(held.execution_ref?.jobId ?? abandoned.id);
    const original = await receipt(abandoned.id);
    const firstModels = (await traces(client)).map(entry => entry.role);
    assert.equal(abandoned.id, enqueued.id);
    assert.equal(abandoned.state, 'running');
    assert.equal(abandoned.attempts, 1);
    assert.equal(held.state, interruption);
    assert.equal(Boolean(held.candidate), interruption !== 'pending');
    assert.equal(Boolean(held.execution_ref), interruption !== 'pending');
    assert.equal(publications.length, interruption === 'published' ? 1 : 0);
    assert.deepEqual(firstModels, ['conversation', 'native-observe', 'room-learning']);
    await stop();

    const restarted = await start();
    assert.notEqual(server.child.pid, hit.pid);
    // Expiry is the actual database clock. Fixtures never update a claim, journal or revision.
    await until(async () => (await query('SELECT claim_expires<=now() AS expired FROM ' + product +
      '.memory_jobs WHERE id=$1', [abandoned.id]))[0].expired, { timeout: 25_000, label: 'real database claim expiry' });
    const wake = await restarted.client.operator('dispatch');
    const recovered = await jobFor(source.id);
    const finished = await journal(abandoned.id);
    const [revision, extra] = await published(abandoned.id);
    assert.equal(wake.handled, 1);
    assert.equal(recovered.state, 'completed');
    assert.equal(recovered.attempts, 2);
    assert.equal(recovered.id, abandoned.id);
    assert.equal(finished.state, 'published');
    assert.equal(finished.attempt_id, held.attempt_id);
    assert.equal(revision.revision, 1);
    assert.equal(extra, undefined);
    assert.deepEqual(revision.execution_ref, finished.execution_ref);
    assert.equal(revision.execution_ref.attemptId, held.attempt_id);
    assert.equal(revision.source_revision, abandoned.source_revision);
    if (held.execution_ref) assert.deepEqual(finished.execution_ref, held.execution_ref);
    const recoveredNative = await receipt(abandoned.id);
    assert.equal(recoveredNative.sourceDigest, original.sourceDigest);
    assert.deepEqual(await traces(restarted.client), []);
    assert.equal((await restarted.client.operator('dispatch')).handled, 0);
    assert.deepEqual(await traces(restarted.client), []);
    const events = await query('SELECT state,code FROM ' + product + '.memory_job_events WHERE job_id=$1 ORDER BY id', [abandoned.id]);
    assert.deepEqual(events.map(event => event.state), ['queued', 'running', 'retryable', 'running', 'completed']);
    assert.equal(events[2].code, 'HOST_INTERRUPTED');
    const view = await restarted.client.inspect(source.id);
    assert.equal(view.revision, 1);
    assert.equal(view.fields.length, 3);
    assert.ok(view.fields.every(field => field.sources.length &&
      field.sources.every(ref => ref.conversationId === source.id && mira.training.includes(ref.quote))));
    report.recovery[interruption] = { turnId: turn.turnId, roomId: room.id, conversationId: source.id, jobId: abandoned.id,
      interruption: hit, resumedPid: server.child.pid, journalBefore: held.state, publicationCountBefore: publications.length,
      journalAfter: finished.state, publicationCountAfter: 1, executionRef: revision.execution_ref, sourceRevision: revision.source_revision,
      sourceIds: [...new Set(view.fields.flatMap(field => field.sources.map(ref => ref.id)))],
      beforeNative: original, afterNative: recoveredNative, modelCallsBefore: firstModels, modelCallsAfter: [], events };
    await save();
    console.log('Recovered ' + interruption + ' with one publication and zero repeated model calls.');
    if (interruption === 'published') later = { client: restarted.client, room, source, view };
    else await stop();
  }

  const { client, room, source, view } = later;
  const correction = await client.say(source.id, mira.correction);
  assert.equal((await client.operator('dispatch')).handled, 1);
  const corrected = await client.inspect(source.id);
  const intent = current => current.fields.find(field => field.dimension === 'intent');
  assert.equal(corrected.revision, view.revision + 1);
  assert.match(intent(corrected).text, /owner gives final approval/i);
  assert.notEqual(intent(corrected).sources[0].id, intent(view).sources[0].id);
  const fresh = await client.conversation(room.id, 'Post-correction fresh chat');
  const otherRoom = await client.room('Other review room', 'An unrelated synthetic task.');
  const other = await client.conversation(otherRoom.id, 'Different-room fresh chat');

  async function foreground(conversationId, messageText) {
    const prior = (await traces(client)).length;
    const result = await client.say(conversationId, messageText);
    const later = (await traces(client)).slice(prior);
    assert.equal(later.length, 1);
    assert.equal(later[0].role, 'conversation');
    const [turn] = await query('SELECT room_guidance_revision FROM ' + product + '.conversation_turns WHERE turn_id=$1', [result.turnId]);
    return { id: result.turnId, revision: turn.room_guidance_revision, input: sdkText(later[0]) };
  }

  const current = await foreground(fresh.id, mira.fresh);
  assert.equal(current.revision, corrected.revision);
  assert.match(current.input, /The owner gives final approval for Cedar-47. Mira checks wording only./);
  assert.doesNotMatch(current.input, /Mira might give final approval/);
  const separate = await foreground(other.id, 'Provide a brief status in this unrelated room, and leave the Desk untouched.');
  assert.equal(separate.revision, null);
  assert.doesNotMatch(separate.input, /<room-guidance>|Cedar-47/);

  const ref = intent(corrected).sources[0];
  const care = await client.care(fresh.id, 'forget', { ...viewState(corrected), sourceId: ref.id, sourceConversationId: ref.conversationId });
  assert.ok(care.body.ok);
  const after = await client.inspect(source.id);
  assert.ok(after.revision > corrected.revision);
  assert.ok(after.fields.every(field => field.sources.every(item => item.id !== ref.id)));
  assert.equal(after.history.find(entry => entry.revision === corrected.revision).eligible, false);
  const restore = await client.care(fresh.id, 'restore', {
    ...viewState(after), revision: corrected.revision,
  }, undefined, [409]);
  assert.equal(restore.body.code, 'ROOM_GUIDANCE_RESTORE_INELIGIBLE');
  const afterConversation = await client.conversation(room.id, 'Post-Forget fresh chat');
  const afterForget = await foreground(afterConversation.id, 'Check the current decision roles in a fresh context. Leave the Desk untouched.');
  assert.doesNotMatch(afterForget.input, /The owner gives final approval for Cedar-47. Mira checks wording only./);
  assert.ok((await client.detail(source.id)).messages.some(message => message.text.includes(ref.quote)));
  report.eligibility = { correctionTurnId: correction.turnId, correctedRevision: corrected.revision, supersededSourceId: intent(view).sources[0].id,
    forgottenSourceId: ref.id, forgetRevision: after.revision, refusedRestoreCode: restore.body.code, originalTranscriptReadable: true,
    fresh: { turnId: current.id, revision: current.revision, inputDigest: hash(current.input), supersededTextPresent: false },
    sameRoomAfterForget: { turnId: afterForget.id, revision: afterForget.revision, inputDigest: hash(afterForget.input), forgottenTextPresent: false },
    differentRoom: { turnId: separate.id, revision: separate.revision, inputDigest: hash(separate.input), otherRoomBlockPresent: false },
    foregroundCallsPerProbe: 1 };
  report.passed = true;
  await save();
  console.log('The resolved proof is recovery.json in the supplied private output directory.');
} finally {
  await stop();
}
