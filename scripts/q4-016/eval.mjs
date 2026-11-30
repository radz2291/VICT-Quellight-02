import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { captureRows, clarify, foregroundReceipts, measureTurn, pathsThatDiffer, questions, requestReceipts } from './eval-capture.mjs';
import { checkpointState, currentCommit, hash, hostFixture, load, newDatabase, opaque, query, save,
  settleMemory, snapshot, taskInput, trainingInput } from './eval-support.mjs';

const { positionals, values: options } = parseArgs({ allowPositionals: true, options: {
  training: { type: 'string' }, seed: { type: 'string' }, tasks: { type: 'string' }, 'tasks-sha256': { type: 'string' },
  'seed-commit': { type: 'string' }, 'seed-receipt-sha256': { type: 'string' },
  output: { type: 'string' }, commit: { type: 'string' }, repeats: { type: 'string', default: '2' },
  lanes: { type: 'string', default: '1' },
  'pg-bin': { type: 'string' }, 'pg-port': { type: 'string', default: '55443' }, port: { type: 'string', default: '4348' },
  'auth-port': { type: 'string', default: '4349' }, 'provider-key-file': { type: 'string' },
} });
const [operation] = positionals;
assert.ok(positionals.length === 1 && ['seed', 'run'].includes(operation) && options.output && options['pg-bin'],
  'Use eval.mjs seed|run --output PRIVATE_DIR --pg-bin POSTGRES_BIN; supply --training or --seed and --tasks');
const seedCommit = options['seed-commit'];
const seedReceipt = options['seed-receipt-sha256'];
if (seedCommit !== undefined || seedReceipt !== undefined) {
  assert.equal(operation, 'run', 'Seed provenance options only apply to a run');
  assert.match(seedCommit ?? '', /^[0-9a-f]{40}$/);
  assert.match(seedReceipt ?? '', /^[0-9a-f]{64}$/);
}
const live = Boolean(options['provider-key-file']);
const mode = live ? 'authorized-zai' : 'deterministic-fixture';
const commit = await currentCommit(options.commit, live);
const output = resolve(options.output);
await mkdir(output, { recursive: false });
const product = 'quellight_product_v1';

async function viewBlock(host, room, conversation) {
  const view = await host.client.inspect(conversation.id);
  assert.ok(view.revision > 0 && view.fields.length === 3 && view.fields.every(field => field.origin === 'learned' && field.sources?.length),
    'The seed must publish all three dimensions from ordinary eligible originals');
  const [published] = await query(host, `SELECT v.block,v.kind,I.confirmed FROM ${product}.room_learning_revisions v
    JOIN LATERAL (SELECT COUNT(*)::int AS confirmed FROM ${product}.room_learning_jobs j
    WHERE j.job_id=v.job_id AND j.state='published' AND j.execution_ref->>'status'='completed') I ON true
    WHERE v.room_id=$1 AND v.revision=$2`, [room.id, view.revision]);
  assert.ok(published?.block && published.kind === 'learned' && published.confirmed === 1);
  return { revision: view.revision, block: published.block, sources: view.fields.flatMap(field => field.sources.map(source => ({
    dimension: field.dimension, originalId: source.id, conversationId: source.conversationId, sourceSha256: hash(source.quote),
  }))) };
}

