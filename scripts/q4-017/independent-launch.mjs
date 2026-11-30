import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const [interruption, marker] = process.argv.splice(2, 2);
assert.ok(['native-prepared', 'room-prepared', 'none'].includes(interruption));
assert.ok(marker);
assert.ok(!process.argv.some(arg => arg === '--provider-key-file' || arg.startsWith('--provider-key-file=')));

const interrupt = 'quellight.q4-017.independent-interruption';
globalThis[Symbol.for(interrupt)] = (point, operationId) => {
  if (point !== interruption) return;
  writeFileSync(marker, JSON.stringify({ point, operationId, pid: process.pid, at: new Date().toISOString() }) + '\n', { flag: 'wx' });
  // The durable write has returned. Exit the host before it can publish or clean up.
  process.exit(85);
};

function replaceOnce(code, seam, replacement) {
  assert.equal(code.split(seam).length, 2, 'Expected one fixture boundary: ' + seam);
  return code.replace(seam, replacement);
}

const instrumentNative = 'quellight.q4-017.independent-native';
globalThis[Symbol.for(instrumentNative)] = store => {
  const transaction = new AsyncLocalStorage();
  const { nativeAtomic, nativeRecoveryRecord } = store;
  store.nativeRecoveryRecord = async function (command) {
    const result = await nativeRecoveryRecord.call(this, command);
    const markers = transaction.getStore();
    if (markers && command.operation === 'update' && command.status === 'prepared' &&
        command.operationId.startsWith('memory-job:')) markers.push(command.operationId);
    return result;
  };
  store.nativeAtomic = async function (authority, work) {
    const markers = [];
    const result = await nativeAtomic.call(this, authority, () => transaction.run(markers, work));
    assert.ok(markers.length <= 1);
    if (markers.length) globalThis[Symbol.for(interrupt)]('native-prepared', markers[0]);
    return result;
  };
};

const plugin = 'quellight.q4-017.independent-plugin';
globalThis[Symbol.for(plugin)] = {
  name: 'quellight-q4-017-independent-interruption', enforce: 'pre',
  transform(code, id, opts) {
    if (!opts?.ssr) return;
    const path = id.replaceAll('\\', '/');
    if (interruption === 'native-prepared' && path.endsWith('/src/lib/server/memory/native.ts')) {
      const service = '    const service = new MastraMemoryService({';
      return replaceOnce(code, service, `    globalThis[Symbol.for('${instrumentNative}')](hosted.store);\n${service}`);
    }
    if (interruption === 'room-prepared' && path.endsWith('/src/lib/server/room-learning/worker.ts')) {
      const publish = "  await stage('publish', async db => {";
      return replaceOnce(code, publish, `  globalThis[Symbol.for('${interrupt}')]('room-prepared', 'memory-job:' + job.id);\n${publish}`);
    }
  },
};

const fixture = new URL('../q4-014/start.mjs', import.meta.url).href;
const fixtureModel = new URL('../q4-014/fixture-model.mjs', import.meta.url).href;
const hooks = registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url === fixtureModel) {
      // Q4-016's fixture uses the complete cited purpose sentence and its change class.
      const code = Buffer.from(loaded.source).toString('utf8');
      const input = '        if (quote) result.set(dimension, { dimension, sourceId: id, quote, text: quote,';
      const purpose = `        if (quote && dimension === 'understanding') result.set(dimension, {
          dimension, sourceId: id, quote: line.trim(), text: line.trim(), certainty: 'stated',
          purposeChange: synthesis.prior.some(field => field.dimension === 'understanding') ? 'redirect' : 'establish',
        });
        else if (quote) result.set(dimension, { dimension, sourceId: id, quote, text: quote,`;
      return { ...loaded, source: replaceOnce(code, input, purpose) };
    }
    if (url !== fixture) return loaded;
    const code = Buffer.from(loaded.source).toString('utf8');
    const withPlugin = replaceOnce(code, 'plugins: [fixture]', `plugins: [fixture, globalThis[Symbol.for('${plugin}')]]`);
    const withCache = replaceOnce(withPlugin, "cacheDir: join(app, '.local', 'q4-014', 'vite')", "cacheDir: join(privateDir, '..', 'vite')");
    // Supply an isolated scheduler deadline, while keeping the actual lease duration and SQL expiry path.
    const fixtureSource = interruption === 'none' ? withCache : replaceOnce(withCache,
      'dispatchMemory(undefined, true)', 'dispatchMemory(new Date(Date.now() + 30_000), true)');
    return { ...loaded, source: fixtureSource };
  },
});
try { await import(fixture); }
finally { hooks.deregister(); }
