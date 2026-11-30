# Q4-017 independent verification

The independent run used application commit `701df71a52b26416f7e426c51bb864a1d3549121`, Node `22.23.5`, PostgreSQL `18.6`, and the installed Q4-007.1 adapter and memory archives. The recovery report includes the lockfile, archive, and runtime source hashes. These receipts retain the exact bytes from the independent runs.

| Receipt | SHA-256 |
| --- | --- |
| [Process interruption, scope and Forget](independent-recovery.json) | `6078ab1958a272a340ee4c29d17c58c148dcecb11e7222ed8b53a09efe0baefa` |
| [Fixed-side database fault](independent-observe-fault.json) | `3b3773019e9cdea2a8c31536735e1f7b103f374cce6751cd6c76de6c4c54b03b` |
| [Ordinary live and reopened receipt audit](independent-live-audit.json) | `e7673f0817ac3dd02e14a963823f69f98905b707629b8dac9e6bae8a0f41dad2` |
| [Explicit chat-only receipt audit](independent-chat-only-audit.json) | `3cd99708c7db1fcf1d065fb5b898222dcb70a4d05ad1f81c7f2ee41f2e847d7e` |

## Process interruption and owner controls

Run from the app root using the pinned Node runtime on `PATH`, the installed app archives, and the isolated fixture PostgreSQL listener. The database and the `replay` output directory must be fresh. Use another suffix for each repeat. The fixture launches and stops its own loopback hosts on ports `4354` and `4355`.

```powershell
$repro = Join-Path (Get-Location).Path '.local/q4-017-independent'
New-Item -ItemType Directory -Force $repro | Out-Null
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-017/independent-recovery.mjs `
  (Join-Path $repro 'replay') q4_014_q17_independent_replay 4354 4355 55443
```

The first host exited after the native prepare transaction committed, while the journal held one checkpoint and no publication. A new process waited for actual PostgreSQL job claim and lease expiry, then reconciled the same operation, checkpoint, authority, and input membership. It made zero new Observer calls. Room synthesis still needed its first model call and published once. A separate interruption after room synthesis reached its own committed checkpoint recovered with zero new model calls. Repeated dispatches returned zero work and preserved publication and execution receipt identities in both cases.

The fixtures supplied a 30-second scheduler window to the two deliberately interrupted hosts. The worker kept its 18-second lease and the normal SQL expiry path. The final replay used a deterministic model and the actual app, installed VICT stores, and PostgreSQL. Two earlier harness attempts exposed a missed instrumentation boundary and the default five-minute job claim. The recorded run uses an after-commit store hook and the 30-second fixture window.

The restarted app admitted the learned correction in a new conversation in the same room. A different room received no learned block and could not Forget the source. Owner Forget advanced authority, marked the source excluded in native inspection, suppressed it from fresh same-room context, and exposed the original text in the transcript. Restore rejected the outdated authority and the revision that depended on the excluded source.

## One-shot PostgreSQL fault

Start the deterministic fault fixture from the app root with a fresh `q4_014_q17_obs` database name. Run the regression in another terminal against the operator session created by this launch, then stop the fixture host. Replace the database and output paths on a repeat.

```powershell
$out = '.local/q4-017-independent/fault'
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-017/observe-launch.mjs `
  --database q4_014_q17_obsindependent_replay --port 4354 --auth-port 4355 --private-dir $out
```

```powershell
$out = '.local/q4-017-independent/fault'
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-017/observe-regression.mjs `
  fixed (Join-Path $out 'session.json') (Join-Path $out 'result.json')
```

The deterministic Observer fixture holds completion for 13 seconds. PostgreSQL backend `20268` logged the one-shot resource renewal delay at `2026-11-30 19:23:18.026 +08` and terminated that transaction at `19:23:23.035 +08`. The app recorded renewal retry with `HOSTED_DATABASE_UNAVAILABLE`, followed by recovery 119 ms later. The same delivery completed on its first attempt, with one Observer call, one prepared checkpoint, one native publication, one room publication, and no duplicate work. This controlled run establishes recovery from the injected transaction timeout. The exact historical SQL operation in Q4-016 remained unconfirmed.

## Read-only live audit

The audit reads the completed live-purpose report and the private fixture session and trace files for the original and reopened hosts. It opens the retained loopback database in a read-only transaction and issues no model requests. Use a fresh output path. The same script accepts the supplemental `chatOnly` report and checks the actual Desk item, revision, and Method job counts.

```powershell
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-017/independent-live-audit.mjs `
  $ordinaryReport $beforeSession $reopenedSession $privateAuditOutput
```

The original journey had two attempts on its first native job, with `MEMORY_WATCH_UNCONFIRMED` recorded before recovery. The other two learning jobs completed in one attempt. The ordinary evidence, short-lived request, and lasting redirection each had a completed native checkpoint and typed membership from the original user source. The one-off request produced zero room publications. The reopened host was a new process on the same database. The actual Z.AI request used GLM-5.3-Flash with the selected voice hash and exactly one corrected room block. The original and one-off purposes were absent from that block.

The first journey also created a working-agreements Desk item and an automatic Method item. Redirection saved revision 2 of the same working-agreements item using expected revision 1. The provider tool results and stored provenance agree. The reopened turn made zero Desk tool calls, body reads, or writes. Its pinned Desk context carried the existing Method body and the working-agreements item’s index entry. Approval and failed-row guidance also appeared in the Method. This receipt establishes durable learning and delivery of the corrected room block. The paired comparison measures its effect separately.

The supplemental journey set an explicit chat-only scope for each reply. All three learning jobs completed on their first deliveries. The restarted turn admitted exactly one revision-2 block. The audit verified zero Desk tool calls, items, revisions, Method jobs and Desk body reads across the four turns.
