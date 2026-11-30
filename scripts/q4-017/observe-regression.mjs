import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fixtureDsn, withDatabase } from '../q4-014/database.mjs';
import { fixtureClient, until } from '../q4-014/http.mjs';

const [mode, sessionFile, output] = process.argv.slice(2);
assert.ok(['baseline', 'fixed'].includes(mode));
const fixture = await fixtureClient(sessionFile);
const { database, pgPort, trace } = fixture.config;
assert.match(database, /^q4_014_q17_obs[a-z0-9_]+$/);
assert.equal(fixture.config.mode, 'deterministic-fixture');
const dsn = fixtureDsn(database, pgPort);
const query = (sql, args = []) => withDatabase(dsn, async db => (await db.query(sql, args)).rows);
const journal = async id => (await query(`SELECT j.state, j.attempts, j.failure_code AS "failureCode",
    n.status AS "nativeStatus", n.checkpoint IS NOT NULL AS checkpoint,
    n.result IS NOT NULL AS result, n.events,
    (SELECT count(*)::int FROM quellight_product_v1.room_learning_jobs l
      WHERE l.job_id=j.id AND l.state='published') AS "roomPublications"
  FROM quellight_product_v1.memory_jobs j
  LEFT JOIN quellight_memory_v2.vict_memory_recovery n ON n.operation_id='memory-job:'||j.id::text
  WHERE j.id=$1`, [id]))[0];
const traceRows = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));

await query(`
  CREATE SEQUENCE q4_014_fixture.q4_017_native_renewals;
  GRANT USAGE ON SCHEMA q4_014_fixture TO ql_app_runtime;
  GRANT USAGE ON SEQUENCE q4_014_fixture.q4_017_native_renewals TO ql_app_runtime;
  CREATE FUNCTION q4_014_fixture.q4_017_native_renewal() RETURNS trigger
  LANGUAGE plpgsql SET search_path=pg_catalog AS $$
  BEGIN
    IF nextval('q4_014_fixture.q4_017_native_renewals'::regclass)=1 THEN
      RAISE LOG 'Q4-017 fixture delaying one native resource renewal';
      PERFORM pg_sleep(5.2);
    END IF;
    RETURN NEW;
  END;
  $$;
  CREATE TRIGGER q4_017_native_renewal
  BEFORE UPDATE OF expires_at ON quellight_ops_v1.coordination FOR EACH ROW
  WHEN (NEW.scope_id LIKE 'mastra-resource:quellight_memory_v2:%' AND OLD.owner_id IS NOT NULL
    AND NEW.owner_id=OLD.owner_id AND NEW.fence=OLD.fence AND NEW.expires_at>OLD.expires_at)
  EXECUTE FUNCTION q4_014_fixture.q4_017_native_renewal();`);

await fixture.signIn();
assert.equal((await fixture.operator('freeze')).automatic, false);
const room = await fixture.room('Renewal qualification', 'Test the synthetic renewal and its durable result.');
const conversation = await fixture.conversation(room.id, 'Synthetic renewal');
await fixture.say(conversation.id, [
  'Room evidence: We use this room for weekly production handoffs.',
  'Current aim: Keep five synthetic examples ready for review.',
  'Working agreement: Mira checks wording and I give final approval.',
].join('\n'));
const [job] = await query(`SELECT id, state FROM quellight_product_v1.memory_jobs
  WHERE conversation_id=$1 AND kind='observe'`, [conversation.id]);
assert.equal(job?.state, 'queued');

const delivery = await fixture.operator('dispatch');
const durable = await journal(job.id);
const events = durable.events?.map(({ name }) => name) ?? [];
const traceLog = await traceRows();
const observeCalls = traceLog.filter(row => row.kind === 'sdk-input' && row.role === 'native-observe');
const finishes = rows => rows.filter(row => row.kind === 'sdk-output' && observeCalls.some(call => call.id === row.id));
const observeFinishesAtSettlement = finishes(traceLog);
const transportFinishes = traceLog.filter(row => row.kind === 'fixture-observe-transport-finish');
const [renewals] = await query('SELECT last_value::int AS count,is_called AS hit FROM q4_014_fixture.q4_017_native_renewals');
const redispatch = await fixture.operator('dispatch');
// The detached baseline can return before its already-started transform
// receives the delayed finish. Validate durable state after that arrival too.
const finalTrace = await until(async () => {
  const rows = await traceRows();
  return finishes(rows).length > 0 ? rows : null;
}, { timeout: 18_000, label: 'deterministic Observe SDK finish' });
const observeFinishes = finishes(finalTrace);
const after = await journal(job.id);
const report = { mode, delivery, jobId: job.id, state: durable.state, attempts: durable.attempts,
  failureCode: durable.failureCode, nativeStatus: durable.nativeStatus, checkpoint: durable.checkpoint,
  result: durable.result, renewals: renewals.count, injected: renewals.hit, observeModelCalls: observeCalls.length,
  syntheticTransportFinishes: transportFinishes.length,
  observeModelFinishesAtSettlement: observeFinishesAtSettlement.length,
  observeModelFinishes: observeFinishes.length, observeFinishMs: observeFinishes[0]?.at - observeCalls[0]?.at || null,
  durableEvents: events, roomPublications: durable.roomPublications,
  redispatch, finalModelCalls: finalTrace.filter(row => row.kind === 'sdk-input').length,
  modelCalls: traceLog.filter(row => row.kind === 'sdk-input').length };
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');

assert.equal(delivery.handled, 1);
assert.equal(renewals.hit, true, 'One native resource renewal must reach the PostgreSQL fault');
assert.equal(durable.attempts, 1);
assert.equal(observeCalls.length, 1);
assert.equal(transportFinishes.length, 1);
assert.equal(observeFinishes.length, 1);
assert.ok(events.includes('observer-started'), JSON.stringify(durable.events));
assert.equal(redispatch.handled, 0);
assert.equal(report.finalModelCalls, report.modelCalls);
assert.deepEqual(after, durable);

if (mode === 'baseline') {
  assert.equal(renewals.count, 1);
  assert.equal(durable.state, 'retryable');
  assert.equal(durable.nativeStatus, 'running');
  assert.equal(durable.checkpoint, false);
  assert.equal(durable.result, false);
  assert.ok(!events.includes('prepared') && !events.includes('published'));
  assert.equal(durable.roomPublications, 0);
} else {
  assert.ok(renewals.count >= 2, 'The original fence must renew again');
  assert.equal(observeFinishesAtSettlement.length, 1);
  assert.equal(durable.state, 'completed');
  assert.equal(durable.nativeStatus, 'completed');
  assert.equal(durable.checkpoint, true);
  assert.equal(durable.result, true);
  for (const event of ['observer-completed', 'prepared', 'published']) assert.equal(events.filter(value => value === event).length, 1);
  assert.equal(durable.roomPublications, 1);
}
