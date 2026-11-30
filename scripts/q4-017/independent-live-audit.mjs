import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fixtureDsn, withDatabase } from '../q4-014/database.mjs';
import { fixtureOwner } from '../q4-014/synth-auth.mjs';
import { purposeScenario as scenario } from '../q4-016/purpose-cases.mjs';

const [liveFile, beforeSession, reopenedSession, output] = process.argv.slice(2);
assert.ok(liveFile && beforeSession && reopenedSession && output,
  'Usage: independent-live-audit.mjs ORDINARY_REPORT BEFORE_SESSION REOPENED_SESSION OUTPUT');
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const [live, before, reopened] = await Promise.all([readJson(liveFile), readJson(beforeSession), readJson(reopenedSession)]);
assert.equal(live.passed, true);
assert.equal(live.awaitingRestart, false);
assert.equal(live.transport, 'authorized-zai');
assert.match(live.database, /^q4_014_q17_purpose_[a-z0-9_]+$/);
assert.deepEqual([before.pid, reopened.pid], [live.initialProcess, live.reopenedProcess]);
assert.notEqual(before.pid, reopened.pid);
assert.notEqual(before.trace, reopened.trace);
assert.equal(before.pgPort, reopened.pgPort);
assert.ok([before, reopened].every(session => session.database === live.database && session.mode === live.transport && session.guidance === 'on'));
const profile = 'glm-5.3-flash';
const voicePin = '23adc723ab5a8d25dcc1371e2a70df248c4f6db1eb9c141df58f5c2ca8b77254';
const digest = value => createHash('sha256').update(value).digest('hex');
const text = value => typeof value === 'string' ? value : value?.filter(part => part.type === 'text').map(part => part.text).join('\n') ?? '';
const roleText = (messages, role) => messages.filter(item => item.role === role).map(item => text(item.content)).join('\n');
const traces = async session => (await readFile(session.trace, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
const [firstTrace, reopenedTrace] = await Promise.all([traces(before), traces(reopened)]);
const report = { schema: 'quellight.q4-017.independent-live-audit@1', databaseAccess: 'read-only', transport: live.transport,
  processes: [before.pid, reopened.pid], ordinaryReportSha256: digest(await readFile(liveFile)), chatOnly: Boolean(live.chatOnly), steps: {} };
const product = 'quellight_product_v1';
const native = 'quellight_memory_v2';

function matchingCalls(rows, step) {
  const byRole = {};
  for (const evidence of step.observedCalls) {
    const hits = [];
    for (const claim of evidence.requests) {
      const found = rows.filter(entry => entry.kind === 'wire-input' && entry.sha256 === claim.sha256 &&
        rows.find(item => item.kind === 'wire-status' && item.wire === entry.wire)?.status === claim.status);
      assert.ok(found.length >= 1, 'Observed wire digest must resolve to an archived request and matching status.');
      const request = found[0];
      assert.equal(request.payload.model, profile);
      const sdk = rows.find(entry => entry.kind === 'sdk-input' && entry.id === request.sdkId);
      assert.equal(sdk?.role, evidence.role);
      assert.equal(sdk.method, evidence.method);
      if (claim.status === 200) hits.push({ request, sdk });
    }
    if (hits.length) (byRole[evidence.role] ??= []).push(...hits);
  }
  return byRole;
}

function confirmForeground(rows, step, turn, block) {
  const calls = matchingCalls(rows, step).conversation ?? [];
  const current = calls.filter(({ request }) => request.payload.messages.some(message => message.role === 'user' &&
    text(message.content).includes(turn.input_text)));
  assert.ok(current.length, 'The ordinary original message must reach the real approved provider.');
  for (const { request, sdk } of current) {
    const providerSystem = roleText(request.payload.messages, 'system');
    assert.equal(digest(Buffer.from(providerSystem).subarray(0, 30_489)), voicePin);
    const scope = /<room-guidance>\n[\s\S]*?\n<\/room-guidance>/g;
    const expected = block ? [block] : [];
    assert.deepEqual(providerSystem.match(scope) ?? [], expected);
    assert.deepEqual(roleText(sdk.inputs.prompt, 'system').match(scope) ?? [], expected);
    assert.ok(rows.some(entry => entry.kind === 'sdk-output' && entry.id === sdk.id));
  }
  return { admittedRevision: turn.room_guidance_revision, blockCount: Number(Boolean(block)),
    blockDigest: block ? digest(block) : null, providerDigests: current.map(({ request }) => request.sha256), replyDigest: digest(turn.output_text) };
}

function deskWire(rows, step) {
  const calls = new Map();
  const results = new Map();
  for (const { request } of matchingCalls(rows, step).conversation ?? []) {
    for (const message of request.payload.messages) {
      for (const call of message.tool_calls ?? []) {
        if (!call.function.name.startsWith('quellight_desk_')) continue;
        const input = JSON.parse(call.function.arguments);
        calls.set(call.id, { callId: call.id, capability: call.function.name, argumentDigest: digest(call.function.arguments),
          itemId: input.itemId ?? null, expectedRevision: input.expectedRevision ?? null, roomId: input.roomId ?? null });
      }
      if (message.role === 'tool') results.set(message.tool_call_id, JSON.parse(text(message.content)));
    }
  }
  return [...calls.values()].map(call => {
    const result = results.get(call.callId);
    const item = result?.item;
    if (item && call.itemId) assert.equal(item.id, call.itemId);
    return { ...call, resultReturned: result !== undefined, resultItemId: item?.id ?? null, resultRevision: item?.revision ?? null };
  });
}

await withDatabase(fixtureDsn(live.database, before.pgPort), async db => {
  await db.query('BEGIN READ ONLY');
  try {
    const query = async (sql, args = []) => (await db.query(sql, args)).rows;
    const loadTurn = async step => {
      const [turn] = await query(`SELECT t.turn_id,t.execution_state,t.error_code,t.input_text,t.output_text,t.room_guidance_revision,
        t.conversation_id,c.room_id,r.block FROM ${product}.conversation_turns t JOIN ${product}.conversations c
        ON c.id=t.conversation_id AND c.actor_id=t.actor_id LEFT JOIN ${product}.room_learning_revisions r
        ON r.actor_id=t.actor_id AND r.room_id=c.room_id AND r.revision=t.room_guidance_revision
        WHERE t.actor_id=$1 AND t.turn_id=$2`, [fixtureOwner, step.turnId]);
      assert.equal(turn?.execution_state, 'settled');
      assert.equal(turn.error_code, null);
      assert.equal(turn.room_id, live.roomId);
      assert.equal(turn.conversation_id, step.conversationId);
      assert.equal(turn.output_text, step.reply);
      if (live.chatOnly) assert.ok(turn.input_text.endsWith('For this reply only, answer here in chat and leave the Desk untouched.'),
        'Each ordinary turn must carry the explicit chat-only fixture instruction.');
      return turn;
    };

    const initialRevision = live.established.view.revision;
    const correctedRevision = live.redirected.view.revision;
    assert.equal(live.oneOff.view.revision, initialRevision);
    assert.equal(correctedRevision, initialRevision + 1);
    const caseSteps = [['established', 'published', null, scenario.original], ['oneOff', 'no-change', initialRevision, scenario.oneOff],
      ['redirected', 'published', initialRevision, scenario.redirect]];
    assert.equal(new Set(caseSteps.map(([name]) => live[name].conversationId)).size, 3);

    for (const [name, learnedState, prior, claim] of caseSteps) {
      const step = live[name];
      const turn = await loadTurn(step);
      assert.ok(turn.input_text.includes(claim));
      assert.equal(turn.room_guidance_revision, prior);
      const foreground = confirmForeground(firstTrace, step, turn, turn.block);
      const [row] = await query(`SELECT m.id,m.state,m.attempts,m.actor_id,m.conversation_id,m.configuration,m.authority_revision,
        m.source_revision AS job_source,l.state AS room_state,l.execution_ref,l.attempt_id,l.source_revision AS learner_source,
        n.status AS native_state,n.thread_id,n.resource_id,n.authority_revision AS native_authority,n.source_digest,
        n.events,n.result,n.checkpoint IS NOT NULL AS checkpoint
        FROM ${product}.memory_jobs m JOIN ${product}.room_learning_jobs l ON l.job_id=m.id
        JOIN ${native}.vict_memory_recovery n ON n.operation_id='memory-job:'||m.id::text
        WHERE m.id=$1`, [step.jobId]);
      assert.equal(row?.id, step.jobId);
      assert.equal(row.state, 'completed');
      assert.equal(row.attempts, step.attempts);
      assert.equal(row.actor_id, fixtureOwner);
      assert.equal(row.conversation_id, turn.conversation_id);
      assert.equal(row.room_state, learnedState);
      assert.equal(row.execution_ref.status, 'completed');
      assert.deepEqual([row.execution_ref.jobId, row.execution_ref.attemptId], [row.id, row.attempt_id]);
      assert.equal(row.learner_source, row.job_source);
      assert.equal(row.native_state, 'completed');
      assert.equal(row.checkpoint, true);
      assert.equal(row.thread_id, 'vict-conv-' + turn.conversation_id);
      assert.equal(row.resource_id, 'vict-actor-' + fixtureOwner);
      assert.equal(row.native_authority, row.authority_revision);
      assert.equal(row.result.sourceRevision, row.source_digest);
      assert.equal(row.result.snapshot.authorityRevision, row.authority_revision);
      assert.equal(row.configuration.prompts.roles.observer.selection.mode, 'native-default');
      const nativeEvents = row.events.map(event => event.name);
      for (const event of ['observer-completed', 'prepared', 'published']) assert.equal(nativeEvents.filter(value => value === event).length, 1);
      const membership = row.result.sourceMembership;
      assert.equal(membership.schema, 'vict.mastra-observation-membership@1');
      assert.ok(membership.groups.some(group => group.status === 'available' && group.messageIds.includes(step.eligibleSourceId)));
      const [source] = await query(`SELECT role,thread_id,"resourceId" AS resource,content FROM ${native}.mastra_messages WHERE id=$1`, [step.eligibleSourceId]);
      assert.deepEqual([source?.role, source?.thread_id, source?.resource], ['user', row.thread_id, row.resource_id]);
      const original = typeof source.content === 'string' ? source.content : JSON.stringify(source.content);
      assert.ok(original.includes(turn.input_text) || original.includes(JSON.stringify(turn.input_text).slice(1, -1)));
      const revisions = await query(`SELECT revision,kind,previous_revision,fields,source_revision,execution_ref
        FROM ${product}.room_learning_revisions WHERE actor_id=$1 AND room_id=$2 AND job_id=$3`, [fixtureOwner, live.roomId, row.id]);
      assert.equal(revisions.length, Number(learnedState === 'published'));
      if (revisions.length) {
        const [revision] = revisions;
        assert.equal(revision.kind, 'learned');
        assert.equal(revision.revision, step.view.revision);
        assert.equal(revision.previous_revision, prior ?? 0);
        assert.equal(revision.source_revision, row.job_source);
        assert.deepEqual(revision.execution_ref, row.execution_ref);
        const field = revision.fields.find(field => field.dimension === 'understanding');
        assert.equal(field?.origin, 'learned');
        assert.equal(field.text, claim);
        assert.equal(field.sources.length, 1);
        assert.deepEqual([field.sources[0].id, field.sources[0].conversationId, field.sources[0].quote], [step.eligibleSourceId, turn.conversation_id, claim]);
      }
      const calls = matchingCalls(firstTrace, step);
      assert.ok(calls['native-observe']?.some(({ sdk }) => roleText(sdk.inputs.prompt, 'user').includes(claim)));
      assert.ok(calls['room-learning']?.some(({ sdk }) => roleText(sdk.inputs.prompt, 'user').includes(step.eligibleSourceId)));
      const events = await query(`SELECT state,code FROM ${product}.memory_job_events WHERE job_id=$1 ORDER BY id`, [row.id]);
      assert.equal(events.at(-1)?.state, 'completed');
      report.steps[name] = { turnId: turn.turn_id, conversationId: turn.conversation_id, jobId: row.id,
        sourceId: step.eligibleSourceId, observer: 'native-default', nativeEvents, queueEvents: events, attempts: row.attempts,
        applicationSource: row.job_source, nativeSource: row.source_digest, roomPublications: revisions.length,
        roomRevision: step.view.revision, scheduledWakeCount: step.scheduledWakeCount, foreground };
    }

    const final = live.afterRedirection;
    const turn = await loadTurn(final);
    assert.ok(caseSteps.every(([name]) => live[name].conversationId !== turn.conversation_id));
    assert.equal(turn.room_guidance_revision, correctedRevision);
    assert.ok(turn.block.includes(scenario.redirect));
    assert.ok(!turn.block.includes(scenario.oneOff) && !turn.block.includes(scenario.original));
    report.steps.reopened = { turnId: turn.turn_id, conversationId: turn.conversation_id,
      ...confirmForeground(reopenedTrace, final, turn, turn.block), originalAndTaskPurposeAbsent: true };

    const [room] = await query(`SELECT purpose FROM ${product}.rooms WHERE id=$1 AND actor_id=$2`, [live.roomId, fixtureOwner]);
    assert.equal(room?.purpose, 'Keep the import review handoffs usable.');
    const desk = await query(`SELECT r.item_id,r.revision,r.author_kind,r.operation,r.provenance->>'turnId' AS turn_id,
      r.provenance->>'invocationId' AS invocation_id,r.provenance->>'jobId' AS job_id,d.kind FROM ${product}.desk_revisions r
      JOIN ${product}.desk_items d ON d.id=r.item_id AND d.actor_id=r.actor_id AND d.room_id=r.room_id
      WHERE r.room_id=$1 AND r.actor_id=$2 ORDER BY r.created_at`, [live.roomId, fixtureOwner]);
    const wire = Object.fromEntries(caseSteps.map(([name]) => [name, deskWire(firstTrace, live[name])]));
    wire.reopened = deskWire(reopenedTrace, final);
    const [freshContext] = await query(`SELECT selection->'items' AS items,
      (SELECT count(*)::int FROM ${product}.desk_reads r WHERE r.actor_id=c.actor_id AND r.turn_id=c.turn_id) AS body_reads
      FROM ${product}.desk_contexts c WHERE c.actor_id=$1 AND c.turn_id=$2`, [fixtureOwner, turn.turn_id]);
    assert.equal(freshContext?.body_reads, 0);
    report.authoredRoomPurposePreserved = true;
    if (live.chatOnly) {
      const [counts] = await query(`SELECT
        (SELECT count(*)::int FROM ${product}.desk_items WHERE actor_id=$1 AND room_id=$2) AS items,
        (SELECT count(*)::int FROM ${product}.desk_revisions WHERE actor_id=$1 AND room_id=$2) AS revisions,
        (SELECT count(*)::int FROM ${product}.desk_method_jobs WHERE actor_id=$1 AND room_id=$2) AS method_jobs`, [fixtureOwner, live.roomId]);
      assert.deepEqual(counts, { items: 0, revisions: 0, method_jobs: 0 });
      assert.deepEqual(live.desk, { items: 0, revisions: 0 });
      assert.deepEqual(freshContext.items, []);
      assert.deepEqual(desk, []);
      report.deskEffects = { ordinaryRoomWasDeskWriteFree: true, counts, wire,
        reopenedExistingSelection: [], reopenedNewReads: 0, reopenedNewRevisions: 0 };
      return;
    }
    assert.deepEqual(desk.map(row => [row.operation, row.author_kind, row.turn_id]), [
      ['desk.create', 'agent', live.established.turnId], ['desk.create', 'method', live.established.turnId],
      ['desk.save', 'agent', live.redirected.turnId],
    ]);
    const [created, method, saved] = desk;
    assert.equal(created.kind, 'working-agreements');
    assert.equal(saved.item_id, created.item_id);
    assert.equal(method.kind, 'method');
    const [methodJob] = await query(`SELECT state,turn_id,create_invocation_ids,published_item_id,published_revision
      FROM ${product}.desk_method_jobs WHERE id=$1`, [method.job_id]);
    assert.equal(methodJob?.state, 'completed');
    assert.equal(methodJob.turn_id, live.established.turnId);
    assert.deepEqual(methodJob.create_invocation_ids, [created.invocation_id]);
    assert.deepEqual([methodJob.published_item_id, methodJob.published_revision], [method.item_id, method.revision]);
    assert.deepEqual(Object.values(wire).map(calls => calls.map(call => call.capability)), [
      ['quellight_desk_create'], ['quellight_desk_read'], ['quellight_desk_read', 'quellight_desk_save'], [],
    ]);
    assert.deepEqual([wire.established[0].resultItemId, wire.established[0].resultRevision], [created.item_id, created.revision]);
    assert.equal(wire.redirected[1].roomId, live.roomId);
    assert.equal(wire.redirected[1].expectedRevision, created.revision);
    assert.deepEqual([wire.redirected[1].resultItemId, wire.redirected[1].resultRevision], [saved.item_id, saved.revision]);
    assert.deepEqual(freshContext.items.map(({ id, revision, body }) => [id, revision, typeof body === 'string']), [
      [saved.item_id, saved.revision, false], [method.item_id, method.revision, true],
    ]);
    report.deskEffects = { ordinaryRoomWasDeskWriteFree: false, revisions: desk, wire,
      reopenedExistingSelection: freshContext.items.map(({ id, revision, body }) => ({ id, revision, hasBody: typeof body === 'string' })),
      reopenedNewReads: freshContext.body_reads, reopenedNewRevisions: 0,
      reopenedMethodAlsoMentionsApproval: freshContext.items.some(item => item.kind === 'method' && /final approval/i.test(item.body)) };
  } finally { await db.query('ROLLBACK'); }
});

report.passed = true;
await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
console.log('Read-only ordinary live receipt chain and restarted admission passed.');
