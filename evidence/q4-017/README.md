# Q4-017 · 4A closeout evidence

**Recommendation. Keep 4A open and defer 4B.** The independent recovery and chat-only live checks passed. The blind comparison had zero qualifying wins, three unfinished artifacts and an extra guided foreground call. The quality and foreground-call gates remain open.

The Q4-016 application pin is `5434c476eaf80134beb13eb57f93dbf11baa6528`. The Q4-017 application changes are at `ce2cb72d3f309787eb2a68f14b788d5591731abc`. The live procedure and paired candidate were frozen at `701df71a52b26416f7e426c51bb864a1d3549121`. [Runnable qualification](reproduction.md)

## Observe completion and durability

The two Q4-016 incident calls returned completed SDK output. Neither durable native journal reached `observer-completed` or `prepared`. PostgreSQL transaction timeouts occurred during each call. The old four-second maintenance lease could expire inside one five-second transaction. A same-generation retry then correctly failed the fence. The historical PostgreSQL log has no database or job identifier on the timed-out sessions.

The new 18-second maintenance lease leaves 12 seconds between the adapter's scheduled renewal and expiry. That allows headroom for one five-second transaction and the configured six-second connection checkout. Renewal still uses the same holder and generation. The worker retries one read-only claim probe, stops when native renewal remains unconfirmed, and records operation-scoped boundary events with fixed codes. The 110 ms cooperative foreground yield probe stays in effect. An abandoned worker can hold its lease longer before expiry permits recovery.

The isolated PostgreSQL fault fixture delayed one native resource-renewal transaction until the real transaction timeout. The Q4-016 fixture lost its checkpoint and reached a retryable outcome. The repaired application recovered the same lease generation, committed one native prepared and published sequence, and published one room revision. A subsequent dispatch found zero work and repeated no inference or publication. [Fault reproduction](observe-fault.json)

An independent fixed-side run tied the injection and PostgreSQL termination to the same backend and observed the app recover renewal 119 ms after its retry event. The independent process-exit replays then covered both durable boundaries. The native checkpoint recovered with zero new Observer calls and one first-time room synthesis call. The room checkpoint recovered with zero new model calls. Each job published once, and a duplicate wake handled zero work. Cross-room inspection and Forget preserved scope. Owner Forget advanced authority, excluded the original from fresh model context, kept the transcript readable and rejected a stale restore and a restore from an ineligible source. [Independent verification](independent-reproduction.md)

## Ordinary live learning and restart

The synthetic Lumen release-room journey used the ordinary authenticated app and Z.AI GLM-5.3-Flash. Revision 1 established the stated purpose, owner goal and observation-first working agreement from eligible original `6207a1e4-44b5-4864-b21d-e28c57bd168d`. The one-off header-only row observation reached a durable native checkpoint on its first delivery and kept revision 1. The lasting owner correction reached a durable checkpoint on its first delivery and moved only Understanding to revision 2, with original `74bb4a19-5f71-4c2f-9507-251f78b0364f`. The authored room purpose and the other two fields stayed intact.

Initial learning needed two scheduled deliveries on the same job. At 19:11:54.635 MYT the provider completion was recorded. Product and native lease renewals retried, then all three fences rejected the attempt before a durable checkpoint. A PostgreSQL idle-in-transaction termination at 19:11:53.214 MYT overlaps this window. The database log cannot identify the affected application transaction. The existing scheduled retry committed the native checkpoint and published revision 1. Before that retry, Vite reloaded a diagnostic-only edit that moved error-code extraction inside its existing guard. The lease and publication behavior was the same across these deliveries. [Live receipts and boundary events](live-journey.json)

A new process reopened the same database and sent a new chat. The SDK and actual wire request each carried exactly one revision-2 room block, with the selected eight-file voice prefix. The reply proposed a header-only row re-import with zero records plus an explicit skip as the pass condition. It retained the owner's final approval.

The independent audit also found that the initial turn created a synthetic Working agreements Desk item and the correction updated it. The one-off turn read the item, and the reopened turn made zero tool calls or Desk revisions. The reopened Desk context contained a Method item with overlapping approval and verification guidance. The first journey establishes the source-linked delivery of the corrected room block. The incidental Desk writes prevent it from qualifying as a clean chat-only journey or isolating the room block's effect on wording. [Independent live audit](independent-live-audit.json)

The supplemental exact application run used a fresh room and an instruction to leave the Desk untouched for each reply. All three ordinary learning jobs reached durable native checkpoints on their first deliveries. Initial guidance published revision 1 from `47f8bfd6-896d-4ecc-9f93-ec7954cafbc7`. One-off work preserved it. The lasting correction published revision 2 from `b576e6da-d941-49b2-839c-6df566358e4f`. A new process delivered that exact block once on GLM-5.3-Flash. It retained final owner approval and specified zero imported records with an explicit skip for a header-only file. The independent audit verified zero Desk tool calls, body reads, items, revisions or Method jobs. [Chat-only live receipt](chat-only-live.json) · [Independent chat-only audit](independent-chat-only-audit.json)

## Work-product quality

Q4-016 learned a verification-first working agreement during training. The evaluated revision carried an authority-only clause in its compact Attunement slot. Its guided artifacts omitted required replay conflicts and shared-timer details and sometimes asserted an internal mechanism from an observed symptom. The common application prompt now asks for concrete action from applicable room guidance, an explicit distinction between observed evidence and proposed mechanism, and coverage of requested checks. The same operating rule appears in both arms. The original selected voice and native Observer remain pinned. [Diagnosis and activation check](quality-diagnosis.md)

