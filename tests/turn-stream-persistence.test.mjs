import assert from 'node:assert/strict';
import test from 'node:test';
import { HostedCoordinationError, InMemoryAgentStreamLedgerStore, streamEventPayloadOf } from '@victframework/runtime';
import { recoverTurnStreamLedger } from '../src/lib/server/conversation/stream-persistence.ts';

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
