import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { purposeScenario as scenario } from './purpose-cases.mjs';

const [version] = process.argv.splice(2, 1);
assert.ok(['baseline', 'candidate'].includes(version));
assert.ok(!process.argv.some(arg => arg === '--provider-key-file' || arg.startsWith('--provider-key-file=')));
const databaseIndex = process.argv.indexOf('--database');
assert.ok(databaseIndex >= 0);
assert.match(process.argv[databaseIndex + 1], /^q4_014_q16_purpose_[a-z0-9_]+$/);

// Vary only the synthetic transport response. Product prompts, source selection,
// journaling, publication and foreground admission still run through the app.
const synthesis = Symbol.for('quellight.q4-016.purpose-fixture');
globalThis[synthesis] = ({ sources }) => {
  const inputs = [
    { dimension: 'understanding', quote: scenario.original, purposeChange: 'establish' },
    { dimension: 'intent', quote: scenario.intent },
    { dimension: 'attunement', quote: scenario.attunement },
    { dimension: 'understanding', quote: scenario.oneOff },
    { dimension: 'understanding', quote: 'use this room to test spreadsheet imports.', purposeChange: 'redirect' },
    { dimension: 'understanding', quote: scenario.cutoffQuote, purposeChange: 'redirect' },
    { dimension: 'understanding', quote: scenario.long, text: scenario.compactLong, purposeChange: 'redirect' },
    { dimension: 'understanding', quote: scenario.redirect, purposeChange: 'redirect' },
  ];
  return JSON.stringify(inputs.flatMap(({ dimension, quote, text = quote, purposeChange }) => {
    const source = sources.find(original => original.text.includes(quote));
    if (!source) return [];
    return [{ dimension, sourceId: source.id, quote, text, certainty: 'stated',
      ...(version === 'candidate' && purposeChange ? { purposeChange } : {}) }];
  }));
};

const fixture = new URL('../q4-014/fixture-model.mjs', import.meta.url).href;
const hooks = registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== fixture) return loaded;
    const code = Buffer.from(loaded.source).toString('utf8');
    const seam = '  if (synthesis) {';
    assert.equal(code.split(seam).length, 2, 'Unexpected synthetic synthesis seam');
    return { ...loaded, source: code.replace(seam,
      "  if (synthesis) return globalThis[Symbol.for('quellight.q4-016.purpose-fixture')](synthesis);\n  if (synthesis) {") };
  },
});
try { await import('../q4-014/start.mjs'); }
finally { hooks.deregister(); }
