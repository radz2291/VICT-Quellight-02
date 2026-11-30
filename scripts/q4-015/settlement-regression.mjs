import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { fixtureDsn, withDatabase } from '../q4-014/database.mjs';
import { fixtureClient, until } from '../q4-014/http.mjs';

const [sessionFile, outputFile, expected = 'fixed'] = process.argv.slice(2);
assert.ok(sessionFile && outputFile && ['baseline', 'fixed'].includes(expected));
const c = await fixtureClient(sessionFile);
assert.equal(c.config.mode, 'deterministic-fixture');
assert.match(c.config.database, /^q4_014_q15_settle[a-z0-9_]*$/);
const dsn = fixtureDsn(c.config.database, c.config.pgPort);
const query = (sql, values = []) => withDatabase(dsn, async db => (await db.query(sql, values)).rows);
const fixture = 'q4_014_fixture';
const ops = 'quellight_ops_v1';
const product = 'quellight_product_v1';
const trigger = 'q4_015_timeout_once';
const ordinal = `${fixture}.q4_015_timeout_ordinal`;
const handler = `${fixture}.q4_015_timeout_once`;
const trace = async () => {
  try { return (await readFile(c.config.trace, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
};

await c.signIn();
await c.operator('freeze');
await query(`GRANT USAGE ON SCHEMA ${fixture} TO ql_app_runtime`);
await query(`CREATE SEQUENCE IF NOT EXISTS ${ordinal}; GRANT USAGE ON SEQUENCE ${ordinal} TO ql_app_runtime`);
await query(`CREATE OR REPLACE FUNCTION ${handler}() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF pg_catalog.nextval('${ordinal}'::regclass) = 1 THEN
      PERFORM pg_catalog.set_config('transaction_timeout', '4000ms', true);
      PERFORM pg_catalog.pg_sleep(5.2);
    END IF;
    RETURN NEW;
  END
$$`);

const report = { expected, injectedTransactionTimeoutMs: 4000, injectedQuerySleepMs: 5200, cases: [] };
for (const { boundary, table, condition } of [
  { boundary: 'ledger-append', table: `${ops}.stream_clock`, condition: 'NEW.seq = 2' },
  { boundary: 'product-projection', table: `${product}.conversation_turns`, condition: 'NEW.published_sequence = 2' },
]) {
  const room = await c.room('Synthetic transaction regression', 'Confirm a conversation survives a local database interruption.');
  const thread = await c.conversation(room.id, 'Fenced publication');
  const offset = (await trace()).length;
  await query(`ALTER SEQUENCE ${ordinal} RESTART WITH 1`);
  await query(`DROP TRIGGER IF EXISTS ${trigger} ON ${table};
    CREATE TRIGGER ${trigger} BEFORE UPDATE ON ${table} FOR EACH ROW WHEN (${condition})
      EXECUTE FUNCTION ${handler}()`);
  const started = performance.now();
  try {
    const clientKey = randomUUID();
    const input = 'Please confirm that I make the final choice on this fictional draft.';
    const send = () => c.request('/api/conversations/' + thread.id + '/turns', { method: 'POST',
      body: { input, idempotencyKey: clientKey }, accept: [202] });
    const admitted = await send();
    const turnId = admitted.body.turnId;
    const streamed = [];
    let cursor = 0;
    const settled = await until(async () => {
      const { status, body } = await c.request('/api/turns/' + turnId + '/events?after=' + cursor, { accept: [200, 503] });
      if (status === 503) return false;
      cursor = body.nextCursor ?? cursor;
      streamed.push(...(body.events ?? []));
      return body.turn?.projectionSettled && body;
    }, { timeout: 45_000, label: boundary + ' turn settlement' });
    const elapsedMs = Math.round(performance.now() - started);
    const [fault] = await query(`SELECT is_called, last_value::int AS attempts FROM ${ordinal}`);
    const [row] = await query(`SELECT conversation_turns.published_sequence::int AS projection, stream_clock.seq::int AS ledger,
        (SELECT count(*)::int FROM ${product}.turn_fragments WHERE turn_id=$1) AS fragments,
        (SELECT count(*)::int FROM ${ops}.cancel_intents c JOIN ${ops}.turn_head t ON c.turn=t.id WHERE t.key_bytes=$3) AS cancels,
        (SELECT count(*)::int FROM ${product}.conversation_turns WHERE request_key=$4) AS turns
      FROM ${product}.conversation_turns JOIN ${ops}.stream_clock ON stream_clock.stream_key=$2
      WHERE turn_id=$1`, [turnId, Buffer.from('stream:' + turnId, 'utf16le').swap16(),
      Buffer.from(turnId, 'utf16le').swap16(), clientKey]);
    const sdkCalls = (await trace()).slice(offset).filter(entry => entry.kind === 'sdk-input' && entry.role === 'conversation').length;
    assert.ok(fault.is_called && elapsedMs >= 3800, 'PostgreSQL fault must run during the turn');
    assert.equal(sdkCalls, 1, 'Exactly one foreground model request');
    assert.equal(row.turns, 1);
    if (expected === 'baseline') {
      assert.equal(settled.turn.status, 'failed');
      assert.equal(settled.turn.errorCode, 'VICT_TURN_STREAM_PERSISTENCE_FAILED');
    } else {
      assert.equal(settled.turn.status, 'completed');
      assert.equal(settled.turn.errorCode, undefined);
      assert.equal(row.cancels, 0);
      assert.equal(row.fragments, 1);
      assert.equal(row.projection, row.ledger);
      assert.deepEqual(streamed.map(event => event.sequence), Array.from({ length: row.ledger }, (_, index) => index + 1));
      assert.equal(streamed.filter(event => event.kind === 'response.started').length, 1);
      assert.equal(streamed.filter(event => event.kind === 'response.completed').length, 1);
      assert.equal(streamed.filter(event => event.kind === 'text.delta').map(event => event.delta).join(''), settled.assistantMessage.text);
      assert.equal((await send()).body.turnId, turnId);
      assert.equal(fault.attempts, 2, 'Retry must reach the same publication exactly once');
    }
    report.cases.push({ boundary, followupApplicationStatus: settled.turn.status, errorCode: settled.turn.errorCode ?? null,
      elapsedMs, injectedPublicationAttempts: fault.attempts, sdkCalls, ...row,
      observedEvents: streamed.map(({ sequence, kind }) => ({ sequence, kind })) });
    await writeFile(outputFile, JSON.stringify(report, null, 2) + '\n');
    console.log(boundary + ' ' + settled.turn.status + ' in ' + elapsedMs + ' ms');
  } finally {
    await query(`DROP TRIGGER IF EXISTS ${trigger} ON ${table}`);
  }
}
