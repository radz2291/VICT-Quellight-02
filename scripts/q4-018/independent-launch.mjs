import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';

const arg = name => process.argv[process.argv.indexOf(name) + 1];
assert.ok(!process.argv.some(value => value === '--provider-key-file' || value.startsWith('--provider-key-file=')));
assert.ok(process.argv.includes('--database') && process.argv.includes('--private-dir'));
assert.match(arg('--database'), /^q4_014_q18_independent_[a-z0-9_]+$/);
const faultsPath = join(arg('--private-dir'), 'independent-faults.ndjson');
const probeName = 'quellight.q4-018.independent-foreground';
const pluginName = probeName + '.plugin';
const readWindow = new AsyncLocalStorage();
const wrappedPools = new WeakSet();
let lastAdmission;
let correlationFault = false;
let terminalAckFault = false;
let projectionFault = false;
let unblockProjection;
let targetRead;
const record = (kind, turnId, extra) => appendFileSync(faultsPath,
  JSON.stringify({ kind, turnId, at: Date.now(), ...extra }) + '\n', { mode: 0o600 });
const storageFailure = () => Object.assign(new Error('Independent synthetic database fault'), { code: 'HOSTED_DATABASE_UNAVAILABLE' });
const effect = Symbol.for(probeName);

globalThis[effect] = {
  arm(mode, turnId) {
    assert.ok(['initial', 'clarification', 'read', 'release'].includes(mode));
    if (mode === 'initial') {
      correlationFault = true;
      terminalAckFault = true;
    } else if (mode === 'clarification') {
      projectionFault = true;
    } else if (mode === 'read') {
      assert.match(turnId ?? '', /^quellight:[a-f0-9-]+$/);
      assert.equal(targetRead, undefined);
      targetRead = turnId;
    } else {
      assert.equal(typeof unblockProjection, 'function');
      unblockProjection();
    }
    return { armed: mode };
  },
  read(turnId, read) {
    const fail = turnId === targetRead;
    if (fail) targetRead = undefined;
    return readWindow.run({ fail, turnId, misses: 0 }, read);
  },
  stores(stores) {
    const coordination = stores.coordination;
    const pool = coordination.pool;
    if (!wrappedPools.has(pool)) {
      wrappedPools.add(pool);
      const query = pool.query.bind(pool);
      pool.query = async (sql, values, ...args) => {
        const context = readWindow.getStore();
        if (context?.fail && context.turnId === values?.[0] && typeof sql === 'string' &&
            /SELECT \* FROM quellight_product_v1\.conversation_turns WHERE turn_id=\$1 AND actor_id=\$2/.test(sql)) {
          // Fail only one authenticated request, including any same-request
          // retries. The next GET uses the original turn and cursor.
          record('authenticated-read-fault', context.turnId, { attempt: ++context.misses });
          throw storageFailure();
        }
        return query(sql, values, ...args);
      };
    }
    const fence = coordination.withFence.bind(coordination);
    coordination.withFence = (lease, work) => fence(lease, async client => {
      if (!projectionFault) return work(client);
      const original = client.query;
      client.query = async (sql, values, ...args) => {
        if (projectionFault && lastAdmission === values?.[0] && typeof sql === 'string' &&
            /UPDATE\s+quellight_product_v1\.conversation_turns\s+SET\s+execution_state\s*=\s*\$2/.test(sql)) {
          projectionFault = false;
          record('projection-held-before-write', lastAdmission);
          await new Promise(resolve => { unblockProjection = resolve; });
          unblockProjection = undefined;
          record('projection-write-fault', lastAdmission);
          throw storageFailure();
        }
        return original.call(client, sql, values, ...args);
      };
      try { return await work(client); }
      finally { client.query = original; }
    });
    return {
      ...stores,
      forLease(lease) {
        const ports = stores.forLease(lease);
        const turns = ports.turns;
        return {
          ...ports,
          turns: {
            ...turns,
            async createTurnIntent(intent) {
              const result = await turns.createTurnIntent(intent);
              lastAdmission = intent.turnId;
              return result;
            },
            async recordTurnCorrelation(turnId, correlation) {
              if (correlationFault && turnId === lastAdmission) {
                correlationFault = false;
                record('correlation-write-fault', turnId);
                throw storageFailure();
              }
              return turns.recordTurnCorrelation(turnId, correlation);
            },
            async completeTurn(command) {
              const result = await turns.completeTurn(command);
              if (terminalAckFault && command.turnId === lastAdmission && command.status === 'completed') {
                terminalAckFault = false;
                record('indexed-terminal-commit-ack-lost', command.turnId, { status: result.status });
                throw storageFailure();
              }
              return result;
            },
          },
        };
      },
    };
  },
  model(input, signal) {
    if (!input.startsWith('Q4-018 isolated')) return;
    const id = 'independent-fixture';
    const stop = input === 'Q4-018 isolated stop.';
    const fail = input === 'Q4-018 isolated failure.';
    const text = input === 'Q4-018 isolated initial.' ? ['Which label should the draft check use?'] :
      input === 'Q4-018 isolated clarification. Use green.' ? [
        'Use green as the verification label. ', ...Array.from({ length: 20 }, (_, i) =>
          'Checkpoint ' + (i + 1) + ' confirms the expected public observation. '), 'End of the synthetic reply.',
      ] : ['The verification reply started. '];
    return { stream: new ReadableStream({
      start(controller) {
        controller.enqueue({ type: 'stream-start', warnings: [] });
        controller.enqueue({ type: 'text-start', id });
        for (const delta of text) controller.enqueue({ type: 'text-delta', id, delta });
        if (stop) {
          signal?.addEventListener('abort', () => {
            try { controller.error(signal.reason); } catch { /* Consumer already closed the stream. */ }
          }, { once: true });
          return;
        }
        if (fail) {
          setTimeout(() => {
            try { controller.error(new Error('Q4-018_PRIVATE_SYNTHETIC_ERROR_CANARY')); }
            catch { /* Consumer already closed the stream. */ }
          }, 75);
          return;
        }
        controller.enqueue({ type: 'text-end', id });
        controller.enqueue({ type: 'finish', finishReason: 'stop', usage: { inputTokens: 12, outputTokens: 20, totalTokens: 32 } });
        controller.close();
      },
    }) };
  },
};

