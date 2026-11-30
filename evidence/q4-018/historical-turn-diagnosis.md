# Q4-017 unfinished foreground turns

This audit inspected the three retained synthetic databases and the corresponding local SDK and wire captures from frozen application `701df71a52b26416f7e426c51bb864a1d3549121`. It read the indexed VICT turn and stream records, the app projection under the same turn ID, and the native Mastra messages for the same conversation and actor. The audit issued zero provider calls and zero database writes. [Per-turn receipts](historical-turn-trace.json)

| Case and stage | SDK finish MYT | SDK text bytes | Indexed stream clock | Published sequence | Committed public text | Authenticated read |
| --- | --- | ---: | ---: | ---: | --- | --- |
| E1 initial, guided | 19:33:48.486 | 5,542 | 8 | 7 | Six fragments, 20 bytes matching the SDK prefix | 503, after sequence 3 |
| H1 initial, control | 19:42:53.128 | 4,910 | 1 | 1 | Zero fragments | 503, after sequence 1 |
| B1 clarification, guided | 19:47:35.926 | 4,833 | 1 | 1 | Zero fragments | 503, after sequence 1 |

All three wire requests returned 200 and the fixture recorded the SDK finish. Each indexed turn was still running, its only durable stream milestone was `response.started`, and its app row stayed running with a null terminal-text field. Each exact user input and SDK assistant result had zero matching native message witnesses in the scoped thread. The earlier B1 reply proves that the same thread's native storage and public projection were working for the initial turn. Its SDK finished at 19:45:50.160, followed by a native-content milestone, indexed completion at 19:46:33.911 and app settlement at 19:46:33.930. The projected 4,912-byte reply and one native assistant message both matched the SDK result. That reply completed durably about 43.8 seconds after SDK finish.

E1's one-step gap locates the last durable advance on the indexed-stream side of the projection boundary. Sequence 8 advanced the clock without adding a durable milestone. The app's sequence-7 watermark and the six retained fragments identify how much public text actually reached the app. The clock alone cannot identify the unmatched event's contents or the unsuccessful statement. For H1 and B1 continuation, the stream and app ended at the same startup milestone. Those witnesses locate the loss before any committed text projection, with no further persisted boundary to distinguish the underlying paths.

The shared PostgreSQL log records a transaction timeout during E1 and H1 and an idle-in-transaction timeout during the B1 continuation. Those entries precede the respective SDK finishes by 2.762, 19.286 and 44.034 seconds. The log supplies timestamps and backend PIDs. Database, authenticated request and statement identities are absent. Concurrent fixtures used the same PostgreSQL listener, so these entries establish timing correlation.

The HTTP route maps unclassified errors from opening owner access, reading events or closing its database handle to `CONVERSATION_UNAVAILABLE`. The Q4-017 evaluation read aborted on the first 503 and closed that fixture host in its `finally` block. The retained databases therefore record where the turns stopped under that run policy. They cannot establish whether the live host would have completed the same turns after the read recovered. All three were eligible for the existing fenced conversation recovery when audited after lease expiry. Eligibility is the scheduler's signal to attempt reconciliation. [Frozen evaluator](../../scripts/q4-016/eval.mjs)

## Distinguishing the paths under an injected fault

Keep the fixture host alive after an event-read failure and reconnect with the same turn ID and last confirmed cursor. Record the provider request count, stream and app watermarks, native assistant witness, indexed terminal state and authenticated transcript. Place a controlled fault between the indexed stream append and application publication to discriminate E1's retained boundary from an isolated read outage. Place a separate fault at terminal settlement with a known commit receipt to test a completed turn awaiting projection. In a failure with only a committed prefix and no terminal completion evidence, verify truthful interruption under the existing fence and preserved Stop intent.

In the frozen source, the installed turn service's fallback after failed terminal writes may return the current indexed record while it is still open. The app's normal completion branch calls the projector on that outcome. This source path is a reason to test a terminal-state guard independently of historical attribution. The historical snapshots contain no terminal evidence from which to reconstruct finished text. [Frozen retry helper](../../src/lib/server/conversation/stream-persistence.ts)

## Repeat the historical read-only audit

Run from the app root with its pinned installed packages and the local retained Q4-017 synthetic databases. Set `PREVIOUS_RUN` to the private Q4-017 evaluator output directory and `POSTGRES_LOG` to the shared local fixture PostgreSQL log. Use a new report path.

```text
node --preserve-symlinks scripts/q4-018/trace-historical.mjs PREVIOUS_RUN POSTGRES_LOG NEW_REPORT_JSON
```

The script accepts the three failed synthetic aliases recorded in the original paired report and opens fixed loopback connections. It reads each database in a repeatable read-only transaction. The published receipt contains timestamps, counts and digests. Its inputs include private fixture sessions and raw captures, which stay local. [Audit script](../../scripts/q4-018/trace-historical.mjs)
