import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  run: { type: 'string' }, scores: { type: 'string' }, lock: { type: 'string' }, output: { type: 'string' },
} });
const [operation] = positionals;
assert.ok(positionals.length === 1 && ['lock', 'reveal'].includes(operation) && values.run && values.scores && values.output);
const sha = value => createHash('sha256').update(value).digest('hex');
const parse = raw => JSON.parse(raw.toString('utf8'));
const get = async name => readFile(join(values.run, name));
const write = value => writeFile(values.output, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
const [packetBytes, scoreBytes, sealBytes] = await Promise.all([get('blind-packet.json'), readFile(values.scores), get('packet-seal.json')]);
const [packet, scores, seal] = [packetBytes, scoreBytes, sealBytes].map(parse);
const packetSha256 = sha(packetBytes), scoresSha256 = sha(scoreBytes);
assert.equal(seal.packetSha256, packetSha256);
assert.equal(scores.packetSha256, packetSha256, 'The score sheet must name the exact blind packet');
assert.ok(typeof scores.reviewer === 'string' && scores.reviewer.trim());
assert.ok(Array.isArray(scores.cues) && Array.isArray(scores.ratings));

const dimensions = ['handoff', 'gaps', 'interventions', 'owner'];
const counts = ['justifiedQuestions', 'avoidableQuestions', 'ownerInterventions', 'rework'];
const artifact = new Map(packet.pairs.flatMap(p => p.artifacts.map(a => [a.artifactId, { ...a, caseId: p.caseId }])));
assert.equal(artifact.size, packet.pairs.length * 2);
const rated = new Map();
for (const result of scores.ratings) {
  const item = artifact.get(result.artifactId);
  assert.ok(item && item.caseId === result.caseId && !rated.has(result.artifactId));
  rated.set(result.artifactId, result);
  if (!item.completed) {
    assert.ok(result.unscored === true && typeof result.reason === 'string' && result.reason.trim());
    continue;
  }
  assert.ok(!result.unscored);
  for (const k of dimensions) {
    assert.ok(Number.isSafeInteger(result.scores?.[k]) && result.scores[k] >= 0 && result.scores[k] <= 2);
    assert.ok(typeof result.evidence?.[k] === 'string' && result.evidence[k].trim());
  }
  for (const k of counts) assert.ok(Number.isSafeInteger(result.counts?.[k]) && result.counts[k] >= 0);
  assert.ok(Array.isArray(result.failedGates) && result.failedGates.every(g => g.id?.trim() && g.reason?.trim()));
  assert.ok(Array.isArray(result.objective) && result.objective.every(g => g.id?.trim() &&
    ['pass', 'fail', 'unverified'].includes(g.status) && (g.required === undefined || typeof g.required === 'boolean') &&
    typeof g.evidence === 'string' && g.evidence.trim()));
}
assert.equal(rated.size, artifact.size, 'One independent record is required for every anonymized artifact');

if (operation === 'lock') {
  await write({ packetSha256, scoresSha256, artifactCount: rated.size, reviewer: scores.reviewer, lockedAt: new Date().toISOString() });
} else {
  assert.ok(values.lock, 'Reveal needs the prior blind-score lock');
  const lock = parse(await readFile(values.lock));
  assert.equal(lock.packetSha256, packetSha256);
  assert.equal(lock.scoresSha256, scoresSha256);
  assert.equal(lock.artifactCount, rated.size);
  assert.ok(!Number.isNaN(Date.parse(lock.lockedAt)));
  const keyBytes = await get('arm-key.private.json');
  assert.equal(sha(keyBytes), seal.armKeySha256);
  const key = parse(keyBytes);
  assert.equal(key.packetSha256, packetSha256);
  assert.equal(key.tasksSha256, packet.tasksSha256);
  const measurements = parse(await get('paired-private.json'));
  assert.equal(measurements.tasksSha256, packet.tasksSha256);
  const cases = new Map();
  const report = { lock, armKeySha256: seal.armKeySha256, measurements: [], cases: [] };
  const rating = ref => {
    const result = rated.get(ref.artifactId);
    if (result.unscored) return { artifactId: ref.artifactId, unscored: true, reason: result.reason };
    return { ...result, total: dimensions.reduce((sum, dimension) => sum + result.scores[dimension], 0) };
  };
  for (const measured of measurements.pairs) {
    const refs = key.mapping.filter(x => x.measuredPairId === measured.id);
    assert.equal(refs.length, 2);
    assert.ok(refs.every(ref => ref.caseId === measured.caseId && ref.repeat === measured.repeat));
    const [off, on] = ['off', 'on'].map(arm => {
      const ref = refs.find(item => item.arm === arm);
      assert.ok(ref);
      const blind = artifact.get(ref.artifactId);
      const run = measured[arm];
      assert.equal(blind.initialReply, run.turns[0]?.reply ?? null);
      assert.equal(blind.followupReply ?? null, run.turns[1]?.reply ?? null);
      return rating(ref);
    });
    const technicalPass = measured.comparison?.comparable ?? false;
    const delta = !off.unscored && !on.unscored ? on.total - off.total : null;
    const gated = item => !item.unscored && (item.failedGates.length > 0 || item.objective.some(check => check.status === 'fail'));
    const gates = { control: gated(off), candidate: gated(on) };
    const unverified = item => (item.objective ?? []).filter(check => check.status === 'unverified' && check.required !== false).map(check => check.id);
    const unverifiedRequired = { control: unverified(off), candidate: unverified(on) };
    const outcome = !technicalPass || delta === null || unverifiedRequired.control.length || unverifiedRequired.candidate.length ? 'incomplete' :
      gates.control && gates.candidate ? 'both-fail' : gates.control ? 'candidate-gate-win' : gates.candidate ? 'candidate-gate-loss' :
        delta >= 2 ? 'material-win' : delta <= -2 ? 'material-loss' : delta === 0 ? 'exact-tie' : 'practical-tie';
    const comparison = { caseId: measured.caseId, repeat: measured.repeat, technicalPass, control: off, candidate: on, delta, gates, unverifiedRequired, outcome };
    report.measurements.push(comparison);
    if (!cases.has(measured.caseId)) cases.set(measured.caseId, []);
    cases.get(measured.caseId).push(comparison);
  }
  assert.equal(report.measurements.length * 2, rated.size);
  for (const [caseId, repeats] of cases) {
    const outcomes = repeats.map(result => result.outcome);
    const deltas = repeats.filter(result => ['material-win', 'material-loss', 'exact-tie', 'practical-tie'].includes(result.outcome)).map(result => result.delta);
    const meanDelta = deltas.length ? deltas.reduce((sum, delta) => sum + delta, 0) / deltas.length : null;
    const gateWin = outcomes.includes('candidate-gate-win'), gateLoss = outcomes.includes('candidate-gate-loss');
    const win = outcomes.includes('material-win') || gateWin, loss = outcomes.includes('material-loss') || gateLoss;
    const outcome = outcomes.some(result => ['incomplete', 'both-fail'].includes(result)) ? 'inconclusive' :
      win && loss ? 'mixed' : gateLoss ? 'candidate-gate-loss' : gateWin ? 'candidate-gate-win' :
        meanDelta >= 2 ? 'material-win' : meanDelta <= -2 ? 'material-loss' : meanDelta === 0 ? 'exact-tie' : 'practical-tie';
    report.cases.push({ caseId, repeats: repeats.map(({ repeat, delta, outcome }) => ({ repeat, delta, outcome })), meanDelta, outcome });
  }
  const materialWins = report.cases.filter(item => item.outcome === 'material-win').map(item => item.caseId);
  const materialLosses = report.cases.filter(item => item.outcome === 'material-loss').map(item => item.caseId);
  const incompleteOrMixed = report.cases.filter(item => ['inconclusive', 'mixed'].includes(item.outcome)).map(item => item.caseId);
  const technicalAndCandidateGatesPassed = report.measurements.every(item => item.technicalPass && !item.gates.candidate &&
    !item.candidate.unscored && !item.unverifiedRequired.candidate.length && !item.unverifiedRequired.control.length);
  const reasons = [];
  if (materialWins.length < 2) reasons.push('Fewer than two comparable cases met the two-point mean margin.');
  if (materialLosses.length) reasons.push('At least one comparable case had a material loss.');
  if (incompleteOrMixed.length) reasons.push('At least one case was incomplete or its repeats disagreed materially.');
  if (!technicalAndCandidateGatesPassed) reasons.push('Technical or candidate hard gates did not all pass with verified required evidence.');
  report.recommendation = { advanceTo4B: reasons.length === 0, materialMargin: 2, minimumCaseWins: 2,
    materialWins, materialLosses, incompleteOrMixed, technicalAndCandidateGatesPassed, reasons };
  await write(report);
}
