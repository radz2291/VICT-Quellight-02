import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createIndexedPostgresStores } from '@victframework/store-postgres';
import { databaseRole, fixtureDsn, settings, withDatabase } from '../q4-014/database.mjs';
import { fixtureClient, until } from '../q4-014/http.mjs';

const [mode, sessionFile, postgresLog, output] = process.argv.slice(2);
assert.ok(['baseline', 'fixed'].includes(mode) && sessionFile && postgresLog && output,
  'Usage: foreground-fault-probe.mjs baseline|fixed SESSION_JSON POSTGRES_LOG NEW_REPORT_JSON');
const fixture = await fixtureClient(sessionFile);
const { database, pgPort, trace } = fixture.config;
assert.match(database, /^q4_014_q18_terminal_[a-z0-9_]+$/u);
assert.equal(fixture.config.mode, 'deterministic-fixture');
const dsn = fixtureDsn(database, pgPort);
const query = (sql, args = []) => withDatabase(dsn, async db => (await db.query(sql, args)).rows);
const hash = text => createHash('sha256').update(text).digest('hex');
const receipt = text => ({ bytes: Buffer.byteLength(text), sha256: hash(text) });
const traceRows = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
const milestone = 'Q4-018 fixture delaying completed turn write in ';

await fixture.signIn();
assert.equal((await fixture.operator('freeze')).automatic, false);
const room = await fixture.room('Terminal settlement qualification', 'Synthetic public reply verification.');
const conversation = await fixture.conversation(room.id, 'One bounded PostgreSQL transaction fault');
assert.match(conversation.id, /^[a-f0-9-]{36}$/u);
const request = { input: 'Q4-018 synthetic terminal settlement check. Reply here in chat.', idempotencyKey: randomUUID() };
assert.equal((await query('SELECT count(*)::int AS count FROM quellight_product_v1.conversation_turns'))[0].count, 0);
assert.equal((await readFile(postgresLog, 'utf8')).includes(milestone + database), false,
  'Run the probe with a fresh disposable database name');

// This trigger only instruments the installed VICT write in the disposable
// fixture. The actual fenced transaction and PostgreSQL perform the failure.
// nextval survives rollback so a repeat can commit the same terminal command.
await query(`
  CREATE SEQUENCE q4_014_fixture.q4_018_terminal_write_attempts;
  GRANT USAGE ON SCHEMA q4_014_fixture TO ql_app_runtime;
  GRANT USAGE ON SEQUENCE q4_014_fixture.q4_018_terminal_write_attempts TO ql_app_runtime;
  CREATE FUNCTION q4_014_fixture.q4_018_terminal_timeout() RETURNS trigger
    LANGUAGE plpgsql SET search_path=pg_catalog AS $$
  DECLARE
    fields jsonb;
    target_id text;
  BEGIN
    fields := ((convert_from(NEW.payload,'UTF8')::jsonb->>'payload')::jsonb #> '{1,0,1,1,0,1}');
    SELECT field.value->1->>1 INTO target_id FROM jsonb_array_elements(fields) AS field(value)
      WHERE field.value->>0 = 'turnId';
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(fields) AS field(value)
      WHERE field.value->>0 = 'status' AND field.value->1->>1 = 'completed')
      OR NOT EXISTS (SELECT 1 FROM quellight_product_v1.conversation_turns t
        WHERE t.turn_id=target_id AND t.conversation_id=TG_ARGV[0]::uuid AND t.request_key=TG_ARGV[1]::uuid)
    THEN
      RETURN NEW;
    END IF;
    IF nextval('q4_014_fixture.q4_018_terminal_write_attempts'::regclass) = 1 THEN
      RAISE LOG 'Q4-018 fixture delaying completed turn write in %', current_database();
      PERFORM pg_sleep(5.25);
    END IF;
    RETURN NEW;
  END;
  $$;
  CREATE TRIGGER q4_018_terminal_timeout
    BEFORE UPDATE OF is_open ON quellight_ops_v1.turn_head
    FOR EACH ROW WHEN (OLD.is_open AND NOT NEW.is_open)
    EXECUTE FUNCTION q4_014_fixture.q4_018_terminal_timeout('${conversation.id}','${request.idempotencyKey}');`);

const path = '/api/conversations/' + conversation.id + '/turns';
const first = await fixture.request(path, { method: 'POST', body: request, accept: [202] });
const turnId = first.body.turnId;
assert.match(turnId, /^quellight:[a-f0-9-]+$/u);
let cursor = 0;
let observed;
const observationStatuses = new Set();
const events = after => '/api/turns/' + turnId + '/events?after=' + after;
const deadline = Date.now() + 25_000;
while (Date.now() < deadline) {
  const result = await fixture.request(events(cursor), { accept: [200, 503] });
  observationStatuses.add(result.status);
  if (result.status === 200) {
    observed = result.body;
    cursor = observed.nextCursor;
    if (observed.turn.projectionSettled) break;
  }
  await delay(250);
}

const reopened = await fixtureClient(sessionFile);
await reopened.signIn();
const reattached = await reopened.request(events(cursor), { accept: [200, 503] });
const replay = await reopened.request(path, { method: 'POST', body: request, accept: [202] });
const reattachedAgain = await reopened.request(events(cursor), { accept: [200, 503] });
const final = reattachedAgain.body;
const rows = await traceRows();
const calls = rows.filter(row => row.kind === 'sdk-input' && row.role === 'conversation');
const sdk = rows.find(row => row.kind === 'sdk-output' && row.id === calls[0]?.id);
assert.equal(typeof sdk?.text, 'string');

