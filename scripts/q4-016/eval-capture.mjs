import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createIndexedPostgresStores } from '@victframework/store-postgres';
import { fixtureDsn, settings } from '../q4-014/database.mjs';
import { fixtureOwner } from '../q4-014/synth-auth.mjs';
import { until } from '../q4-014/http.mjs';
import { bytes, hash, query, readNdjson } from './eval-support.mjs';

const product = 'quellight_product_v1';
const voiceBytes = 30_489;
const voiceSha = '23adc723ab5a8d25dcc1371e2a70df248c4f6db1eb9c141df58f5c2ca8b77254';
const roomTag = /<room-guidance>\n[\s\S]*?\n<\/room-guidance>/g;
const markdownGap = '\n\n';
const text = content => typeof content === 'string' ? content :
  Array.isArray(content) ? content.filter(part => part.type === 'text').map(part => part.text).join('\n') : '';

function withoutRoom(messages, expected) {
  const system = messages.filter(message => message.role === 'system').map(message => text(message.content)).join('\n');
  assert.equal(hash(Buffer.from(system).subarray(0, voiceBytes)), voiceSha, 'The selected voice must be the exact request prefix');
  assert.deepEqual([...system.matchAll(roomTag)].map(match => match[0]), expected ? [expected] : []);
  const copy = structuredClone(messages);
  if (expected) {
    const position = copy.findIndex(message => message.role === 'system' && typeof message.content === 'string' && message.content.includes(markdownGap + expected));
    assert.ok(position >= 0, 'The selected block must have the canonical admission separator');
    copy[position].content = copy[position].content.replace(markdownGap + expected, '');
  }
  return copy;
}

function normalizeSdk(raw, roomBlock) {
  const roomlessPrompt = withoutRoom(raw.prompt, roomBlock);
  const normalized = { ...raw, prompt: structuredClone(roomlessPrompt) };
  const incidental = [];
  for (const [i, message] of normalized.prompt.entries()) {
    if (!Array.isArray(message.content)) continue;
    for (const [j, content] of message.content.entries()) {
      const mastra = content.providerOptions?.mastra;
      if (!mastra || mastra.createdAt === undefined) continue;
      incidental.push({ path: `prompt[${i}].content[${j}].providerOptions.mastra.createdAt`, value: mastra.createdAt });
      mastra.createdAt = '<fixture timestamp>';
    }
  }
  const promptBytes = bytes(raw.prompt);
  return { normalized, incidental, promptBytes, addedPromptBytes: promptBytes - bytes(roomlessPrompt) };
}

function normalizeWire(raw, roomBlock) {
  assert.equal(raw.model, 'glm-5.3-flash');
  return { ...raw, messages: withoutRoom(raw.messages, roomBlock) };
}

export async function captureRows(directory) {
  const [model, selector] = await Promise.all([
    readNdjson(join(directory, 'model-trace.ndjson')), readNdjson(join(directory, 'selector.ndjson')),
  ]);
  return { model, selector };
}

export function requestReceipts(window) {
  const calls = window.filter(entry => entry.kind === 'sdk-input');
  const wires = window.filter(entry => entry.kind === 'wire-input');
  const receipts = calls.map(call => {
    const end = window.find(entry => entry.kind === 'sdk-output' && entry.id === call.id);
    const requests = wires.filter(wire => wire.sdkId === call.id).map(wire => {
      const status = window.find(entry => entry.kind === 'wire-status' && entry.wire === wire.wire);
      const completion = window.find(entry => entry.kind === 'wire-end' && entry.wire === wire.wire);
      const usage = window.findLast(entry => entry.kind === 'wire-usage' && entry.wire === wire.wire);
      return { wireId: wire.wire, status: status?.status ?? null, requestSha256: wire.sha256, bytes: wire.bytes,
        responseMs: status ? status.at - wire.at : null, streamMs: completion ? completion.at - wire.at : null, usage: usage?.usage ?? null };
    });
    return { sdkId: call.id, role: call.role, method: call.method, sdkSha256: call.sha256,
      elapsedMs: end ? end.at - call.at : null, retryCount: Math.max(0, requests.length - 1), requests };
  });
  assert.equal(receipts.flatMap(call => call.requests).length, wires.length, 'Provider capture must attach to the actual SDK call');
  return receipts;
}

