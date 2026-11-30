import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { app, fixtureDsn, withDatabase } from '../q4-014/database.mjs';
import { fixtureClient, until } from '../q4-014/http.mjs';

const execute = promisify(execFile);
const launcher = fileURLToPath(new URL('eval-launch.mjs', import.meta.url));
const snapshotScript = fileURLToPath(new URL('../q4-014/snapshot.mjs', import.meta.url));
const flags = ['--preserve-symlinks', '--experimental-import-meta-resolve'];
const product = 'quellight_product_v1';
const readOnlySchemas = [product, 'quellight_memory_v1', 'quellight_memory_v2'];
const slug = /^[a-z0-9][a-z0-9_-]{0,28}$/;
const safeDatabase = /^q4_014_q16_eval_[a-z0-9_]+$/;

export const hash = value => createHash('sha256').update(value).digest('hex');
export const opaque = () => randomBytes(12).toString('hex');
export const bytes = value => Buffer.byteLength(JSON.stringify(value));
export const load = async path => JSON.parse(await readFile(path, 'utf8'));
export const save = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
export const newDatabase = () => 'q4_014_q16_eval_' + opaque();

export function trainingInput(value) {
  assert.ok(Array.isArray(value?.rooms) && value.rooms.length, 'Supply a separate training room file');
  const seen = new Set();
  for (const room of value.rooms) {
    assert.ok(typeof room.id === 'string' && slug.test(room.id) && !seen.has(room.id));
    seen.add(room.id);
    assert.ok(room.name?.trim() && room.purpose?.trim());
    assert.ok(room.conversations?.length);
    for (const conversation of room.conversations) {
      assert.ok(conversation.title?.trim() && Array.isArray(conversation.messages) && conversation.messages.length);
      assert.ok(conversation.messages.every(message => typeof message === 'string' && message.trim()));
    }
  }
  return value;
}

export function taskInput(value, roomIds) {
  assert.ok(Array.isArray(value?.cases) && value.cases.length, 'Supply the separate sealed task file');
  const seen = new Set();
  for (const item of value.cases) {
    assert.ok(typeof item.id === 'string' && slug.test(item.id) && !seen.has(item.id) && roomIds.includes(item.roomId));
    seen.add(item.id);
    assert.ok(typeof item.input === 'string' && item.input.trim() === item.input && item.input);
    if (item.clarification === undefined) continue;
    assert.ok(typeof item.clarification.answer === 'string' && item.clarification.answer.trim() === item.clarification.answer && item.clarification.answer);
    assert.ok(Array.isArray(item.clarification.triggers) && item.clarification.triggers.length);
    assert.ok(item.clarification.triggers.every(trigger => typeof trigger === 'string' && trigger.length >= 3 && trigger.trim() === trigger));
  }
  return value;
}

export async function currentCommit(expected, strict) {
  const current = (await execute('git', ['rev-parse', 'HEAD'], { cwd: app })).stdout.trim();
  if (expected) assert.equal(current, expected, 'Current source must match the agreed candidate commit');
  if (strict) {
    assert.match(expected ?? '', /^[0-9a-f]{40}$/);
    const paths = ['src', 'migrations', 'package.json', 'package-lock.json', 'baseline.json', 'config', 'vite.config.ts', 'svelte.config.js'];
    await execute('git', ['diff', '--quiet', 'HEAD', '--', ...paths], { cwd: app });
    const untracked = await execute('git', ['ls-files', '--others', '--exclude-standard', '--', ...paths], { cwd: app });
    assert.equal(untracked.stdout, '', 'Effective application sources must be committed before live evaluation');
  }
  return current;
}

export async function snapshot(operation, database, options, archive) {
  assert.match(database, safeDatabase);
  await execute(process.execPath, [...flags, snapshotScript, operation, database, options['pg-bin'], archive, options['pg-port']], { cwd: app });
}

