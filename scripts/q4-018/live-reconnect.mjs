import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createIndexedPostgresStores } from '@victframework/store-postgres';
import { fixtureClient, until } from '../q4-014/http.mjs';
import { fixtureDsn, settings, withDatabase } from '../q4-014/database.mjs';

const [sessionPath, output] = process.argv.slice(2);
assert.ok(sessionPath && output, 'Use live-reconnect.mjs SESSION_JSON OUTPUT_JSON');
const sender = await fixtureClient(sessionPath, { retryEventAuth: true });
assert.match(sender.config.database, /^q4_014_q18_live_[a-z0-9_]+$/);
assert.equal(sender.config.mode, 'authorized-zai');
const hash = value => createHash('sha256').update(value).digest('hex');
const pin = '23adc723ab5a8d25dcc1371e2a70df248c4f6db1eb9c141df58f5c2ca8b77254';
const result = { schema: 'quellight.q4-018.live-reconnect@1', passed: false, transientObservation503s: 0 };
const save = () => writeFile(output, JSON.stringify(result, null, 2) + '\n');
const marker = 'End of the Harbor import rehearsal.';
const input = [
  'Draft a detailed, approximately 1,000-word operator rehearsal for the fictional Harbor CSV import tool.',
  'Use exactly the supplied scenario. An operator must validate the header, reject a duplicate record inside one file,',
  'recover after a dropped upload acknowledgement using the same submission, and compare the preview to the committed import.',
  'Cover setup, sample rows, the normal walkthrough, each fault, the exact expected visible result and teardown.',
  'Give practical operator steps and explicit pass or fail conditions for each scenario. Keep owner release approval pending.',
  'Reply here in chat for this turn only and leave the Desk untouched. End with this exact standalone sentence: ' + marker,
].join(' ');

