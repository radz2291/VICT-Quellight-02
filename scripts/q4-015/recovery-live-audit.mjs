import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fixtureDsn, withDatabase } from '../q4-014/database.mjs';
import { fixtureOwner } from '../q4-014/synth-auth.mjs';

const [liveReport, browserReport, output, ...sessionFiles] = process.argv.slice(2);
assert.ok(output && sessionFiles.length, 'Usage: recovery-live-audit.mjs LIVE_EVIDENCE BROWSER_EVIDENCE OUTPUT PRIVATE_SESSION...');
const load = async file => JSON.parse(await readFile(file, 'utf8'));
const [live, browser, sessions] = await Promise.all([load(liveReport), load(browserReport), Promise.all(sessionFiles.map(load))]);
assert.equal(live.mode, 'authorized-zai');
assert.equal(live.route, 'zai-coding-plan/glm-5.3-flash');
assert.match(live.database, /^q4_014_q15_[a-z0-9_]+$/);
assert.ok(sessions.every(session => session.mode === live.mode && session.database === live.database &&
  session.pgPort === sessions[0].pgPort && session.guidance === 'on'));
const trace = (await Promise.all([...new Set(sessions.map(session => session.trace))].map(async path =>
  (await readFile(path, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))))).flat();
const dsn = fixtureDsn(live.database, sessions[0].pgPort);
const product = 'quellight_product_v1';
const native = 'quellight_memory_v2';
const voicePin = '23adc723ab5a8d25dcc1371e2a70df248c4f6db1eb9c141df58f5c2ca8b77254';
const text = message => typeof message.content === 'string' ? message.content :
  message.content?.filter(part => part.type === 'text').map(part => part.text).join('\n') ?? '';
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { independent: true, databaseAccess: 'read-only', checked: {}, scope: 'synthetic live 4A development proof' };

