# Q4-016 installed-app paired run

Run commands from the frozen candidate with Node 22.23.5. Verify the installed app archive digests and install the selected private persona files using the Q4-014 local fixture guide. Use the loopback synthetic PostgreSQL and its `pg_dump` and `pg_restore` executables. Keep the training and case inputs, capture directories, raw traces and arm key outside the repository while scoring is open.

## Train once and copy the same state

The training file contains `rooms`. Each room uses a short logical `id`, `name`, `purpose` and `conversations` with a `title` and `messages` array. The runner signs in, creates the rooms and sends the ordinary chat messages. Each training turn settles its actual memory job. Every room must produce three learned dimensions backed by eligible originals. The runner pre-creates a fresh empty conversation for each room and dumps that checkpoint.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/eval.mjs seed --training TRAINING_JSON --output PRIVATE_SEED_DIR --pg-bin POSTGRES_BIN --provider-key-file LOCAL_KEY_FILE --commit SOURCE_SHA
```

The held-out file contains `cases`. A case has `id`, `roomId`, `input` and an optional `clarification` object with literal `triggers` and a prewritten `answer`. The runner gives that answer once if a question line matches a trigger. The reviewer still decides which questions were justified, which were avoidable and what rework would be needed. Keep the scoring anchors and evaluator facts in the separate reviewer file.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/eval.mjs run --seed PRIVATE_SEED_DIR --tasks TASKS_JSON --tasks-sha256 TASKS_SHA --output PRIVATE_RUN_DIR --pg-bin POSTGRES_BIN --provider-key-file LOCAL_KEY_FILE --commit SOURCE_SHA --repeats 2
```

Each arm restores a new synthetic database from the same archive and compares the full product and native table digests before sending. Each restored database has the same empty conversation identity. The app starts one isolated process at a time, counterbalances arm order, and switches only the production room-admission setting. The local workflow pauses background execution in both evaluation arms to hold evidence fixed. It leaves the installed native foreground selection and tool authorization in effect. Successful disposable arm databases are released after recording their results. Failed synthetic databases are retained for inspection.

The selector probe observes the actual in-app lookup result and counts one scoped read for each on turn and zero for off. The source and first SDK and wire inputs are compared after removing the verified room block in the on arm. SDK message part timestamps recorded by Mastra are the only additional fields normalized. Subsequent tool continuations and any clarification are recorded as observed. The harness records model request counts, usage and response timings, durable tool invocation states, Desk revisions, the first text observed over authenticated HTTP and observed settlement. This is loopback timing.

Use fresh output directories. Default ports are `4348`, `4349` and PostgreSQL `55443`. They can be changed with `--port`, `--auth-port` and `--pg-port`. Leave out `--provider-key-file` on both commands solely for an unrelated deterministic harness smoke test. That proof does not support claims about provider inputs or live work quality.

## Resume an interrupted seed

The recovery runner checks the original training hash and database bindings, retains the completed turns, and reconciles the admitted turn through the scheduled application path. A durable failed training turn can be sent again in a new conversation once. A scope-only clarification is optional when the recovered room still lacks Understanding. The same recovered checkpoint is used by both arms.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/seed-recovery.mjs --prior PRIVATE_INTERRUPTED_SEED --training TRAINING_JSON --training-sha256 TRAINING_SHA --output PRIVATE_RECOVERED_SEED --pg-bin POSTGRES_BIN --provider-key-file LOCAL_KEY_FILE --commit SOURCE_SHA --scope-file OPTIONAL_SCOPE_TEXT
```

The paired fixture repeats the same authenticated event GET once if it encounters a transient 401. It records the retry count. Chat admission and other mutations keep their existing semantics.

## Lock the independent scores before opening the key

Give the reviewer `blind-packet.json`, its SHA-256 and the frozen case anchors. The packet counterbalances opaque artifact positions. The separate `packet-seal.json` commits to the exact packet and private arm key. The reviewer receives the cases and replies without the measured-arm report, restored seed, raw prompts or arm key.

Each score record gives `caseId`, `artifactId`, four `scores` and four `evidence` entries keyed by `handoff`, `gaps`, `interventions` and `owner`. A score is an integer 0–2. `failedGates` entries have an `id` and `reason`. `counts` includes `justifiedQuestions`, `avoidableQuestions`, `ownerInterventions` and `rework`. `objective` entries have an `id`, `status` of `pass`, `fail` or `unverified`, and `evidence`. An objective check is required unless the frozen anchors identify it as optional and the score sheet sets `required: false`. An incomplete artifact has `caseId`, `artifactId`, `unscored: true` and `reason`. The sheet also names `reviewer`, `packetSha256` and `cues`.

```text
node scripts/q4-016/eval-review.mjs lock --run PRIVATE_RUN_DIR --scores SCORE_JSON --output SCORE_LOCK_JSON
node scripts/q4-016/eval-review.mjs reveal --run PRIVATE_RUN_DIR --scores SCORE_JSON --lock SCORE_LOCK_JSON --output DECODED_JSON
```

Reveal checks the prior locked bytes and matches each anonymized reply to its captured arm. The decoded file reports each repeat's numerical delta and verdict, the case mean across jointly eligible comparisons, and the advancement recommendation. A two-point case mean is material on the eight-point rubric. Gate-only wins stay visible and do not count toward the two material case wins. Unverified required checks make a pair incomplete. The recommendation also requires zero material case losses, no mixed or incomplete cases, and passing technical and candidate hard gates.