const [app] = await query(`SELECT execution_state,error_code,published_sequence,output_text,
    (SELECT string_agg(delta,'' ORDER BY sequence) FROM quellight_product_v1.turn_fragments WHERE turn_id=$1) AS fragments,
    (SELECT count(*)::int FROM quellight_product_v1.conversation_turns WHERE conversation_id=$2) AS count
  FROM quellight_product_v1.conversation_turns WHERE turn_id=$1 AND conversation_id=$2`, [turnId, conversation.id]);
const [injection] = await query('SELECT is_called AS armed,last_value::int AS attempts FROM q4_014_fixture.q4_018_terminal_write_attempts');
const [native] = await query(`SELECT count(*)::int AS count FROM quellight_memory_v2.mastra_messages m
  JOIN quellight_product_v1.conversation_turns t ON t.turn_id=$1 AND m.thread_id='vict-conv-'||t.conversation_id::text
    AND m."resourceId"='vict-actor-'||t.actor_id::text
  WHERE m.role='assistant'`, [turnId]);

const stores = await createIndexedPostgresStores({ ...settings, connectionString: fixtureDsn(database, pgPort, databaseRole) });
let indexed;
let durable;
try {
  indexed = await stores.turns.getTurn(turnId);
  durable = await stores.streamLedger.listEventsFrom('stream:' + turnId, 0, 32);
} finally { await stores.close(); }

const pgLine = line => {
  const match = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3}) ([+-]\d\d) \[(\d+)\]/u.exec(line);
  return match && { at: new Date(match[1] + 'T' + match[2] + match[3] + ':00').toISOString(), backendPid: Number(match[4]) };
};
const pgFault = await until(async () => {
  const log = (await readFile(postgresLog, 'utf8')).split(/\r?\n/u);
  const marked = log.findIndex(line => line.includes(milestone + database));
  if (marked < 0) return;
  const injected = pgLine(log[marked]);
  const fatal = log.slice(marked + 1).filter(line => line.includes('FATAL:  terminating connection due to transaction timeout'))
    .map(pgLine).find(line => line?.backendPid === injected.backendPid);
  if (!fatal) return;
  return { phase: 'indexed-completed-terminal-write', postgresCondition: 'transaction_timeout',
    documentedSqlState: '25P04', injected, fatal, indexedTransactionTimeoutMs: 5000, injectedWaitMs: 5250 };
}, { timeout: 8_000, label: 'same PostgreSQL backend marker and transaction timeout' });

const report = {
  schema: 'quellight.q4-018.actual-postgres-terminal-fault@1', mode, turnId,
  provider: { mode: fixture.config.mode, foregroundCalls: calls.length, externalRequests: rows.filter(row => row.kind === 'wire-input').length,
    sdkFinishedAt: new Date(sdk.at).toISOString(), publicText: receipt(sdk.text) },
  fault: { ...pgFault, completedPortAttempts: injection.attempts },
  indexed: { status: indexed.status, errorCode: indexed.errorCode ?? null,
    durableMilestones: durable.map(event => ({ sequence: event.seq, kind: event.kind, at: new Date(event.createdAt).toISOString() })) },
  app: { executionState: app.execution_state, errorCode: app.error_code, publishedSequence: Number(app.published_sequence),
    fragmentsMatchSdk: app.fragments === sdk.text, outputMatchesSdk: app.output_text === sdk.text,
    nativeAssistantWitnesses: native.count, conversationTurnCount: app.count },
  authenticated: { observedStatuses: [...observationStatuses], reopenedStatus: reattached.status,
    reopenedAfter: cursor, reopenedStatusMatches: reattached.body.turn?.status === final.turn?.status,
    status: final.turn?.status ?? null, projectionSettled: final.turn?.projectionSettled ?? false,
    finalTextMatchesSdk: final.assistantMessage?.text === sdk.text, replayTurnId: replay.body.turnId },
};
await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
assert.equal(injection.armed, true);
assert.equal(report.provider.foregroundCalls, 1);
assert.equal(report.provider.externalRequests, 0);
assert.equal(rows.filter(row => row.kind === 'sdk-output' && row.id === calls[0].id).length, 1);
assert.ok(sdk.at <= Date.parse(pgFault.injected.at));
assert.ok(durable.some(event => event.kind === 'response.completed' && event.createdAt <= Date.parse(pgFault.injected.at)));
assert.equal(report.app.fragmentsMatchSdk, true);
assert.equal(report.app.nativeAssistantWitnesses, 1);
assert.equal(report.app.conversationTurnCount, 1);
assert.equal(replay.body.turnId, turnId);
assert.equal(reattached.status, 200);
assert.equal(reattachedAgain.status, 200);
assert.equal(report.authenticated.reopenedStatusMatches, true);

if (mode === 'baseline') {
  assert.equal(injection.attempts, 1);
  assert.equal(indexed.status, 'failed');
  assert.equal(app.execution_state, 'interrupted');
  assert.equal(final.turn.status, 'failed');
  assert.equal(final.turn.projectionSettled, true);
} else {
  assert.equal(injection.attempts, 2);
  assert.equal(indexed.status, 'completed');
  assert.equal(app.execution_state, 'settled');
  assert.equal(report.app.outputMatchesSdk, true);
  assert.equal(final.turn.status, 'completed');
  assert.equal(final.turn.projectionSettled, true);
  assert.equal(report.authenticated.finalTextMatchesSdk, true);
}
