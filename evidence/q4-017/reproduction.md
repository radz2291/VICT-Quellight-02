# Run the Q4-017 qualification

Use Node 22.23.5 and the pinned archives with isolated loopback PostgreSQL 18.6. Install the eight verified persona files privately as described in the local app guide. Use the approved Z.AI development credential by passing its local file path. Keep the PostgreSQL dump, session file and raw provider captures in the private fixture directory. [Local app setup](../../docs/PHASE-4A-LOCAL.md)

## Live learning and reopen

Launch one fixture in an empty `q4_014_q17_purpose_` database. The ordinary chat runner establishes the three dimensions, submits a one-off observation and redirects the learned room purpose. It checks the durable native checkpoints and literal sources from those turns.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-014/start.mjs --database q4_014_q17_purpose_repro --port 4350 --auth-port 4351 --private-dir PRIVATE_BEFORE --provider-key-file LOCAL_KEY_FILE
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/purpose.mjs before-restart PRIVATE_BEFORE/session.json LIVE_RESULT.json
```

Wait for `awaitingRestart: true`, stop that fixture process, and launch with the same database and a fresh capture directory. The reopened run signs in, verifies the persisted source-linked guidance and sends a new same-room chat through the approved model.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-014/start.mjs --database q4_014_q17_purpose_repro --port 4350 --auth-port 4351 --private-dir PRIVATE_AFTER --provider-key-file LOCAL_KEY_FILE
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/purpose.mjs reopened PRIVATE_AFTER/session.json LIVE_RESULT.json
```

For the explicit chat-only qualification, use a fresh database and append `--chat-only` to both `purpose.mjs` commands. This adds the same Desk restriction to every synthetic turn and checks the durable Desk item and revision counts after each stage. The independent read-only audit verifies the selected context and tool receipts. [Independent procedures](independent-reproduction.md)

## Inject one PostgreSQL renewal timeout

Use a new `q4_014_q17_obs` fixture database. The regression injects a delay into one native resource-lease renewal and uses the real PostgreSQL transaction timeout. The transport is synthetic for this fault test. Run it from the repaired application with mode `fixed`. To reproduce the original failure, run from an isolated checkout of `5434c476eaf80134beb13eb57f93dbf11baa6528` with these two fixture scripts copied from the review commit and mode `baseline`.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-017/observe-launch.mjs --database q4_014_q17_obsfixed --port 4352 --auth-port 4353 --private-dir PRIVATE_FAULT
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-017/observe-regression.mjs fixed PRIVATE_FAULT/session.json FAULT_RESULT.json
```

## Matched evaluation

Run from a detached checkout of `701df71a52b26416f7e426c51bb864a1d3549121` with the verified install and private identity. Use the published synthetic inputs from this evidence directory. The existing evaluator trains one live room, snapshots its source-backed checkpoint and runs two counterbalanced repeats across four cases. Each matched pair restores that one state in two isolated databases. Both arms of each pair run on the same lane. The app and authentication ports in lane 2 are each two higher than the lane 1 ports. [Frozen synthetic inputs](cases/manifest.json)

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/eval.mjs seed --training TRAINING_JSON --output PRIVATE_SEED --pg-bin POSTGRES_BIN --port 4360 --auth-port 4361 --provider-key-file LOCAL_KEY_FILE --commit 701df71a52b26416f7e426c51bb864a1d3549121
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/eval.mjs run --seed PRIVATE_SEED --tasks HELDOUT_JSON --tasks-sha256 8e45f6ff45bd510841797a436e0f588a7c5800de70ea256cb177b702df2f4b70 --output PRIVATE_RUN --pg-bin POSTGRES_BIN --port 4360 --auth-port 4361 --provider-key-file LOCAL_KEY_FILE --commit 701df71a52b26416f7e426c51bb864a1d3549121 --lanes 2 --repeats 2
```

Give the independent reviewer the blind packet and `cases/reviewer.json`. Use `eval-review.mjs` to record the score lock before revealing the matching arm key. [Paired runner and score lock](../../scripts/q4-016/eval-README.md)

To replay the published score reveal, put `blind-packet.json` and `packet-seal.json` in a temporary run directory. Copy `paired-receipts.json` as `paired-private.json` and `arm-key.json` as `arm-key.private.json` in that directory. Use the published `blind-scores.json` and `score-lock.json` to rerun `eval-review.mjs reveal`. The resulting decoded JSON matches the published report byte for byte.