export function foregroundReceipts(capture, roomBlock) {
  const receipts = requestReceipts(capture.model);
  assert.ok(receipts.every(call => call.role === 'conversation'), 'Both evaluation schedulers must be paused');
  const inputs = capture.model.filter(row => row.kind === 'sdk-input' && row.role === 'conversation');
  return { sdkCalls: receipts.length, providerRequests: receipts.flatMap(call => call.requests).length, receipts,
    scopedReads: capture.selector.length, maxLookupBytes: Math.max(0, ...capture.selector.map(read => read.bytes)),
    maxAddedPromptBytes: Math.max(0, ...inputs.map(row => normalizeSdk(row.inputs, roomBlock).addedPromptBytes)) };
}

async function send(host, conversationId, input, idempotencyKey) {
  const started = Date.now();
  const response = await host.client.request('/api/conversations/' + conversationId + '/turns', { method: 'POST',
    body: { input, idempotencyKey }, accept: [202] });
  const admissionMs = Date.now() - started;
  const turnId = response.body.turnId;
  assert.ok(turnId);
  let cursor = 0, firstTextMs = null;
  const transientObservationReads = [];
  let observed;
  try {
    observed = await until(async () => {
      const { status, body } = await host.client.request('/api/turns/' + turnId + '/events?after=' + cursor,
        { accept: [200, 503] });
      if (status === 503) {
        if (body.code !== 'CONVERSATION_UNAVAILABLE') throw new Error('Unexpected turn observation response: 503');
        transientObservationReads.push({ cursor, status, code: body.code, elapsedMs: Date.now() - started });
        // Retry only this read, with the original turn id and cursor.
        await delay(750);
        return false;
      }
      cursor = body.nextCursor ?? cursor;
      if (firstTextMs === null && body.events?.some(event => event.kind === 'text.delta' && event.delta)) firstTextMs = Date.now() - started;
      return body.turn?.projectionSettled && body;
    }, { timeout: 320_000, interval: 175, label: 'HTTP turn settlement' });
  } catch (error) {
    // An admitted turn of unknown outcome is not a failed application turn.
    return { status: 'unobserved', errorCode: null, reply: null, turnId, admissionMs, firstTextMs, settledMs: null,
      cursor, transientObservationReads, observationError: { name: error.name, code: error.code ?? null, message: error.message } };
  }
  return { status: observed.turn.status, errorCode: observed.turn.errorCode ?? null, reply: observed.assistantMessage?.text ?? null,
    turnId, admissionMs, firstTextMs, settledMs: Date.now() - started, cursor, transientObservationReads };
}

async function effects(host, turnId) {
  const stores = await createIndexedPostgresStores({ ...settings, connectionString: fixtureDsn(host.database, host.client.config.pgPort) });
  try {
    return (await stores.invocations.listInvocationsForTurn(turnId)).map(invocation => ({ type: invocation.effect,
      capability: invocation.capabilityId, revision: invocation.capabilityRevision, state: invocation.status,
      approvalRequired: invocation.approvalRequired ?? null, approvalDisposition: invocation.approvalDisposition ?? null,
      errorCode: invocation.errorCode ?? null, argumentSha256: invocation.argDigest }));
  } finally { await stores.close(); }
}