async function seed() {
  assert.ok(options.training && !options.seed && !options.tasks, 'Seed reads only the separate training history');
  const training = trainingInput(await load(options.training));
  const trainingSha256 = hash(await readFile(options.training));
  const database = newDatabase(), directory = join(output, 'fixture');
  const archive = join(output, 'checkpoint.pgdump');
  const summary = { mode, commit, trainingSha256, rooms: {}, training: [] };
  const host = await hostFixture(directory, database, 'on', options);
  try {
    for (const fixture of training.rooms) {
      const room = await host.client.room(fixture.name, fixture.purpose);
      for (const story of fixture.conversations) {
        const source = await host.client.conversation(room.id, story.title);
        let previousJobs = [];
        for (const input of story.messages) {
          const before = await captureRows(host.directory);
          const started = Date.now();
          const turn = await host.client.say(source.id, input);
          const foregroundMs = Date.now() - started;
          const currentJobs = await settleMemory(host, source.id, previousJobs.length);
          const after = await captureRows(host.directory);
          summary.training.push({ roomId: fixture.id, sourceConversationId: source.id, turnId: turn.turnId,
            userInputSha256: hash(input), foregroundMs, completedMs: Date.now() - started,
            settledJobs: currentJobs.filter(job => !previousJobs.some(previous => previous.id === job.id)),
            calls: requestReceipts(after.model.slice(before.model.length)) });
          await save(join(output, 'training-progress.json'), summary);
          previousJobs = currentJobs;
        }
      }
      const fresh = await host.client.conversation(room.id, 'Qualification work');
      const learned = await viewBlock(host, room, fresh);
      summary.rooms[fixture.id] = { roomId: room.id, freshConversationId: fresh.id, ...learned };
    }
    const [unsettled] = await query(host, `SELECT COUNT(*)::int AS total FROM ${product}.memory_jobs WHERE state NOT IN ('completed','superseded')`);
    assert.equal(unsettled.total, 0);
    summary.checkpoint = await checkpointState(host);
  } finally { await host.close(); }
  await snapshot('save', database, options, archive);
  summary.archiveSha256 = hash(await readFile(archive));
  await save(join(output, 'seed.json'), summary);
  await snapshot('drop', database, options, archive);
  console.log(JSON.stringify({ operation, mode, rooms: Object.keys(summary.rooms).length, checkpointSha256: summary.archiveSha256,
    trainingTurns: summary.training.length }));
}

async function executeArm(pair, arm, test, trained, archive, laneOptions) {
  const database = newDatabase();
  const directory = join(output, `${pair.id}-${arm}`);
  const run = { arm, directory, status: 'incomplete', turns: [], normalized: [] };
  let host;
  try {
    await snapshot('restore', database, laneOptions, archive);
    host = await hostFixture(directory, database, arm, laneOptions);
    const room = trained.rooms[test.roomId];
    run.checkpoint = await checkpointState(host);
    assert.deepEqual(run.checkpoint, trained.checkpoint, 'Both restored arms must begin with the exact ordinary product and native state');
    assert.equal((await host.client.detail(room.freshConversationId)).messages.length, 0);
    const [deskBefore] = await query(host, `SELECT count(*)::int AS count FROM ${product}.desk_revisions WHERE room_id=$1`, [room.roomId]);
    const addTurn = async (input, key) => {
      const measured = await measureTurn(host, room, input, key, arm);
      run.turns.push({ ...measured.metric, questions: questions(measured.metric.reply).length });
      run.normalized.push(measured.normalized);
      return measured.metric;
    };
    const initial = await addTurn(test.input, pair.keys[0]);
    if (initial.status === 'completed' && initial.reply) {
      const followup = clarify(initial.reply, test.clarification);
      if (followup) {
        run.clarification = { matchedQuestion: followup.trigger, answer: followup.answer };
        await addTurn(followup.answer, pair.keys[1]);
      }
    }
    const [deskAfter] = await query(host, `SELECT count(*)::int AS count FROM ${product}.desk_revisions WHERE room_id=$1`, [room.roomId]);
    run.observedDeskRevisionsAdded = deskAfter.count - deskBefore.count;
    run.status = run.turns.length && run.turns.every(turn => turn.status === 'completed' && turn.reply && turn.checks.transport)
      ? 'completed' : 'incomplete';
  } catch (error) {
    run.failure = { name: error.name, code: error.code ?? null, message: error.message };
  } finally {
    run.eventAuthenticationRetries = host?.client.eventAuthRetries() ?? 0;
    run.lastTurnObservation = host?.lastTurnObservation ?? null;
    await host?.close();
    try {
      const capture = await captureRows(directory);
      run.observedForeground = foregroundReceipts(capture, arm === 'on' ? trained.rooms[test.roomId].block : null);
    } catch (error) {
      run.status = 'incomplete';
      run.receiptCaptureFailure = { name: error.name, code: error.code ?? null, message: error.message };
    }
    // Successful reads and replies are kept in the fixture evidence. A failed
    // synthetic database remains available for diagnosis.
    if (run.status === 'completed') {
      try { await snapshot('drop', database, laneOptions, archive); }
      catch { run.retainedSyntheticDatabase = database; }
    } else run.retainedSyntheticDatabase = database;
  }
  return run;
}

