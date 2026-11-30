import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

assert.ok(!process.argv.some(arg => arg === '--provider-key-file' || arg.startsWith('--provider-key-file=')));
const databaseIndex = process.argv.indexOf('--database');
assert.ok(databaseIndex >= 0);
assert.match(process.argv[databaseIndex + 1], /^q4_014_q17_obs[a-z0-9_]+$/);

// Hold only the deterministic Observe finish, leaving normal app, native
// adapter, coordination, scheduler, and PostgreSQL on the published paths.
const fixture = new URL('../q4-014/fixture-model.mjs', import.meta.url).href;
const hooks = registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== fixture) return loaded;
    const code = Buffer.from(loaded.source).toString('utf8');
    const seam = /transform\(part, controller\) \{\r?\n          if \(part.type === 'text-delta'\) publicText/;
    assert.equal(code.split(seam).length, 2, 'Unexpected synthetic SDK stream seam');
    return { ...loaded, source: code.replace(seam, `async transform(part, controller) {
          if (role === 'native-observe' && part.type === 'finish') {
            append({ kind: 'fixture-observe-transport-finish', id });
            await new Promise(resolve => setTimeout(resolve, 13000));
          }
          if (part.type === 'text-delta') publicText`) };
  },
});
try { await import('../q4-014/start.mjs'); }
finally { hooks.deregister(); }