function replaceOnce(code, seam, replacement) {
  assert.equal(code.split(seam).length, 2, 'Missing or ambiguous fixture seam');
  return code.replace(seam, replacement);
}

globalThis[Symbol.for(pluginName)] = {
  name: 'quellight-q4-018-independent-foreground', enforce: 'pre',
  transform(code, id, options) {
    if (!options?.ssr) return;
    const path = id.replaceAll('\\', '/');
    const probe = `globalThis[Symbol.for('${probeName}')]`;
    if (path.endsWith('/src/lib/server/db/index.ts')) {
      return replaceOnce(code, '    return stores;', `    return ${probe}.stores(stores);`);
    }
    if (path.endsWith('/src/routes/api/turns/[id]/events/+server.ts')) {
      const inner = replaceOnce(code, 'export const GET: RequestHandler =', 'const getEvents: RequestHandler =');
      return inner + `\nexport const GET: RequestHandler = event => ${probe}.read(event.params.id, () => getEvents(event));\n`;
    }
  },
};

const fixture = new URL('../q4-014/start.mjs', import.meta.url).href;
const model = new URL('../q4-014/fixture-model.mjs', import.meta.url).href;
const hooks = registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (![fixture, model].includes(url)) return result;
    let code = Buffer.from(result.source).toString('utf8');
    if (url === model) {
      const stream = '    async doStream(options) {';
      code = replaceOnce(code, stream, stream + `\n      const independent = globalThis[Symbol.for('${probeName}')].model(roles(options.prompt, 'user').at(-1) ?? '', options.abortSignal);
      if (independent) return independent;`);
    } else {
      const stateCheck = "      if (req.method === 'GET' && path === '/__q4_014/state')";
      const fixtureOperation = `      if (req.method === 'POST' && path.startsWith('/__q4_014/independent-')) {
        const operation = path.slice('/__q4_014/independent-'.length);
        return reply(200, globalThis[Symbol.for('${probeName}')].arm(operation, new URL(req.url, origin).searchParams.get('turn')));
      }
`;
      code = replaceOnce(code, stateCheck, fixtureOperation + stateCheck);
      code = replaceOnce(code, 'plugins: [fixture]', `plugins: [fixture, globalThis[Symbol.for('${pluginName}')]]`);
      code = replaceOnce(code, "cacheDir: join(app, '.local', 'q4-014', 'vite')", "cacheDir: join(privateDir, 'vite')");
    }
    return { ...result, source: code };
  },
});

try { await import(fixture); }
finally { hooks.deregister(); }