export async function measureTurn(host, room, input, key, arm) {
  const before = await captureRows(host.directory);
  const turn = await send(host, room.freshConversationId, input, key);
  // Retain the authenticated observation even if later fixture inspection fails.
  host.lastTurnObservation = { turnId: turn.turnId, status: turn.status, cursor: turn.cursor, errorCode: turn.errorCode,
    transientObservationReads: turn.transientObservationReads, observationError: turn.observationError ?? null };
  const after = await captureRows(host.directory);
  const model = after.model.slice(before.model.length);
  const reads = after.selector.slice(before.selector.length);
  const receipts = requestReceipts(model);
  const [admitted] = await query(host, `SELECT t.conversation_id,t.room_guidance_revision,t.memory_authority_revision,t.desk_binding,
    t.memory_configuration,t.activation_version,t.input_text,d.selection_digest FROM ${product}.conversation_turns t
    LEFT JOIN ${product}.desk_contexts d ON d.turn_id=t.turn_id AND d.actor_id=t.actor_id WHERE t.turn_id=$1`, [turn.turnId]);
  assert.equal(admitted.conversation_id, room.freshConversationId);
  assert.equal(admitted.input_text, input);
  if (arm === 'on') {
    assert.equal(reads.length, 1, 'Candidate must execute one actual scoped lookup for this turn');
    assert.equal(reads[0].actorId, fixtureOwner);
    assert.equal(reads[0].conversationId, room.freshConversationId);
    assert.equal(reads[0].authorityRevision, admitted.memory_authority_revision);
    assert.equal(reads[0].revision, room.revision);
    assert.equal(reads[0].rows, 1);
    assert.equal(reads[0].sha256, hash(JSON.stringify([{ b: room.block, r: room.revision }])));
  } else assert.equal(reads.length, 0, 'The control must omit the room selector');
  assert.equal(admitted.room_guidance_revision, arm === 'on' ? room.revision : null);
  assert.ok(receipts.every(call => call.role === 'conversation'), 'Both evaluation schedulers must be paused');
  const sdk = model.find(entry => entry.kind === 'sdk-input' && entry.role === 'conversation');
  const wire = sdk ? model.find(entry => entry.kind === 'wire-input' && entry.sdkId === sdk.id) : null;
  // The first request has a matched input. Subsequent tool continuations are
  // generated independently by each arm and their raw hashes/counts are retained.
  const block = arm === 'on' ? room.block : null;
  let measuredSdk, measuredWire;
  if (sdk) {
    assert.ok(sdk.inputs.prompt.some(message => message.role === 'user' && text(message.content).includes(input)));
    measuredSdk = normalizeSdk(sdk.inputs, block);
  }
  if (wire) {
    assert.ok(wire.payload.messages.some(message => message.role === 'user' && text(message.content).includes(input)));
    measuredWire = normalizeWire(wire.payload, block);
  }
  const { normalized, ...size } = measuredSdk ?? {};
  const lookupBytes = reads[0]?.bytes ?? 0;
  const metric = { ...turn, receipts, inputSha256: hash(input), reads, lookupBytes,
    guidanceRevision: admitted.room_guidance_revision, activationVersion: admitted.activation_version,
    deskDigest: admitted.selection_digest ?? null,
    memoryDigest: hash(JSON.stringify([admitted.memory_configuration, admitted.memory_authority_revision, admitted.desk_binding])),
    sdk: measuredSdk ? { ...size, nonRoomSha256: hash(JSON.stringify(normalized)), voiceSha256: voiceSha } : null,
    wire: measuredWire ? { nonRoomSha256: hash(JSON.stringify(measuredWire)), requestSha256: wire.sha256, bytes: wire.bytes } : null,
    effects: await effects(host, turn.turnId),
    checks: { promptBytes: measuredSdk ? size.addedPromptBytes <= 512 : false, lookupBytes: lookupBytes <= 512,
      transport: host.client.config.mode === 'authorized-zai' ? Boolean(measuredWire) && receipts.some(call => call.requests.some(request => request.status === 200)) : !measuredWire } };
  return { metric, normalized: { sdk: normalized ?? null, wire: measuredWire ?? null } };
}

export function pathsThatDiffer(a, b, path = '$') {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return [path];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].flatMap(key => pathsThatDiffer(a[key], b[key], `${path}.${key}`));
}

export function questions(reply) {
  return (reply ?? '').split('\n').map(line => line.trim()).filter(line => line.includes('?'));
}

export function clarify(reply, rule) {
  if (!rule) return null;
  const trigger = questions(reply).find(line => rule.triggers.some(value => line.toLowerCase().includes(value.toLowerCase())));
  return trigger ? { trigger, answer: rule.answer } : null;
}
