# Foreground indexed settlement fault

The fixture admitted an ordinary authenticated turn and let the deterministic model stream finish once. The installed Mastra and VICT paths persisted the public fragments, native conversation content, `content.completed` and `response.completed`. The fault then reached the indexed terminal write through the installed fenced PostgreSQL port.

The fixture's trigger is confined to a fresh local `q4_014_q18_terminal_` database and the request key of its one admitted turn. It pauses the first open-to-completed update for 5.25 seconds against the app's pinned five-second transaction limit. The one-shot counter survives rollback. PostgreSQL logged the terminal update and the timeout on the same backend. The server's log names the condition, which PostgreSQL documents as SQLSTATE `25P04`. [PostgreSQL transaction timeout](https://www.postgresql.org/docs/18/runtime-config-client.html#GUC-TRANSACTION-TIMEOUT) · [PostgreSQL error codes](https://www.postgresql.org/docs/18/errcodes-appendix.html)

| Revision | Backend and FATAL time MYT | Completed write attempts | Authenticated event statuses | Final indexed and app states | Foreground SDK calls |
| --- | --- | ---: | --- | --- | ---: |
| Frozen Q4-017 `701df71a52b26416f7e426c51bb864a1d3549121` | 17904, 20:17:48.259 | 1 | 200 and 503 | `failed` and `interrupted` | 1 |
| Frozen Q4-018 `4a8d34c3a0c9bcf7f820b69c3a924088369c73d8` | 23188, 20:18:42.194 | 2 | 200 | `completed` and `settled` | 1 |

Both fixtures retained 95 bytes of matching SDK and application output and one native assistant message. The baseline's indexed fallback classified the turn as `VICT_TURN_FAILED` after the timeout, despite the preceding completed stream milestones. The repair let the second fenced attempt record completion and settle the app row. In both runs, a fresh authenticated client resumed the same turn, and replaying the exact admission key returned that turn ID. Each database held one conversation turn. The repaired receipt verifies the original full assistant reply after reconnect and replay. [Baseline receipt](foreground-fault-baseline.json) · [Fixed receipt](foreground-fault-fixed.json)

The controlled fault establishes a post-stream settlement failure and its repair. The three historical Q4-017 turns lacked completed stream and native witnesses. Their shared PostgreSQL log leaves the particular failed statements unassigned. [Historical diagnosis](historical-turn-diagnosis.md)

## Reproduce on a disposable local database

Use the installed packages, pinned private persona and isolated loopback PostgreSQL from the qualification guide. For baseline, check out the exact Q4-017 revision into a new worktree and copy only the two fixture scripts there from this review. For fixed, run against the frozen Q4-018 application and the same scripts. Pick a fresh database name with prefix `q4_014_q18_terminal_` and use dedicated loopback ports. Run one host at a time.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-018/foreground-fault-launch.mjs --database q4_014_q18_terminal_repro --port 4374 --auth-port 4375 --private-dir PRIVATE_CAPTURE
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-018/foreground-fault-probe.mjs fixed PRIVATE_CAPTURE/session.json LOCAL_POSTGRES_LOG NEW_REPORT_JSON
```

Use mode `baseline` with the older app. The default fixture PostgreSQL listener is port 55443. The probe adds its one-use test trigger only in the named synthetic database. It joins the log marker to the same backend's FATAL and excludes raw model and database logs from the report. Stop the fixture host when the probe completes. [Launcher](../../scripts/q4-018/foreground-fault-launch.mjs) · [Probe](../../scripts/q4-018/foreground-fault-probe.mjs)