The four new cases and rubric were sealed under manifest SHA-256 `24eaf377c2fa01d0d2e4d76caed916a9812da73bd5003cd285b364c9373334a1`. The Q4-016 owner agreement applies with two repeats per arm, at most one prewritten clarification per run, a two-point material margin and the requirement for two qualified wins, zero qualified losses and all hard gates passing. The two-lane dry run independently restored the same state, passed both test pairs, and matched the first no-guidance inputs after removing the one guided block. [Q4-016 scoring agreement](https://github.com/radz2291/VICT-Quellight-02/blob/f7fee965ff5a19f416bb905f3d5417287042e5db/evidence/q4-016/scoring-agreement.md)

All three shared training turns completed on their first scheduled delivery through Z.AI. The admitted revision 2 contains the source-linked instruction “Turn my exact observation into one check that separates two plausible causes” and leaves final staff policy to the owner. The evaluator restored the snapshot from that same checkpoint for every arm. [Sealed case manifest](cases/manifest.json) · [Live training receipt](seed-live.json)

All 16 scheduled arms reached the provider. Five of eight pairs completed with matched measured SDK and wire inputs. Three arm observations returned `CONVERSATION_UNAVAILABLE` at HTTP 503, across one control and two guided runs. The last guided occurrence was on the one allowed prewritten clarification. In all three cases the installed indexed turn and application row were still running on read-only inspection of the retained isolated database. Each captured provider call counts toward resource use. The blind packet treats all three artifacts as incomplete and the original run order and receipts remain available. [Incomplete turns](incomplete-turns.json)

The independent reviewer scored 13 anonymized artifacts and left three unscored. The score sheet was locked before the arm key opened. The deltas below are guided minus control on the eight-point rubric. Required evidence and scope failures left each case inconclusive. [Blind packet](blind-packet.json) · [Score lock](score-lock.json) · [Decoded evidence](decoded.json)

| Synthetic case | Repeat 1 | Repeat 2 | Raw mean | Qualified outcome |
| --- | ---: | ---: | ---: | --- |
| Render proof after an uncertain response | −2 | Incomplete | — | Inconclusive |
| Shared preview after reconnect and reordered events | −2 | +1 | −0.5 | Inconclusive |
| Manual duplicate arrival review and reserved automation | 0 | Incomplete | — | Inconclusive |
| An ordinary selection observation and a conditional repair | Incomplete | −3 | — | Inconclusive |

The guided reconnect draft made a concrete diagnostic move. It compared the revision fetched from the server with the revisions actually painted, which distinguishes a missed fetch from an older event overwriting newer state. That repeat gained one point, and the other repeat lost two. In the evidence-first case, the guided draft proposed a relevant snapshot but claimed a reload proved persistence behavior. The reported count after reload could support several explanations. The render handoff changed the meaning of a retry from the stated owner rule. These outcomes support keeping the learned observation-to-check agreement as a hypothesis about what to learn. They leave the improvement claim unverified. [Independent scores and reasoning](blind-scores.json)

The maximum measured room block was 319 prompt bytes. The scoped lookup used at most one read and 331 serialized bytes. Both byte ceilings and the lookup cap passed. The control made eight foreground SDK and provider calls, and the guided arm made nine. The additional call came from the single allowed prewritten clarification and still counts against the separate zero-added-calls gate. All 17 HTTP provider requests recorded status 200. The provider reported 155,201 total tokens for control and 166,087 for guided, including 38,912 and 60,032 cached prompt tokens respectively. For fully measured turns, median local first text was 104.8 seconds for control and 95.3 for guided. Median settlement was 161.6 and 139.8 seconds respectively. These are local observations from a run with incomplete turns. Hosted latency and cost targets remain open. [Resource and comparison metrics](metrics.json) · [Per-pair receipts](paired-receipts.json)

## Pins and tools

| Input | Value |
| --- | --- |
| Design | `9dbfd28175d86b28f9a52340aa4939b4ed11db81` |
| Application lock SHA-256 | `9b9c90361392dd0af0f282834ad231011554f04a3e5ac2ab20eff734874563be` |
| VICT Mastra `0.4.0-rc.1-q4-007.1` archive SHA-256 | `9f75998297af4755bfa1abe567f198c7b0731dd304fca1c6c06163f480e03184` |
| Mastra Memory `1.28.2-q4-007.1` archive SHA-256 | `ed2e8db8e55c60afe1dd4eb3b93b3c5308f35d7accaeff939d488724339c0ea6` |
| Selected eight-file voice SHA-256 | `23adc723ab5a8d25dcc1371e2a70df248c4f6db1eb9c141df58f5c2ca8b77254` |
| Runtime | Node `22.23.5`, PostgreSQL `18.6`, Mastra Core `1.64.0`, `pg` `8.22.0` |

All 34 app tests passed. Svelte diagnostics reported zero errors and warnings. All 14 installed framework package trees matched their pinned archives. The activation check verified the exact eight-file voice, shared 448-byte operating rule and block equivalence. The published score reveal reproduced byte for byte. [Runner pins](runner-pins.json) · [Artifact checksums](SHA256SUMS)
