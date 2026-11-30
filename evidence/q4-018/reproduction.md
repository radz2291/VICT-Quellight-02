# Run the Q4-018 qualification

Use Node `22.23.5`, loopback PostgreSQL `18.6`, the installed pinned app archives and the nine verified private persona files. The eight movements form the conversation identity. Keep fixture sessions, database dumps and raw model traces private. [App setup](../../docs/PHASE-4A-LOCAL.md)

## Live long reply

Launch the frozen app in a fresh synthetic `q4_014_q18_live_` database using the existing Z.AI development credential. The runner pauses maintenance for this foreground probe. The independent preservation checks exercise background work separately.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-014/start.mjs --database q4_014_q18_live_repro --port 4370 --auth-port 4371 --private-dir PRIVATE_FIXTURE --provider-key-file LOCAL_KEY_FILE
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-018/live-reconnect.mjs PRIVATE_FIXTURE/session.json LIVE_RESULT.json
```

The runner waits for saved text and stops observing while the reply remains open. It waits on the actual provider capture, then uses a second authenticated client to continue at the last saved cursor. It checks the run status, complete text, transcript, exact replay, changed-input rejection and the one actual request before emitting the sanitized receipt.

## Read-only history, installed replays and development cases

- Use the retained synthetic Q4-017 captures only to rerun the [historical diagnosis](historical-turn-diagnosis.md).
- Reproduce the genuine PostgreSQL timeout during the original turn's indexed terminal write on the baseline and repaired candidates. [Controlled database fault](foreground-fault-reproduction.md)
- Reproduce the independent lost acknowledgement, authenticated read disruption, clarification projection delay, failure and Stop in a fresh synthetic database. [Independent procedure](independent-reproduction.md)
- Use the same independent procedure to replay both previously qualified Observe checkpoints, room authority and Forget.
- Restore the exact Q4-017 seed separately for each guided and control arm. Use the frozen case subset, current caller pin and original checkpoint receipt. [Known-case protocol](development-protocol.md)