await withDatabase(dsn, async db => {
  await db.query('BEGIN READ ONLY');
  try {
    for (const name of ['training', 'correction', 'fresh']) {
      const step = live[name];
      assert.equal(step?.passed, true);
      const [turn] = (await db.query('SELECT t.turn_id,t.execution_state,t.error_code,t.input_text,t.output_text,' +
        't.room_guidance_revision,t.conversation_id,c.room_id FROM ' + product + '.conversation_turns t JOIN ' + product +
        '.conversations c ON c.id=t.conversation_id AND c.actor_id=t.actor_id WHERE t.actor_id=$1 AND t.turn_id=$2',
      [fixtureOwner, step.turnId])).rows;
      assert.equal(turn?.execution_state, 'settled');
      assert.equal(turn.room_id, live.room.id);
      assert.equal(turn.error_code, null);
      assert.equal(turn.output_text, step.reply);
      const started = Date.parse(step.startedAt), ended = Date.parse(step.finishedAt);
      const traceWindow = trace.filter(entry => entry.at >= started && entry.at <= ended);
      const calls = traceWindow.filter(entry => entry.kind === 'sdk-input');
      const transports = traceWindow.filter(entry => entry.kind === 'wire-input');
      assert.ok(transports.every(entry => entry.payload.model === 'glm-5.3-flash' && calls.some(call => call.id === entry.sdkId)));
      const transport = transports.find(entry => calls.some(call => call.id === entry.sdkId && call.role === 'conversation') &&
        entry.payload.messages.some(message => message.role === 'user' && text(message).includes(turn.input_text)));
      assert.ok(transport, 'The original ordinary input reaches the approved provider request');
      const matchingStatus = traceWindow.find(entry => entry.kind === 'wire-status' && entry.wire === transport.wire);
      assert.equal(matchingStatus?.status, 200);
      const system = transport.payload.messages.filter(message => message.role === 'system').map(text).join('\n');
      assert.equal(sha(Buffer.from(system).subarray(0, 30_489)), voicePin);
      const receipt = report.checked[name] = { turnId: turn.turn_id, admittedRevision: turn.room_guidance_revision,
        replySha256: sha(turn.output_text), providerRequestSha256: transport.sha256, requestsByRole: {} };
      for (const role of new Set(calls.map(call => call.role))) {
        const matchingCalls = calls.filter(call => call.role === role);
        const ids = new Set(matchingCalls.map(call => call.id));
        const requests = transports.filter(item => ids.has(item.sdkId));
        receipt.requestsByRole[role] = { sdkCalls: matchingCalls.length, requests: requests.map(item => {
          const response = traceWindow.find(entry => entry.kind === 'wire-status' && entry.wire === item.wire);
          const usage = traceWindow.findLast(entry => entry.kind === 'wire-usage' && entry.wire === item.wire);
          return { status: response?.status ?? null, timeToResponseMs: response ? response.at - item.at : null,
            usage: usage?.usage ?? null };
        }) };
      }
      if (name === 'fresh') {
        assert.equal(turn.conversation_id, live.fresh.conversation.id);
        assert.notEqual(turn.conversation_id, live.source.id);
        assert.equal(turn.room_guidance_revision, live.correction.guidance.revision);
        const [current] = (await db.query('SELECT block FROM ' + product +
          '.room_learning_revisions WHERE actor_id=$1 AND room_id=$2 AND revision=$3',
        [fixtureOwner, turn.room_id, turn.room_guidance_revision])).rows;
        assert.deepEqual(system.match(/<room-guidance>\n[\s\S]*?\n<\/room-guidance>/g), [current.block]);
        assert.ok(!/successful row|Nadi gives final checklist approval|final approval from Nadi/i.test(JSON.stringify(transport.payload.messages)));
        assert.equal(receipt.requestsByRole.conversation.sdkCalls, 1);
        assert.equal(receipt.requestsByRole.conversation.requests.length, 1);
        assert.match(turn.output_text, /failed row/i);
        assert.doesNotMatch(turn.output_text, /Nadi (?:gives|has|holds) final/i);
        assert.match(turn.output_text, /(?:you|owner).{0,33}(?:approv|sign.off)|(?:approval|sign.off).{0,24}(?:you|owner)/i);
        assert.match(turn.output_text, /(?:check|validat|rerun|re-run|compar)/i);
        receipt.sameRoomNewConversation = true;
        receipt.correctedBlockExactlyOnce = true;
        receipt.supersededPhrasesAbsent = true;
        continue;
      }

      assert.equal(turn.conversation_id, live.source.id);
      for (const role of ['conversation', 'native-observe', 'room-learning']) {
        assert.ok(receipt.requestsByRole[role]?.requests.some(request => request.status === 200));
      }
      const [row] = (await db.query('SELECT r.kind,r.previous_revision,r.fields,r.source_revision,r.job_id,' +
        'j.state,j.execution_ref,m.state AS delivery_state,m.attempts,m.source_revision AS queue_source,m.configuration,' +
        'd.status,d.source_digest,d.thread_id,d.resource_id,d.events,d.checkpoint IS NOT NULL AS checkpoint,d.result ' +
        'FROM ' + product + '.room_learning_revisions r JOIN ' + product + '.room_learning_jobs j ON j.job_id=r.job_id JOIN ' +
        product + '.memory_jobs m ON m.id=j.job_id JOIN ' + native +
        ".vict_memory_recovery d ON d.operation_id='memory-job:'||m.id::text WHERE r.actor_id=$1 AND r.room_id=$2 AND r.revision=$3",
      [fixtureOwner, turn.room_id, step.guidance.revision])).rows;
      assert.equal(row?.job_id, step.persistence.job_id);
      assert.equal(row.kind, 'learned');
      assert.equal(row.status, 'completed');
      assert.equal(row.checkpoint, true);
      assert.equal(row.state, 'published');
      assert.equal(row.delivery_state, 'completed');
      assert.equal(row.execution_ref.status, 'completed');
      assert.equal(row.source_revision, row.queue_source);
      assert.equal(row.configuration.prompts.roles.observer.selection.mode, 'native-default');
      assert.equal(row.source_digest, row.result.sourceRevision);
      assert.equal(row.events.filter(event => event.name === 'published').length, 1);
      assert.ok(row.events.some(event => event.name === 'prepared'));
      assert.equal(row.result.sourceMembership.schema, 'vict.mastra-observation-membership@1');
      const included = new Set(row.result.sourceMembership.groups.filter(group => group.status === 'available')
        .flatMap(group => group.messageIds));
      const refs = row.fields.flatMap(field => field.sources);
      assert.equal(row.fields.length, 3);
      assert.ok(row.fields.every(field => field.origin === 'learned' && field.sources.length));
      assert.ok(refs.every(ref => included.has(ref.id) && ref.conversationId === turn.conversation_id &&
        turn.input_text.includes(ref.quote)));
      const sources = [...new Set(refs.map(ref => ref.id))].sort();
      assert.deepEqual(sources, [...step.persistence.membership.eligibleSourceIds].sort());
      const originals = (await db.query('SELECT id,role,thread_id,"resourceId" AS resource,content FROM ' + native +
        '.mastra_messages WHERE id=ANY($1::text[]) ORDER BY id', [sources])).rows;
      assert.equal(originals.length, sources.length);
      for (const original of originals) {
        assert.equal(original.role, 'user');
        assert.equal(original.thread_id, row.thread_id);
        assert.equal(original.resource, row.resource_id);
        assert.ok(refs.filter(ref => ref.id === original.id).every(ref => JSON.stringify(original.content).includes(ref.quote)));
      }
      Object.assign(receipt, { publication: step.guidance.revision, previousRevision: row.previous_revision, eligibleSourceIds: sources,
        attempts: row.attempts, observerPolicy: 'native-default', durableNativeCheckpoint: row.checkpoint, nativeSourceDigest: row.source_digest, jobId: row.job_id });
    }
    const [counts] = (await db.query('SELECT count(*)::int AS total FROM ' + product + '.desk_items WHERE actor_id=$1', [fixtureOwner])).rows;
    assert.equal(counts.total, live.deskItemsBefore.total);
  } finally { await db.query('ROLLBACK'); }
});
assert.equal(browser.passed, true);
assert.equal(browser.conversationId, live.source.id);
assert.equal(browser.inspectedRevision, live.correction.guidance.revision);
assert.equal(browser.historyRevision, live.training.guidance.revision);
assert.ok(browser.checks.some(check => /reload/i.test(check)));
report.checked.browser = { inspectedRevision: browser.inspectedRevision, historyRevision: browser.historyRevision, checks: browser.checks };
report.passed = true;
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: true, checked: Object.keys(report.checked) }));
