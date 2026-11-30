import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { HostedCoordinationError } from '@victframework/runtime';
import { createServer } from 'vite';

let server, watchMemoryAttempt;
before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error',
    server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
  ({ watchMemoryAttempt } = await server.ssrLoadModule('/src/lib/server/memory/foreground.ts'));
});
after(async () => server?.close());

function fixture(renew) {
  const lease = { scopeId: 'native-observe-thread', actorId: 'synthetic-owner', ownerId: 'original-holder',
    fence: 17, expiresAt: Date.now() + 4000, purpose: 'work' };
  const pool = { async query() { return { rows: [{ failure_code: null, room_id: 'synthetic-room' }] }; } };
  const watch = watchMemoryAttempt({ coordination: { pool, renew } },
    { id: 'synthetic-job', actor_id: 'synthetic-owner', claim_token: 'original-claim' },
    lease, new Date(Date.now() + 10_000));
  return { watch, lease };
}

test('an unconfirmed native renewal retries the same holder and generation once', async () => {
  const attempts = [];
  const { watch, lease } = fixture(async (current, leaseMs) => {
    attempts.push({ current, leaseMs });
    if (attempts.length === 1) throw new HostedCoordinationError('HOSTED_DATABASE_UNAVAILABLE');
    return { ...current, expiresAt: current.expiresAt + leaseMs };
  });
  try {
    const renewed = await watch.coordination.renew(lease, 4000);
    assert.deepEqual(attempts, [{ current: lease, leaseMs: 4000 }, { current: lease, leaseMs: 4000 }]);
    assert.deepEqual(renewed, { ...lease, expiresAt: lease.expiresAt + 4000 });
  } finally { await watch.close(); }
});

test('native renewal rejects a stale generation and bounds a repeated database failure', async () => {
  for (const [code, expectedAttempts] of [['HOSTED_FENCED', 1], ['HOSTED_DATABASE_UNAVAILABLE', 2]]) {
    let attempts = 0;
    const { watch, lease } = fixture(async () => {
      attempts++;
      throw new HostedCoordinationError(code);
    });
    try {
      await assert.rejects(watch.coordination.renew(lease, 4000), { code });
      assert.equal(attempts, expectedAttempts);
    } finally { await watch.close(); }
  }
});