async function trace() {
  try {
    return (await readFile(sender.config.trace, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
const foreground = rows => rows.filter(row => row.kind === 'sdk-input' && row.role === 'conversation');
const wait = { timeout: 315_000, interval: 650 };
const startedAt = Date.now();
let cursor = 0;
const fragments = [];
async function observe(client, id) {
  const { status, body } = await client.request('/api/turns/' + id + '/events?after=' + cursor, { accept: [200, 503] });
  if (status === 503) {
    assert.equal(body.code, 'CONVERSATION_UNAVAILABLE');
    result.transientObservation503s++;
    return false;
  }
  assert.equal(body.turn.id, id);
  assert.ok(body.nextCursor >= cursor);
  for (const event of body.events) {
    assert.ok(event.sequence > cursor && event.sequence <= body.nextCursor);
    if (event.kind === 'text.delta') fragments.push(event.delta);
  }
  cursor = body.nextCursor;
  return body;
}

try {
  await sender.signIn();
  assert.equal((await sender.operator('freeze')).automatic, false);
  const room = await sender.room('Harbor rehearsal', 'Keep import checks concrete and reversible.');
  const conversation = await sender.conversation(room.id, 'Long reply after reconnect');
  const request = { input, idempotencyKey: randomUUID() };
  const url = '/api/conversations/' + conversation.id + '/turns';
  const issued = await sender.request(url, { method: 'POST', body: request, accept: [202] });
  const turnId = result.turnId = issued.body.turnId;
  result.conversationId = conversation.id;
  await save();

  const early = await until(async () => {
    const body = await observe(sender, turnId);
    return body && fragments.length && body;
  }, { ...wait, label: 'first durable text on the admitted live turn' });
  assert.notEqual(early.turn.projectionSettled, true, 'The client must detach during the live reply');
  result.detached = { cursor, textBytes: Buffer.byteLength(fragments.join('')), afterMs: Date.now() - startedAt };
  await save();

  // The original client stops polling. Wait on the private model receipt
  // before creating an independent authenticated HTTP client for this turn.
  const sdkFinish = await until(async () => {
    const rows = await trace();
    const call = foreground(rows)[0];
    return call && rows.find(row => row.kind === 'sdk-output' && row.id === call.id);
  }, { ...wait, label: 'provider completion while disconnected' });
  result.providerCompletedWhileDetached = true;
  const reopened = await fixtureClient(sessionPath, { retryEventAuth: true });
  await reopened.signIn();
  const final = await until(async () => {
    const body = await observe(reopened, turnId);
    return body && body.turn.projectionSettled && body;
  }, { ...wait, label: 'durable terminal reply on the original cursor' });
  assert.equal(final.turn.status, 'completed');
  const text = final.assistantMessage.text;
  assert.ok(Buffer.byteLength(text) >= 3500, 'Long reply should be at least 3,500 visible UTF-8 bytes');
  assert.ok(text.slice(-128).includes(marker));
  assert.equal(fragments.join(''), text);
  assert.equal(sdkFinish.text, text);

  const detail = await reopened.detail(conversation.id);
  assert.equal(detail.lastTurn.id, turnId);
  assert.equal(detail.messages.find(message => message.id === turnId + ':assistant')?.text, text);
  const replay = await reopened.request(url, { method: 'POST', body: request, accept: [202] });
  assert.equal(replay.body.turnId, turnId);
  assert.equal(replay.body.status, 'completed');
  const conflicting = await reopened.request(url, { method: 'POST',
    body: { ...request, input: input + ' Changed request.' }, accept: [409] });
  assert.equal(conflicting.body.code, 'TURN_IDEMPOTENCY_CONFLICT');

  const dsn = fixtureDsn(sender.config.database, sender.config.pgPort);
  const row = await withDatabase(dsn, async db => {
    const { rows } = await db.query(`SELECT execution_state,output_text,published_sequence,updated_at,
      (SELECT count(*)::int FROM quellight_product_v1.desk_items WHERE room_id=$2) AS desk_items
      FROM quellight_product_v1.conversation_turns WHERE turn_id=$1`, [turnId, room.id]);
    return rows[0];
  });
  assert.equal(row.execution_state, 'settled');
  assert.equal(row.output_text, text);
  assert.equal(row.desk_items, 0);
  const stores = await createIndexedPostgresStores({ ...settings, connectionString: dsn });
  try {
    const indexed = await stores.turns.getTurn(turnId);
    assert.equal(indexed.status, 'completed');
    assert.equal((await stores.invocations.listInvocationsForTurn(turnId)).length, 0);
    result.indexed = { status: indexed.status, terminalAt: indexed.terminalAt };
  } finally { await stores.close(); }

  const rows = await trace();
  const [call] = foreground(rows);
  assert.equal(foreground(rows).length, 1);
  const wire = rows.filter(row => row.kind === 'wire-input' && row.sdkId === call.id);
  assert.equal(wire.length, 1);
  const [wireCall] = wire;
  assert.equal(wireCall.payload.model, 'glm-5.3-flash');
  const voice = wireCall.payload.messages.find(message => message.role === 'system').content;
  assert.equal(hash(Buffer.from(voice).subarray(0, 30_489)), pin);
  const receipt = rows.find(row => row.kind === 'wire-status' && row.wire === wireCall.wire);
  assert.equal(receipt.status, 200);
  result.cursor = cursor;
  result.retrieved = { textBytes: Buffer.byteLength(text), sha256: hash(text), terminalMarker: marker,
    fragmentCount: fragments.length, applicationState: row.execution_state,
    applicationSettledAt: row.updated_at, sameTranscript: true, exactReplay: true, changedInputRejected: true };
  result.provider = { model: wireCall.payload.model, foregroundSdkCalls: 1, requests: 1, status: 200,
    sdkInputSha256: call.sha256, providerInputSha256: wireCall.sha256, outputSha256: hash(sdkFinish.text),
    sdkCompletedAt: sdkFinish.at, voiceSha256: pin,
    usage: rows.findLast(row => row.kind === 'wire-usage' && row.wire === wireCall.wire)?.usage ?? null };
  result.passed = true;
} finally {
  await save();
}
console.log(JSON.stringify({ passed: result.passed, cursor: result.cursor, bytes: result.retrieved?.textBytes }));
