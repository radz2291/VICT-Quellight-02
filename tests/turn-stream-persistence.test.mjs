import assert from 'node:assert/strict';
import test from 'node:test';
import { HostedCoordinationError, InMemoryAgentStreamLedgerStore, streamEventPayloadOf } from '@victframework/runtime';
import { recoverTurnStore, recoverTurnStreamLedger } from '../src/lib/server/conversation/stream-persistence.ts';

const streamId = 'fixture-stream';
const context = { streamId, turnId: 'fixture-turn', actorId: 'fixture-actor', threadId: 'fixture-thread',
  agentProfileVersion: 'fixture-profile', seq: 1 };
const command = event => ({ streamId, kind: event.kind, payload: streamEventPayloadOf({ ...context, ...event }), at: 100 });

test('stream append reconciles a committed durable milestone and transient sequence after lost acknowledgements', async () => {
  const real = new InMemoryAgentStreamLedgerStore();
  let appends = 0;
  const ledger = recoverTurnStreamLedger({
    async appendEvent(value) {
      appends++;
      await real.appendEvent(value);
      throw new HostedCoordinationError('HOSTED_DATABASE_UNAVAILABLE');
    },
    latestSeq: id => real.latestSeq(id),
    listEventsFrom: (...args) => real.listEventsFrom(...args),
    listStreamIds: () => real.listStreamIds(),
  }, streamId);
  assert.equal(await ledger.latestSeq(streamId), 0);
  assert.deepEqual(await ledger.appendEvent(command({ kind: 'response.started' })), { seq: 1, persisted: true });
  assert.deepEqual(await ledger.appendEvent(command({ kind: 'text.delta', delta: 'Field note' })), { seq: 2, persisted: false });
  assert.equal(appends, 2);
  assert.equal(await ledger.latestSeq(streamId), 2);
  assert.deepEqual((await ledger.listEventsFrom(streamId, 0)).map(item => item.kind), ['response.started']);
});

test('a different durable milestone and a lost fence are not retried', async () => {
  const real = new InMemoryAgentStreamLedgerStore();
  let attempts = 0;
  const wrongMilestone = recoverTurnStreamLedger({
    async appendEvent() {
      attempts++;
      await real.appendEvent(command({ kind: 'response.completed' }));
      throw new HostedCoordinationError('HOSTED_DATABASE_UNAVAILABLE');
    },
    latestSeq: id => real.latestSeq(id),
    listEventsFrom: (...args) => real.listEventsFrom(...args),
    listStreamIds: () => real.listStreamIds(),
  }, streamId);
  await wrongMilestone.latestSeq(streamId);
  await assert.rejects(wrongMilestone.appendEvent(command({ kind: 'response.started' })), { code: 'HOSTED_DATABASE_UNAVAILABLE' });
  assert.equal(attempts, 1);

  const lostFence = recoverTurnStreamLedger({
    async appendEvent() { attempts++; throw new HostedCoordinationError('HOSTED_FENCED'); },
    async latestSeq() { return 0; },
    async listEventsFrom() { return []; },
    async listStreamIds() { return []; },
  }, streamId);
  await lostFence.latestSeq(streamId);
  await assert.rejects(lostFence.appendEvent(command({ kind: 'response.started' })), { code: 'HOSTED_FENCED' });
  assert.equal(attempts, 2);
});

const completion = { turnId: 'fixture-turn', status: 'completed', at: 200 };
const running = { turnId: completion.turnId, status: 'running' };
const completed = { ...running, status: 'completed', terminalAt: completion.at };

test('an exact committed terminal receipt resolves a lost acknowledgement without a second write', async () => {
  let writes = 0;
  const diagnostics = [];
  const store = recoverTurnStore({
    async completeTurn(value) {
      assert.deepEqual(value, completion);
      writes++;
      throw new HostedCoordinationError('HOSTED_DATABASE_UNAVAILABLE');
    },
    async getTurn() { return completed; },
  }, (...event) => diagnostics.push(event));
  assert.deepEqual(await store.completeTurn(completion), completed);
  assert.equal(writes, 1);
  assert.deepEqual(diagnostics, [['indexed-settlement', 'confirmed']]);
});

test('an interrupted transaction repeats the original command while its turn remains open', async () => {
  let writes = 0;
  let correlations = 0;
  const store = recoverTurnStore({
    async recordTurnCorrelation(turnId, correlation) {
      assert.equal(turnId, running.turnId);
      assert.deepEqual(correlation, { traceId: 'trace-fixture' });
      if (++correlations === 1) throw Object.assign(new Error(), { code: '25P04' });
    },
    async completeTurn(value) {
      assert.deepEqual(value, completion);
      if (++writes === 1) throw new HostedCoordinationError('HOSTED_DATABASE_UNAVAILABLE');
      return completed;
    },
    async getTurn() { return running; },
  });
  await store.recordTurnCorrelation(running.turnId, { traceId: 'trace-fixture' });
  assert.equal(correlations, 2);
  assert.deepEqual(await store.completeTurn(completion), completed);
  assert.equal(writes, 2);
});

test('a different terminal receipt and a lost fence cannot be used to claim success', async () => {
  for (const code of ['HOSTED_DATABASE_UNAVAILABLE', 'HOSTED_FENCED']) {
    let writes = 0;
    let reads = 0;
    const turns = recoverTurnStore({
      async completeTurn() { writes++; throw new HostedCoordinationError(code); },
      async getTurn() { reads++; return { ...completed, status: 'cancelled' }; },
    });
    await assert.rejects(turns.completeTurn(completion), { code });
    assert.equal(writes, 1);
    assert.equal(reads, code === 'HOSTED_FENCED' ? 0 : 1);
  }
});
