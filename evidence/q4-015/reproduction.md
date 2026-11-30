# Reproduce the Q4-015 checks

Use the installed app and loopback PostgreSQL 18.6 setup described in the [Q4-014 guide](../../docs/PHASE-4A-LOCAL.md). Use Node 22.23.5, the locked archives and the privately installed original persona. The commands below run from the app root. Choose an unused loopback port pair and a new fixture database for each independent run. For these examples the loopback PostgreSQL fixture listens on port `55443`.

## Live chat, learning, correction and reopen

Run the launcher in one terminal. Supply the path to the authorized development credential file.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-014/start.mjs --database q4_014_q15_reproduce --port 4330 --auth-port 4331 --private-dir PRIVATE_BEFORE --provider-key-file LOCAL_KEY_FILE
```

Run the two chat stages in another terminal. The runner uses the app's authenticated turn endpoint. It waits for native and product settlement, records model request timings and follows the scheduled wake path if a local retry comes due.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-015/live.mjs train PRIVATE_BEFORE/session.json PRIVATE_RESULT.json
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-015/live.mjs correct PRIVATE_BEFORE/session.json PRIVATE_RESULT.json
```

Stop the launcher after both stages finish. Start it again with the same database and a new capture directory. This gives the reopened process a fresh authentication and transport trace.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-014/start.mjs --database q4_014_q15_reproduce --port 4330 --auth-port 4331 --private-dir PRIVATE_AFTER --provider-key-file LOCAL_KEY_FILE
node scripts/q4-015/inspect.mjs PRIVATE_AFTER/session.json PRIVATE_RESULT.json PLAYWRIGHT_MODULE CHROME_EXECUTABLE PRIVATE_BROWSER.json
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-015/live.mjs fresh PRIVATE_AFTER/session.json PRIVATE_RESULT.json
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-015/recovery-live-audit.mjs PRIVATE_RESULT.json PRIVATE_BROWSER.json AUDIT_RESULT.json PRIVATE_BEFORE/session.json PRIVATE_AFTER/session.json
```

`PLAYWRIGHT_MODULE` is the absolute path to the installed Playwright `index.mjs`. `CHROME_EXECUTABLE` is the absolute browser executable path. The fixture account and its password are in the local candidate guide. The browser journey opens More → Memory, checks the excerpts and prior revision, and refreshes the conversation. The independent audit reads the fixture database and the live traces. Keep those traces in the private fixture directories because they include the exact speaking assembly.

## PostgreSQL failures and restart

The focused tests run against the installed public interfaces. The same tests distinguish the Q4-014 and repaired app implementations.

```text
node --preserve-symlinks --test tests/memory-renewal.test.mjs tests/turn-stream-persistence.test.mjs
```

The settlement regression uses an isolated deterministic launcher. Start one instance with a database whose name begins `q4_014_q15_settle`. Run against Q4-014 using `baseline` and against the repaired source using `fixed`. Use a separate empty fixture database for each checkout.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-014/start.mjs --database q4_014_q15_settle_fixed --port 4332 --auth-port 4333 --private-dir PRIVATE_SETTLE
node --preserve-symlinks scripts/q4-015/settlement-regression.mjs PRIVATE_SETTLE/session.json SETTLEMENT_RESULT.json fixed
```

The independent recovery runner starts and stops its own app instances using port `4336` and auth port `4337`. It waits for real claim expiry after process interruption, then replays recovery against the same fixture database.

```text
node --preserve-symlinks --experimental-import-meta-resolve scripts/q4-015/recovery.mjs PRIVATE_RECOVERY_RESULTS
```
