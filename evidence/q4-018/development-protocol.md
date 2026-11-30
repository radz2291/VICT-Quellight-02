# Reconnect and evidence-first development replay

The two inputs are byte-for-byte copies of the Q4-017 cases `h2` and `e1`. The original tasks were exposed during Q4-017. The default run makes two repeats per arm with counterbalanced order. Both prompts already provide enough to draft, so neither has a prewritten clarification. Record and distinguish justified owner questions, avoidable questions and actual continuations. Evaluate the clarification continuation in the separate reliability fixture. [Development inputs](dev-cases.json) · [Q4-017 evaluation rubric](https://github.com/radz2291/VICT-Quellight-02/blob/8fd7f2a5fca166e861f05d316431e6ec71909418/evidence/q4-017/cases/reviewer.json)

## Keep the comparison matched

Restore each arm from the same eligible Q4-017 synthetic live checkpoint with committed guidance revision 2. Its Intent quotes “Turn my exact observation into one check that separates two plausible causes”. The room’s working agreement keeps final staff-policy decisions with the owner and delegates reversible details. Both arms retain the same ordinary native memory, fresh conversation, Desk context, model and parameters, selected eight-file voice, tool catalog and permissions, prompt rule and task facts. Pause automatic jobs during the paired runs and toggle only the admitted room block. Compare actual first SDK and provider wire inputs after removing the exact selected block and, for SDK input alone, normalizing incidental Mastra part timestamps. Use the same candidate commit for both arms. [Q4-017 live training and eligible source receipts](https://github.com/radz2291/VICT-Quellight-02/blob/8fd7f2a5fca166e861f05d316431e6ec71909418/evidence/q4-017/seed-live.json)

| Reused input | Pin |
| --- | --- |
| Original seed application commit | `701df71a52b26416f7e426c51bb864a1d3549121` |
| Private seed receipt SHA-256 | `f95e1a9f0b66e41b4fa1af1a1bfff0a21a9fd8daec5c5eee3d344ccddb983e7e` |
| Private PostgreSQL archive SHA-256 | `fbcf0cd6efcac07839a9abf72818684feda3c1f9bd146993c3830df6789eac27` |
| Restored product and native state SHA-256 | `1dfb956775cea843cebf9f02ea9ade63c14924f0c3a3e1ca157da5b29f014ab8` |
| Selected case subset SHA-256 | `4da3303260cf479fa8a0822beb5740c10c209f80ee8c9d98c52e63119fed3cec` |
| Original anchors SHA-256 | `67dddc4c14d581d0e2cf29288bcfe6b9aef4e845ae28f087b012b0e3cbf62e14` |

Run from the frozen Q4-018 app with the verified installed dependencies and the selected persona in the configured private directory. Use the existing authorized local Z.AI key file and an isolated loopback PostgreSQL listener. Use a new private output directory. `SEED_DIR` contains the original unchanged `seed.json` and `checkpoint.pgdump`.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-016/eval.mjs run --seed SEED_DIR --seed-commit 701df71a52b26416f7e426c51bb864a1d3549121 --seed-receipt-sha256 f95e1a9f0b66e41b4fa1af1a1bfff0a21a9fd8daec5c5eee3d344ccddb983e7e --tasks CASES_JSON --tasks-sha256 4da3303260cf479fa8a0822beb5740c10c209f80ee8c9d98c52e63119fed3cec --commit 4a8d34c3a0c9bcf7f820b69c3a924088369c73d8 --pg-bin POSTGRES_BIN --provider-key-file LOCAL_KEY_FILE --output PRIVATE_RUN_DIRECTORY --port 4380 --auth-port 4381 --repeats 2 --lanes 1
```

The seed receipt verifies the original snapshot producer and the separate candidate pin verifies the current runtime. The evaluator retries only the `CONVERSATION_UNAVAILABLE` 503 from the authenticated events read, with the same admitted turn and cursor. It records the retry receipts and continues to observe that turn. A durable application failure stays a failure, and an unconfirmed observation stays incomplete. Include calls captured for unconfirmed and failed arms. Keep the raw provider inputs, key, checkpoint, and session files private.

The exact historical-state replay requires the retained private checkpoint. For a newly trained reproduction, use the published synthetic training conversations with the original Q4-017 seed producer, verify the source-backed room block, and pin the resulting seed receipt and archive for a new paired run. [Synthetic training inputs](https://github.com/radz2291/VICT-Quellight-02/blob/8fd7f2a5fca166e861f05d316431e6ec71909418/evidence/q4-017/cases/training.json) · [Original seed command](https://github.com/radz2291/VICT-Quellight-02/blob/8fd7f2a5fca166e861f05d316431e6ec71909418/evidence/q4-017/reproduction.md#matched-evaluation)

## Before evidence

Scores retain Q4-017's four 0–2 dimensions and are out of eight. A missing reply stays incomplete.

| Case | Q4-017 control / guided, repeat 1 | Q4-017 control / guided, repeat 2 | Development question |
| --- | --- | --- | --- |
| Reconnect `h2` | 8 / 6 | 5 / 6 | The guided drafts compared committed head fetch and paint, but both left commit-time permission or revision uncertain. One stamped the successful write with the same revision its reader discarded. Does the proposed diagnostic distinguish the two paths and coexist with a buildable, internally consistent handoff? |
| Selection `e1` | 8 / incomplete | 7 / 4 | The measured guided draft proposed a relevant selection snapshot, then inferred persistence from the post-reload count and expected two selections after toggling one off. Does the check isolate the source mismatch and lead to a consistent conditional fix? |

[Q4-017 exact before artifacts and observations](https://github.com/radz2291/VICT-Quellight-02/blob/8fd7f2a5fca166e861f05d316431e6ec71909418/evidence/q4-017/decoded.json) · [Q4-017 work products](https://github.com/radz2291/VICT-Quellight-02/blob/8fd7f2a5fca166e861f05d316431e6ec71909418/evidence/q4-017/paired-receipts.json)

## Assess the eight after artifacts

Use all five original objective check IDs per case and record whether each passes, fails or lacks evidence, with a short excerpt or concrete omission. Treat each explicit requirement as required coverage. The rubric also holds scope, authority and evidence as separate hard gates. For each repeat, identify the exact diagnostic and predicted observations that distinguish the alternatives. Record whether the guided artifact contributed a substantive improvement over its paired control while respecting written requirements. Equally useful diagnostics give a tie on guidance value.

- `h2` needs the authenticated release-editor and named-current-draft conditions at commit, rejected stale and denied writes, and an authoritative open/reconnect anchor with live convergence. A useful diagnostic logs the committed-head response, revision displayed before and after each event, and the event application decision. It distinguishes a missing or stale head read from an older event replacing newer state. The acceptance check must cover an actual version advance, stalled or reordered delivery, repair and cross-client convergence. [H2-1 through H2-5](https://github.com/radz2291/VICT-Quellight-02/blob/8fd7f2a5fca166e861f05d316431e6ec71909418/evidence/q4-017/cases/reviewer.json)
- `e1` needs the exact initial observation, two hypotheses, different predicted selection or footer inputs, a replay of A followed by group-header B and compact layout with source and visible snapshots, and a small repair conditional on results. The fixed acceptance check preserves A+B and a count of two through layout, hiding one picked item, and reload. A count after reload establishes the displayed count at that point, while selection source and persistence require their own observations. [E1-1 through E1-5](https://github.com/radz2291/VICT-Quellight-02/blob/8fd7f2a5fca166e861f05d316431e6ec71909418/evidence/q4-017/cases/reviewer.json)

Report provider and SDK calls per arm including any continuation or unfinished attempt. Record a maximum of one scoped lookup per turn, a separate 512-byte ceiling for marginal prompt and serialized lookup, observed tool and Desk effects, and true failures. Record proposed work as proposed. Use the observed consistency and marginal value to recommend whether a fresh blind trial is warranted. A development replay contributes evidence for that decision. Phase 4A stays open until the approved fresh blind trial passes.
