import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const [interruption, marker] = process.argv.splice(2, 2);
assert.ok(['pending', 'prepared', 'published'].includes(interruption));
assert.ok(marker);
assert.ok(!process.argv.some(arg => arg === '--provider-key-file' || arg.startsWith('--provider-key-file=')));

const interrupt = Symbol.for('quellight.q4-015.recovery-interrupt');
globalThis[interrupt] = point => {
  if (point !== interruption) return;
  writeFileSync(marker, JSON.stringify({ point, pid: process.pid, at: new Date().toISOString() }) + '\n');
  // Simulate host loss without running application cleanup or release handlers.
  process.exit(85);
};

function insertHook(code, target, point, after = false) {
  assert.equal(code.split(target).length, 2, 'Unexpected room worker boundary for ' + point);
  const hook = "  globalThis[Symbol.for('quellight.q4-015.recovery-interrupt')]('" + point + "');\n";
  return code.replace(target, after ? target + hook : hook + target);
}

const plugin = Symbol.for('quellight.q4-015.recovery-plugin');
globalThis[plugin] = {
  name: 'quellight-q4-015-recovery',
  enforce: 'pre',
  transform(code, id, options) {
    if (!options?.ssr || !id.replaceAll('\\', '/').endsWith('/src/lib/server/room-learning/worker.ts')) return;
    const beforePrepare = "    await stage('prepare', async db => {";
    const beforePublish = "  await stage('publish', async db => {";
    const afterPublish = "    return { published: changed.length > 0 };\n  });\n";
    const normalized = code.replaceAll('\r\n', '\n');
    return insertHook(insertHook(insertHook(normalized, beforePrepare, 'pending'),
      beforePublish, 'prepared'), afterPublish, 'published', true);
  },
};

const fixture = new URL('../q4-014/start.mjs', import.meta.url).href;
const hooks = registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== fixture) return loaded;
    let code = Buffer.from(loaded.source).toString('utf8');
    const plugins = 'plugins: [fixture]';
    const deadline = 'dispatchMemory(undefined, true)';
    assert.ok(code.includes(plugins) && code.includes(deadline));
    code = code.replace(plugins, "plugins: [fixture, globalThis[Symbol.for('quellight.q4-015.recovery-plugin')]]");
    // Allow the real expired-claim recovery path to run without a five-minute fixture wait.
    code = code.replace(deadline, 'dispatchMemory(new Date(Date.now() + 12_000), true)');
    return { ...loaded, source: code };
  },
});
try { await import(fixture); }
finally { hooks.deregister(); }