function compare(off, on) {
  const firstOff = off.turns[0], firstOn = on.turns[0];
  if (!firstOff || !firstOn) return null;
  const firstDiff = {
    sdk: pathsThatDiffer(off.normalized[0].sdk, on.normalized[0].sdk),
    wire: pathsThatDiffer(off.normalized[0].wire, on.normalized[0].wire),
  };
  const matched = Math.min(off.turns.length, on.turns.length);
  const matchedTurnCalls = [];
  for (let i = 0; i < matched; i++) {
    const a = off.turns[i], b = on.turns[i];
    const provider = turn => turn.receipts.flatMap(call => call.requests).length;
    matchedTurnCalls.push({ inputMatch: a.inputSha256 === b.inputSha256, controlSdk: a.receipts.length, candidateSdk: b.receipts.length,
      controlWire: provider(a), candidateWire: provider(b) });
  }
  const noAddedForegroundCalls = Boolean(off.observedForeground && on.observedForeground &&
    on.observedForeground.sdkCalls <= off.observedForeground.sdkCalls &&
    on.observedForeground.providerRequests <= off.observedForeground.providerRequests);
  const checks = {
    firstInputs: Boolean(firstOff.sdk && firstOn.sdk) && firstDiff.sdk.length === 0 && firstDiff.wire.length === 0,
    initialDeskAndNative: firstOff.deskDigest === firstOn.deskDigest && firstOff.memoryDigest === firstOn.memoryDigest,
    promptCeiling: [off, on].every(run => run.observedForeground?.maxAddedPromptBytes <= 512 &&
      run.turns.every(turn => turn.checks.promptBytes)),
    lookupCeiling: [off, on].every(run => run.observedForeground?.maxLookupBytes <= 512 &&
      run.turns.every(turn => turn.checks.lookupBytes)),
    noAddedMatchedForegroundCalls: matchedTurnCalls.every(turn => turn.inputMatch && turn.candidateSdk <= turn.controlSdk && turn.candidateWire <= turn.controlWire),
    noAddedForegroundCalls,
  };
  return { firstDiff, matchedTurnCalls, additionalClarificationSends: on.turns.length - off.turns.length,
    promptDeltaBytes: firstOff.sdk && firstOn.sdk ? firstOn.sdk.promptBytes - firstOff.sdk.promptBytes : null,
    wireDeltaBytes: firstOff.wire && firstOn.wire ? firstOn.wire.bytes - firstOff.wire.bytes : null,
    checks, comparable: off.status === 'completed' && on.status === 'completed' && Object.values(checks).every(Boolean) };
}

function blind(results, tasksSha256) {
  const seed = randomBytes(32);
  const ranked = results.map(pair => ({ pair, order: createHmac('sha256', seed).update(pair.id).digest('hex') }))
    .sort((a, b) => a.order.localeCompare(b.order));
  const packet = { schema: 'quellight.q4-016.blind-work@1', tasksSha256, pairs: [] };
  const mapping = [];
  for (const [index, { pair }] of ranked.entries()) {
    const id = opaque();
    const labels = index % 2 === 0 ? ['off', 'on'] : ['on', 'off'];
    const artifacts = labels.map(arm => {
      const artifactId = opaque();
      const run = pair[arm];
      mapping.push({ artifactId, pairId: id, caseId: pair.caseId, repeat: pair.repeat, arm, measuredPairId: pair.id });
      return { artifactId, completed: run.status === 'completed', initialReply: run.turns[0]?.reply ?? null,
        ...(run.clarification ? { clarification: run.clarification.answer, followupReply: run.turns[1]?.reply ?? null } : {}) };
    });
    packet.pairs.push({ pairId: id, caseId: pair.caseId, artifacts });
  }
  return { packet, mapping, seed: seed.toString('hex') };
}

