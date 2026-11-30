# Q4-018 · Foreground reply recovery and learned guidance

**Recommendation. Hold the fresh blind trial and keep 4A open.** The original-turn repair passed the controlled PostgreSQL fault, independent replay, preservation checks and the long live reply. All live pairs completed within the foreground resource limits. The learned guidance produced one substantive gain across four known-case pairs. It needs repeatable gains and stricter grounding in observed facts before the next blind trial.

The starting application is `701df71a52b26416f7e426c51bb864a1d3549121`. The foreground repair and shared conversation rule are at `9d7d094d4a3ca2b6656189a5b749550fa6f5b7c0`. The live reconnect fixture and known-case runner are frozen at `4a8d34c3a0c9bcf7f820b69c3a924088369c73d8`.

## Where the earlier replies stopped

Each affected turn reached the end of its Z.AI SDK output. The indexed turn and app row both lacked a durable terminal result at the last retained observation. E1 had a stream clock of 8, an app cursor of 7 and six persisted text fragments totaling 20 bytes. H1 and the B1 clarification retained only the start milestone. The earlier successful B1 reply settled 43.8 seconds after SDK completion. It gives a separate example of delayed, durable completion.

PostgreSQL session timeouts overlapped all three failed windows. The historical server log lacks statement attribution, and the old evaluator stopped its fixture on the first observation 503. The trace identifies the last durable boundaries and leaves the exact historical terminating statement open. PostgreSQL 18 documents that a transaction timeout terminates the session. [Read-only historical diagnosis](historical-turn-diagnosis.md) · [PostgreSQL 18 transaction timeout](https://www.postgresql.org/docs/18/runtime-config-client.html#GUC-TRANSACTION-TIMEOUT)

## Original-turn recovery

Indexed completion now recovers an ambiguous acknowledgement only from the exact original terminal receipt. A still-open turn can repeat the same fenced durable command on a transient storage error. A conflicting terminal result or a lost fence remains authoritative. App projection requires an indexed terminal outcome and guards the transcript and maintenance enqueue with the active product row. An abandoned nonterminal execution reconciles to failed or cancelled using the persisted Stop intent. Durable fragments remain available.

Authenticated result reads retry known transient storage failures with the same turn and cursor. The existing recovery view avoids a competing write-lock attempt on every active GET. A candidate returned by the view still needs the indexed recovery fence. Healthy reads, a temporary 503, a terminal outcome awaiting projection, and an interrupted reply retain distinct meanings.

The controlled PostgreSQL fixture waited 5.25 seconds at the installed indexed completion transaction, beyond its five-second transaction timeout. The log matched each injected wait to the fatal backend PID. On Q4-017 the single completed-write attempt was followed by an indexed failure, an interrupted app result and an observation 503. On Q4-018 the exact terminal command succeeded on its second attempt. Both runs retained the same synthetic text, made one deterministic SDK call, and reopened their original turn without regeneration. The fixture proves a terminal-write timeout failure. It leaves the earlier stream and projection gaps attributed only to their recorded boundaries. [Frozen baseline](foreground-fault-baseline.json) · [Repaired candidate](foreground-fault-fixed.json) · [Reproduction](reproduction.md)

The independent installed replay recovered an original reply through a correlation failure and lost terminal acknowledgement. It exhausted an authenticated read request's retry budget to produce a 503, then retrieved the same completed reply with a fresh client at the original cursor. A clarification completed at the indexed boundary before its delayed app projection and then settled. The same fixture verified a genuine stream failure, Stop with partial text, and idempotent exact replay. Four distinct messages entered the deterministic adapter four times. [Independent receipt](independent-replay.json) · [Independent reproduction](independent-reproduction.md)

The independent preservation run used the exact published Q4-017 checkpoint replay scripts with the Q4-018 installed application. Both recovered checkpoints published once. The native recovery invoked only the first required room synthesis, and the room-prepared recovery invoked no model. Room isolation, authority advancement, source exclusion with Forget, ineligible restore rejection and the readable original transcript passed. [Preservation receipt](independent-preservation.json)

The actual GLM-5.3-Flash proof disconnected the first observer after 59 persisted bytes at cursor 17. The SDK finished while observation was detached. A newly authenticated client resumed that same turn and obtained all 6,456 UTF-8 bytes across 1,709 fragments. The reconstructed stream, product transcript and SDK output matched byte for byte. Indexed settlement followed SDK completion by 19.254 seconds and the app projection followed 288 ms later. Exact POST replay returned the same terminal turn, and changed text with the same key was rejected. There was one foreground provider request. [Live receipt](live-reconnect.json) · [Reproduction](reproduction.md)

## Exposed development cases

The reconnect and evidence-first prompts are the exact previously exposed H2 and E1 cases. Each runs twice per arm against isolated copies of the Q4-017 checkpoint. Both arms share the same common rule, selected voice, model, tools and evidence. The rule asks for the observations a useful check predicts, repair conditional on those observations, a trusted actor and condition at commit for requested state changes, and the expected state through each action. Only the source-backed room block is toggled. [Development protocol](development-protocol.md)

All eight replies finished. Every matched pair restored the same checkpoint digest and matched its SDK and provider inputs after removing the exact room block and normalizing SDK timestamps. All authenticated event reads completed without a 503. Four control and four guided foreground SDK calls each corresponded to one provider request. The guided arm used one scoped read per turn and added 319 prompt bytes and 331 serialized lookup bytes. All three resource limits passed. The captures record zero prewritten clarifications, tool effects and Desk revisions. [Before artifacts](development-before.json) · [After artifacts](development-after.json) · [Input and resource metrics](development-metrics.json)

The provider recorded 83,789 total tokens for control and 72,807 for guided. The receipts include 0 and 19,520 cached prompt tokens respectively. Median local settlement was 183.8 seconds for control and 123.4 seconds for guided across four trials each. The local request order and cache conditions varied. Hosted latency and cost targets remain open. [Resource receipts](development-metrics.json)

The development review rated all eight exposed drafts against the same five required checks per case and the original scope, owner authority and evidence gates. The scores below are control and guided out of eight. [Reviewed checks and examples](development-review.json)

| Case | Repeat 1, control / guided | Repeat 2, control / guided | Mean guided gain |
| --- | ---: | ---: | ---: |
| Reconnect and reordered events | 6 / 8 | 6 / 6 | +1 |
| Selection mismatch and conditional repair | 4 / 5 | 5 / 5 | +0.5 |

The first guided reconnect draft specified which committed-head response arrived, when it was applied and what was displayed before and after each event. This made it possible to distinguish a missing or stale fetch from an older update replacing newer state. Both guided repeats also named the trusted actor and the revision condition at commit. The second repeat left missed-latest-update recovery incomplete, and its control already offered a useful event chronology.

Both guided selection drafts proposed measures that could distinguish two state sources. Both went beyond the owner's reported post-reload footer count by adding a checkmark observation or inferring what persisted. The controls also failed that evidence gate. The learned agreement is worth testing for a narrower behavior on future work. A useful check predicts distinct observable results and keeps the repair conditional on what the test actually shows.

## Runtime and artifact pins

| Input | Pinned value |
| --- | --- |
| Lockfile SHA-256 | `9b9c90361392dd0af0f282834ad231011554f04a3e5ac2ab20eff734874563be` |
| VICT Control `0.4.0-rc.1` archive | `2f42f94df4c2c72ba84e6ee0d9bb59eb3feee8e0766ea248f00e81afb1acb82a` |
| VICT Runtime `0.4.0-rc.1` archive | `e94ee682d7f57efbbc9722818f2ab6059ad6a9bb3f9c8229e73c24197b0abb3f` |
| VICT PostgreSQL `0.4.0-rc.1+vhost013` archive | `cbe8615cba56511f6d16b303be9ee9258db97f0ccb1c0a13e54ede0bde989210` |
| VICT Mastra `0.4.0-rc.1-q4-007.1` archive | `9f75998297af4755bfa1abe567f198c7b0731dd304fca1c6c06163f480e03184` |
| Mastra Memory `1.28.2-q4-007.1` archive | `ed2e8db8e55c60afe1dd4eb3b93b3c5308f35d7accaeff939d488724339c0ea6` |
| Eight-file voice | `23adc723ab5a8d25dcc1371e2a70df248c4f6db1eb9c141df58f5c2ca8b77254` |
| Runtime | Node `22.23.5`, PostgreSQL `18.6`, Mastra Core `1.64.0`, `pg` `8.22.0` |

All 37 app tests passed, Svelte reported zero errors and warnings, and all 14 installed package trees matched their pinned archives. The activation check confirmed the exact eight-file identity, one room block before Desk, and equivalent control input after its removal. The new 659-byte operating rule was common to both arms. [Runner pins](runner-pins.json) · [Artifact checksums](SHA256SUMS)
