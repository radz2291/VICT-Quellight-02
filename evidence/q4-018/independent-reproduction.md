# Q4-018 independent installed replay

The replay runs the app and its installed VICT stores against a dedicated loopback PostgreSQL database. The models and auth are deterministic fixtures. The injected errors exercise the app's consumption of installed store ports. PostgreSQL still performs the underlying admission, stream, terminal and projection transactions.

The recorded run passed all four checks at application commit `9d7d094d4a3ca2b6656189a5b749550fa6f5b7c0` with Node 22.23.5 and PostgreSQL 18.6. Its receipt SHA-256 is `79a7c741b1b46a32608034913c91964df649858f35cba851e0992b82ecc07a95`. [Independent receipt](independent-replay.json)

Start a host from the application root with the pinned Node release and an unused database name. Keep the session and raw capture in a private directory.

```powershell
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-018/independent-launch.mjs `
  --database q4_014_q18_independent_replay --private-dir PRIVATE_FIXTURE `
  --port 4372 --auth-port 4373 --pg-port 55443
```

Run the replay against the resulting session from a separate terminal.

```powershell
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-018/independent-replay.mjs `
  PRIVATE_FIXTURE/session.json PRIVATE_FIXTURE/report.json
```

The first admitted turn asks one deterministic question. After model finish, one correlation write fails and one indexed terminal write commits with a deliberately lost acknowledgement. The replay verifies the saved terminal record and text, then exhausts the bounded retries for one authenticated event request. A different authenticated session retrieves the original reply at the same cursor. An unauthenticated read is rejected. An exact POST replay returns the original turn and altered text with the same key is rejected.

The clarification has its own ordinary turn in the same conversation. While its application projection is held, the indexed record is already completed and the running application row still has its committed fragments. Releasing the hold injects one projection write failure. The repaired app finishes the same turn. The replay checks both replies, transcript order, durable milestones, fragment hashes, and memory wake records.

A fixture stream failure reaches a public failed state and an interrupted application row. A separate stopped stream preserves the partial text and records the cancellation. Repeated Stop and exact POST replay retain the original durable result. The fixture verified one model call per original request and zero outbound provider requests.

## Observe, room scope and Forget preservation

The exact Q4-017 process interruption scripts passed again at frozen Q4-018 application commit `4a8d34c3a0c9bcf7f820b69c3a924088369c73d8`. The native-prepared recovery reused the committed Observer checkpoint and made one first-time room synthesis call. Room-prepared recovery made no model calls. Each published once, and duplicate dispatches did zero work. A fresh same-room chat received corrected guidance. A different room received no learned block and could not Forget the source. Owner Forget advanced authority, suppressed the excluded source from fresh model context, preserved the original transcript, and rejected restoration using stale authority or an ineligible source.

To repeat, copy only the two published Q4-017 scripts `independent-launch.mjs` and `independent-recovery.mjs` into `scripts/q4-017` in a fresh worktree of the pinned Q4-018 candidate. Match their bytes to the hashes in the receipt. The fixture requires a fresh local database with the Q4-017 prefix and serially uses one app and authentication port pair. [Published Q4-017 fixture procedure](https://github.com/radz2291/VICT-Quellight-02/blob/8fd7f2a5fca166e861f05d316431e6ec71909418/evidence/q4-017/independent-reproduction.md)

```powershell
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-017/independent-recovery.mjs `
  PRIVATE_FIXTURE q4_014_q17_independent_q18_replay 4372 4373 55443
```

The preservation receipt pins the tested application, the prior fixture source and the captured read-only observations. Its SHA-256 is `27d5cde1c204a8252da6f621a154e357ac6ab6e70be3daa2f4b01b170ff3a8ab`. [Preservation receipt](independent-preservation.json)
