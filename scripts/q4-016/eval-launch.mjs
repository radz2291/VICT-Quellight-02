import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

// Reuse the installed-app launcher and record the rows from the real scoped
// selector. The probe has no authority to construct, change or publish guidance.
const [directory, database] = process.argv.splice(2, 2);
assert.ok(directory && /^q4_014_q16_eval_[a-z0-9_]+$/.test(database));
const port = process.argv[process.argv.indexOf('--port') + 1];
assert.match(port ?? '', /^\d{4,5}$/);
const live = process.argv.some(argument => argument === '--provider-key-file' || argument.startsWith('--provider-key-file='));
const read = 'quellight.q4-016.selector-read';
const plugin = 'quellight.q4-016.selector-probe';
globalThis[Symbol.for(read)] = (actorId, conversationId, authorityRevision, rows) => {
  const serialized = JSON.stringify(rows);
  appendFileSync(join(directory, 'selector.ndjson'), JSON.stringify({ at: Date.now(), actorId,
    conversationId, authorityRevision, rows: rows.length, revision: rows[0]?.r ?? null,
    bytes: Buffer.byteLength(serialized), sha256: createHash('sha256').update(serialized).digest('hex') }) + '\n', { mode: 0o600 });
};
globalThis[Symbol.for(plugin)] = {
  name: 'quellight-q4-016-selector-probe', enforce: 'pre',
  transform(code, id, options) {
    if (!options?.ssr || !id.replaceAll('\\', '/').endsWith('/src/lib/server/room-learning/store.ts')) return;
    const seam = '  const row = result.rows[0];';
    assert.equal(code.split(seam).length, 2, 'Expected one installed selector return');
    return code.replace(seam, `  globalThis[Symbol.for('${read}')](actorId, conversationId, authorityRevision, result.rows);\n${seam}`);
  },
};

const fixture = new URL('../q4-014/start.mjs', import.meta.url).href;
const fixtureModel = new URL('../q4-014/fixture-model.mjs', import.meta.url).href;
const hooks = registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!live && url === fixtureModel) {
      const code = Buffer.from(loaded.source).toString('utf8');
      const start = '        if (quote) result.set(dimension, { dimension, sourceId: id, quote, text: quote,';
      assert.equal(code.split(start).length, 2);
      const replacement = `        if (quote && dimension === 'understanding') result.set(dimension, {
          dimension, sourceId: id, quote: line.trim(), text: line.trim(), certainty: 'stated',
          purposeChange: synthesis.prior.some(field => field.dimension === 'understanding') ? 'redirect' : 'establish',
        });
        else if (quote) result.set(dimension, { dimension, sourceId: id, quote, text: quote,`;
      return { ...loaded, source: code.replace(start, replacement) };
    }
    if (url !== fixture) return loaded;
    const code = Buffer.from(loaded.source).toString('utf8');
    const seam = 'plugins: [fixture]';
    const cache = "cacheDir: join(app, '.local', 'q4-014', 'vite')";
    assert.equal(code.split(seam).length, 2);
    assert.equal(code.split(cache).length, 2);
    return { ...loaded, source: code.replace(seam, `plugins: [fixture, globalThis[Symbol.for('${plugin}')]]`)
      .replace(cache, `cacheDir: join(app, '.local', 'q4-016', 'vite-${port}')`) };
  },
});
try { await import(fixture); }
finally { hooks.deregister(); }
