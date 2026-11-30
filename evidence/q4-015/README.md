# Q4-015 · Live room-learning reliability

The application repair is pinned at `3a7347c086e2d6d8eff59026457808f62a541e54`, based on Q4-014 `5324890f661d7b4b466471d041bf2b303398249e`. This is an isolated local result using synthetic conversations, PostgreSQL and the authorized Z.AI Coding Plan GLM-5.3-Flash route. [Reproduction commands](reproduction.md)

## Two repairs and their evidence

**Incremental Observe.** The Q4-014 transport recorded two incremental HTTP 200 responses with completed SDK output. The durable native operation recorded each start and neither observer end outcome. Governed writes reported `outcome_unknown`. An installed replay fed the same synthetic output into the original Observer path, including a 16.8-second delay, and both initial and incremental operations reached `observer-completed`, `prepared` and `published`. The 28 November record identifies the durable boundary and lacks the low-level trigger.

The focused regression isolates a mechanism that can leave this state. A transient database error during renewal used to terminate renewal even while the same lease could still be extended. The app retries that specific failure once under the same holder and generation. Genuine fencing and a repeated error still propagate. The regression failed both cases on Q4-014 and passed both on the repair, independently replayed. The default Observer policy is retained.

**Foreground settlement.** The original Solo receipt recorded `VICT_TURN_STREAM_PERSISTENCE_FAILED` at sequence 3, a three-character fragment and a `CONTROL_UNAVAILABLE` cancel intent. PostgreSQL reported a transaction timeout during the run. The historical log lacks the terminating SQL statement. Two targeted PostgreSQL tests independently triggered the same app failure at ledger append and at transcript projection.

The repair reads the fenced sequence before repeating an ambiguous stream append. If the prior append committed, it checks the stored durable event bytes before accepting it. Projection reuses the existing compare-and-set update. Stop polling retries a transient database failure before cancelling. A queued connection can now wait six seconds for the single slot while a database transaction remains capped at five seconds. In the fixed tests both turns completed. Each stored one full fragment with six ordered events, used one model call, recorded zero cancels and replayed the same turn on an identical submit. The injected fault was a 4-second transaction cap with a one-shot 5.2-second query stall. These tests exercise recovery at the two scoped boundaries. [Baseline fault results](settlement-baseline.json) · [Repaired fault results](settlement-fixed.json) · [PostgreSQL transaction settings](https://www.postgresql.org/docs/18/runtime-config-client.html)

## Live journey

Two normal authenticated messages in a fresh synthetic room taught the Atlas handoff agreement and then corrected it to Lumen. The user kept approval and assigned Nadi wording review. Quellight needed to ask about one observed failed row before recommending a check. Each message settled on PostgreSQL and produced a distinct durable native Observe checkpoint. The room used immutable learned revisions linked to the literal originals.

The initial agreement published on the first delivery. Correction published on the second delivery after `MEMORY_WORK_UNCONFIRMED`. The scheduled wake reused the same completed synthesis receipt. There was no second Observe or room-learning provider request on that delivery. The immediate reason for the first publication attempt remained unclassified in the recorded delivery outcome.

The app process restarted against the same database. **More → Memory** showed revision 2, its current literal excerpts and the preview of revision 1. Reloading displayed the same evidence. The first fresh chat supplied no observation. Quellight asked about the failed row, left the validation line blank and used ambiguous first-person sign-off wording in a drafted handoff. The next fresh chat supplied a real observation from the synthetic case. Its reply proposed importing a header-only file and checking that it is rejected or produces zero records. It explicitly kept final approval with the requester and gave Nadi wording review. The actual wire included one revision-2 block, 321 UTF-8 bytes, with a 341-byte serialized lookup. The old conflicting terms were absent. [Browser checks](browser.json) · [Live replies, request metrics and receipts](live.json)

The next automatic job published revision 3 after that reply. It preserved the corrected approval and observation-first agreement. It replaced Understanding's room-purpose statement with the one header-only-row observation. This exposes a remaining distinction the learner needs to make between durable room scope and evidence for one task. The running review app shows revision 3. Revision 2 is available in Guidance history and was the one used by the successful fresh reply. [Post-reply state](after-fresh.json)

| Step | App reply settled | Guidance after settlement | Provider requests | Reported tokens |
| --- | ---: | ---: | ---: | ---: |
| Initial agreement | 11.762 s | 38.390 s | 3 | 18,183 |
| Ordinary correction | 11.813 s | 110.306 s | 3 | 21,066 |
| First fresh chat | 42.042 s | — | 1 | 12,672 |
| Grounded fresh chat | 23.663 s | — | 1 | 11,136 |

All eight measured requests returned HTTP 200 and reported usage. The correction's background time includes the scheduled wake. Each fresh step used one foreground call with zero provider retries. The independent live audit matched the settled turns and literal source IDs to the exact wire and checked the reopened browser evidence. Its three successful windows contain seven requests and 50,385 tokens. Normal memory jobs started asynchronously after the fresh replies and are accounted for separately up to the evidence cutoff. The 34 app tests passed, and Svelte reported zero errors and zero warnings. [Independent live audit](independent-live.json) · [All observed live usage](usage.json)

## Independent restart replay

An independent reviewer interrupted real local processes after governed synthesis settled and before prepare, after prepare and before publication, and after publication and before queue settlement. The deterministic fixtures waited for real claim expiry. All three reappeared as `HOST_INTERRUPTED`, then settled the same job, native checkpoint and synthesis attempt with one published revision and zero repeated model calls. The reviewer also verified ordinary correction, another room's empty admission, Forget excluding the original source, rejection of a stale restore, transcript retention and one foreground call in each scope probe. [Independent recovery replay](recovery.json)

## Exact inputs and limits

| Input | Pin |
| --- | --- |
| Design | `9dbfd28175d86b28f9a52340aa4939b4ed11db81` |
| Application lock SHA-256 | `9b9c90361392dd0af0f282834ad231011554f04a3e5ac2ab20eff734874563be` |
| VICT Mastra `0.4.0-rc.1-q4-007.1` archive SHA-256 | `9f75998297af4755bfa1abe567f198c7b0731dd304fca1c6c06163f480e03184` |
| Mastra Memory `1.28.2-q4-007.1` archive SHA-256 | `ed2e8db8e55c60afe1dd4eb3b93b3c5308f35d7accaeff939d488724339c0ea6` |
| Mastra Core, VICT runtime, VICT PostgreSQL store, `pg` | `1.64.0`, `0.4.0-rc.1`, `0.4.0-rc.1+vhost013`, `8.22.0` |
| Runtime and database | Node `22.23.5`, npm `11.21.2`, PostgreSQL `18.6` |
| Selected eight-file voice SHA-256 | `23adc723ab5a8d25dcc1371e2a70df248c4f6db1eb9c141df58f5c2ca8b77254` |

The archive checker verified all 14 digests and lockfile bindings. The activation check verified the voice byte for byte, one guidance block after response guidance and before Desk, equivalent non-room input, and preserved custom instructions.

An early development attempt was interrupted during synthesis by disk exhaustion and an isolated PostgreSQL crash. PostgreSQL recovered after byte-preserving local compression. An exploratory attempt then recovered a completed synthesis without repeating the model call, but the model had supplied only scope and approval and omitted the proposed working step. The exact final candidate used a fresh database and clearer ordinary wording for the same development case. This is one synthetic live reliability demonstration. The reserved blind evaluation and a production release remain separate.