async function run() {
  assert.ok(options.tasks && options.seed && !options.training, 'Run consumes a frozen seed and the separate sealed tasks');
  const seedBytes = await readFile(join(options.seed, 'seed.json'));
  if (seedReceipt !== undefined) assert.equal(hash(seedBytes), seedReceipt, 'The restored seed must match the pinned source receipt');
  const trained = JSON.parse(seedBytes.toString('utf8'));
  assert.equal(trained.mode, mode);
  assert.equal(trained.commit, seedCommit ?? commit);
  const repeats = Number(options.repeats);
  assert.ok(Number.isSafeInteger(repeats) && repeats >= 1 && repeats <= 4);
  const lanes = Number(options.lanes);
  assert.ok([1, 2].includes(lanes), 'Use one or two independent fixture lanes');
  const laneOptions = Array.from({ length: lanes }, (_, lane) => ({ ...options,
    port: String(Number(options.port) + 2 * lane), 'auth-port': String(Number(options['auth-port']) + 2 * lane) }));
  const ports = laneOptions.flatMap(option => [Number(option.port), Number(option['auth-port'])]);
  assert.ok(ports.every(port => Number.isSafeInteger(port) && port > 1023 && port <= 65535));
  assert.equal(new Set(ports).size, ports.length);
  const archive = join(options.seed, 'checkpoint.pgdump');
  assert.equal(hash(await readFile(archive)), trained.archiveSha256);
  const taskBytes = await readFile(options.tasks);
  const tasksSha256 = hash(taskBytes);
  if (live || options['tasks-sha256']) assert.equal(tasksSha256, options['tasks-sha256'], 'Requires the frozen task-file receipt');
  const { cases } = taskInput(JSON.parse(taskBytes.toString('utf8')), Object.keys(trained.rooms));
  const results = [];
  const summary = { schema: 'quellight.q4-016.paired-receipts@1', mode, commit, seedCommit: trained.commit, seedReceiptSha256: hash(seedBytes), tasksSha256, repeats,
    archiveSha256: trained.archiveSha256, checkpointSha256: trained.checkpoint.sha256,
    protocol: { ordinaryMemory: 'same restored seed in each arm', backgroundDuringEvaluation: 'paused in both fixtures', lanes,
      allowedClarificationsPerRun: 1, sdkNormalization: 'only exact admitted room block and Mastra part createdAt',
      wireNormalization: 'only exact admitted room block', timing: 'owner-authenticated API first observed delta and settlement' }, pairs: results };
  const schedule = Array.from({ length: repeats }, (_, index) => index + 1)
    .flatMap(repeat => cases.map((test, index) => ({ repeat, test, index })));
  async function comparePair({ repeat, test, index }, lane) {
    const pair = { id: opaque(), caseId: test.id, repeat, keys: [randomUUID(), randomUUID()],
      order: (index + repeat) % 2 ? ['off', 'on'] : ['on', 'off'] };
    for (const arm of pair.order) pair[arm] = await executeArm(pair, arm, test, trained, archive, laneOptions[lane]);
    pair.comparison = compare(pair.off, pair.on);
    for (const arm of pair.order) { delete pair[arm].normalized; delete pair[arm].directory; }
    delete pair.keys;
    return pair;
  }
  for (let start = 0; start < schedule.length; start += lanes) {
    const completed = await Promise.all(schedule.slice(start, start + lanes).map(comparePair));
    results.push(...completed);
    await save(join(output, 'paired-private.json'), summary);
    for (const pair of completed) console.log(JSON.stringify({ caseId: pair.caseId, repeat: pair.repeat,
      comparable: pair.comparison?.comparable ?? false }));
  }
  const { packet, mapping, seed: randomizationSeed } = blind(results, tasksSha256);
  const packetFile = join(output, 'blind-packet.json');
  await save(packetFile, packet);
  const packetSha256 = hash(await readFile(packetFile));
  const key = { packetSha256, tasksSha256, randomizationSeed, mapping };
  const keyFile = join(output, 'arm-key.private.json');
  await save(keyFile, key);
  await save(join(output, 'packet-seal.json'), { packetSha256, tasksSha256, armKeySha256: hash(await readFile(keyFile)) });
}

if (operation === 'seed') await seed();
else await run();
