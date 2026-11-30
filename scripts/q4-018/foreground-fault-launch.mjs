import assert from 'node:assert/strict';

const option = name => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
assert.ok(!process.argv.some(value => value === '--provider-key-file' || value.startsWith('--provider-key-file=')));
assert.match(option('--database') ?? '', /^q4_014_q18_terminal_[a-z0-9_]+$/u);
for (const name of ['--port', '--auth-port', '--private-dir']) assert.ok(option(name), 'Supply an isolated ' + name);
await import('../q4-014/start.mjs');
