# Reproduce the room-purpose checks

Use the loopback PostgreSQL 18.6 fixture, Node 22.23.5, the exact local archives and the privately installed eight persona files. [Local app setup](../../docs/PHASE-4A-LOCAL.md)

## Baseline and repair

Use two separate working trees. The baseline uses application source `3a7347c086e2d6d8eff59026457808f62a541e54`. Copy only `scripts/q4-016/purpose*.mjs` and `scripts/q4-014/fixture-model.mjs` from the frozen qualification tree to the baseline tree. The repair uses frozen source `5434c476eaf80134beb13eb57f93dbf11baa6528`. These scripts use recorded synthetic output to exercise the installed application, native Observe, scoped source selection and a real PostgreSQL publication. Use new databases matching the `q4_014_q16_purpose_` fixture prefix and reuse the ports sequentially.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/purpose-launch.mjs baseline --database q4_014_q16_purpose_repro_base --port 4342 --auth-port 4343 --private-dir BASE_PRIVATE
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/purpose.mjs baseline BASE_PRIVATE/session.json BASE_RESULT.json
```

Stop the baseline host after the check completes. Run the repair in the second tree.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/purpose-launch.mjs candidate --database q4_014_q16_purpose_repro_fixed --port 4342 --auth-port 4343 --private-dir FIXED_PRIVATE
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/purpose.mjs candidate FIXED_PRIVATE/session.json FIXED_RESULT.json
```

## Live development check

For the same synthetic scenario with the approved live provider, launch the frozen app directly. Supply the path to the private credential file. Retain the session and raw request capture in the private directory.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-014/start.mjs --database q4_014_q16_purpose_repro_live --port 4342 --auth-port 4343 --private-dir LIVE_PRIVATE --provider-key-file LOCAL_KEY_FILE
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/purpose.mjs candidate LIVE_PRIVATE/session.json LIVE_RESULT.json
```

The live runner captures the same-room receipt and the exact guidance block sent to Z.AI. The deterministic runner covers deliberately malformed proof and inspector care.

## Replay scoring from the captured synthetic results

The [case seal](cases/manifest.json) covers the original training, tasks and rubric. The scope clarification is a separate ordinary message. Use the [paired-run guide](../../scripts/q4-016/eval-README.md) for a new run. To replay the recorded score calculation, copy `blind-packet.json` and `packet-seal.json` to a working directory. In that directory put `paired-receipts.json` under the filename `paired-private.json` and `arm-key.json` under the filename `arm-key.private.json`. Then run `eval-review.mjs reveal` with the captured `blind-scores.json` and `score-lock.json`. The reveal checks the locked bytes and verified arm mapping against the original packet.