export async function hostFixture(directory, database, guidance, options) {
  assert.match(database, safeDatabase);
  await mkdir(directory, { recursive: false });
  const sessionFile = join(directory, 'session.json');
  const serverLog = await open(join(directory, 'server.log'), 'wx', 0o600);
  const args = [...flags, launcher, directory, database, '--database', database,
    '--pg-port', options['pg-port'], '--port', options.port, '--auth-port', options['auth-port'],
    '--guidance', guidance, '--private-dir', directory];
  if (options['provider-key-file']) args.push('--provider-key-file', options['provider-key-file']);
  const server = spawn(process.execPath, args, { cwd: app, windowsHide: true, stdio: ['ignore', serverLog.fd, serverLog.fd] });
  const closed = new Promise(resolve => server.once('close', resolve));
  let startError;
  server.once('error', error => { startError = error; });
  const close = async () => {
    if (server.exitCode === null && server.signalCode === null) server.kill();
    await closed;
    await serverLog.close();
  };
  try {
    const client = await until(async () => {
      if (startError || server.exitCode !== null || server.signalCode !== null) throw new Error('The isolated fixture exited before opening its session');
      try { return await fixtureClient(sessionFile, { retryEventAuth: true }); }
      catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    }, { timeout: 90_000, interval: 300, label: 'synthetic fixture session' });
    assert.equal(client.config.database, database);
    assert.equal(client.config.guidance, guidance);
    assert.equal(client.config.mode, options['provider-key-file'] ? 'authorized-zai' : 'deterministic-fixture');
    await client.signIn();
    assert.equal((await client.operator('freeze')).automatic, false);
    assert.equal((await client.operator('state')).automatic, false);
    return { client, close, database, directory };
  } catch (error) { await close(); throw error; }
}

export async function query(host, sql, values) {
  return await withDatabase(fixtureDsn(host.database, host.client.config.pgPort), async db => (await db.query(sql, values)).rows);
}

// Hash ordinary product and all installed native memory rows from the same
// read-only snapshot. Runtime leases, fresh session expiry and host ports are
// volatile test infrastructure and the actual model request is verified separately.
export async function checkpointState(host) {
  const dsn = fixtureDsn(host.database, host.client.config.pgPort);
  return await withDatabase(dsn, async db => {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      const { rows: tables } = await db.query(`SELECT n.nspname AS schema,c.relname AS name FROM pg_class c
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1) AND c.relkind IN ('r','p') ORDER BY 1,2`, [readOnlySchemas]);
      const receipts = [];
      for (const { schema, name } of tables) {
        assert.ok(/^[a-zA-Z0-9_]+$/.test(schema) && /^[a-zA-Z0-9_]+$/.test(name));
        const { rows } = await db.query(`SELECT to_jsonb(t)::text AS row FROM "${schema}"."${name}" t ORDER BY 1`);
        receipts.push({ table: schema + '.' + name, count: rows.length, sha256: hash(JSON.stringify(rows.map(item => item.row))) });
      }
      return { sha256: hash(JSON.stringify(receipts)), tables: receipts };
    } finally { await db.query('ROLLBACK'); }
  });
}

export async function readNdjson(path) {
  try { return (await readFile(path, 'utf8')).split('\n').filter(line => line.trim()).map(line => JSON.parse(line)); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

export async function settleMemory(host, conversationId, previousJobCount) {
  const rows = () => query(host, `SELECT id,state,attempts,failure_code,wake_after<=now() AS due
    FROM ${product}.memory_jobs WHERE conversation_id=$1 ORDER BY created_at,id`, [conversationId]);
  return await until(async () => {
    const latest = await rows();
    if (latest.length <= previousJobCount) return false;
    if (latest.some(job => job.state === 'blocked')) throw new Error('An ordinary training memory job was blocked');
    if (latest.every(job => ['completed', 'superseded'].includes(job.state))) return latest;
    if (latest.some(job => job.due && ['queued', 'retryable'].includes(job.state))) await host.client.operator('dispatch');
    return false;
  }, { timeout: 320_000, interval: 500, label: 'ordinary training memory publication' });
}
