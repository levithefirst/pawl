# NOTES

Working notes for judges and for us. Every number and hash here was printed
by a real run; the run each one comes from is named next to it.

## Facts about 6 Dec 2026 (from Fluid, per the post mortem)

Times are UTC. 12:42 UTC first drain; six pools drained between 12:42 and
12:47 UTC; 13:00 UTC alert; 13:22 UTC pools paused: 40 minutes after the
first drain. About $119.6K lost. The attack did not create any tokens.

Our replay is a replica of the bug TYPE. Our setup mints test LIAR to some
attacker accounts only because the replica's Short, Skim and Misdirected
modes need a real balance to move; that is our test setup, not a claim
about what the 6 Dec attacker did.

## Toolchain (verified 16 Dec 2026, 4:16 PM WAT)

| Tool | Version | How checked |
|---|---|---|
| Stellar CLI | 30.0.1 (f2a7b741) | `stellar --version` |
| soroban-sdk | =30.0.0 | `Cargo.toml`, `Cargo.lock` |
| Rust | 1.97.0, target `wasm32v1-none` | `rustc --version`, `rustup target list --installed` |
| @stellar/stellar-sdk | 17.4.0 (exact) | `package.json`, `package-lock.json` |
| Node | 22.23.5 (needs 22.12 or newer) | `node --version` |
| Testnet RPC | protocol 30 | `getNetwork` returned `protocolVersion: 30` |

## Decisions and where they differ from the brief

1. **Lie mode is per sending account.** `liar_token` reads the mode of the
   `from` address (with a token wide default). The brief says "an admin-set
   mode": it still is admin set, but per holder. Reason: 12 attacker
   accounts can then send in parallel without mode switches between them.
2. **The pools pay out real testnet XLM** through the native Stellar Asset
   Contract (coin_b). Only the incoming coin (LIAR) is a replica.
3. **Refusals have on chain hashes.** Simulation refuses a Pawl swap, so the
   RPC returns no footprint. `scripts/lib/doomed.ts` builds the footprint
   from two simulations that succeed (same attacker against the plain pool,
   honest user against the Pawl pool), swaps 32 byte ids, and sends. The
   network runs the Pawl pool's code and the transaction FAILS with
   `Error(Contract, #100)`. First proof: tx
   `2315aa1a5375d4a7972ebb7b494fb59e2d7c5a53c2ec717bac36704f16057891`
   (ledger 6282302, Horizon `successful: false`). So the 12 hash claim
   holds; the simulation only fallback was not needed.
4. **Attack 5 (repeat drain) is one transaction**: 20 phantom deposits of
   100 batched into one swap that claims 2,000. A Soroban transaction holds
   one operation, and the brief asks for 6 transactions per pool.
5. **Plain pool waves.** Attacks 1 to 4 are sent together, then 5, then 6,
   because the final sweep is sized to take what is left. Pawl attacks go
   all at once. Each row's reserve before and after for the plain pool comes
   from that transaction's own ledger entry changes (tx meta), so the order
   inside a ledger is exact.
6. **Dust.** The constant product curve never pays the last unit: the plain
   pool ends at 1 stroop (0.0000001 XLM). We print 99.9999999%, never 100%.
7. **Re-entrancy.** Soroban forbids a contract from being re-entered while it
   is on the call stack (`ContractReentryMode::Prohibited` by default in
   `soroban-env-host` 30.0.1, `src/host/frame.rs`). A lying coin cannot call
   back into the pool mid swap.
8. **Rollback.** A contract error fails the whole transaction and the host
   discards every state change, so a refused swap moves nothing. The tests
   assert pool state is identical before and after a refusal.
9. **SDK 17 XDR API.** stellar-sdk 17 generates XDR as classes with fields
   (`entry.credentials.type`, `scVal.error.contractCode`), not the accessor
   functions of older versions. Protocol 30 also adds
   `sorobanCredentialsAddressV2` and delegated credentials; we handle V1 and
   V2 and refuse delegated ones (not used here).
10. **RPC history window.** Testnet RPC keeps about 7 days of transactions
    (the RPC reported oldestLedger 6161308 when latestLedger was 6282267).
    `--verify` falls back to Horizon for status and ledger after that, and
    says so; the error code check needs RPC. A judge can always run setup and
    replay to get fresh hashes and verify those.
11. **Dropped transactions.** Testnet dropped one of 14 parallel
    transactions during an early setup run (NOT_FOUND after 60 s). Sends
    now bid 1,000 stroops inclusion fee and re-send the same signed
    envelope (same hash, cannot apply twice) if it is not seen in 12 s.

## Gate 0 (local smoke test): PASSED, 16 Dec 2026 about 4:22 PM WAT

```
cargo test --workspace
liar_modes.rs: test result: ok. 12 passed; 0 failed
pool_math:     test result: ok. 7 passed; 0 failed
```

Covers: phantom, short, skim and misdirected deposits drain `pool_plain` and
are refused by `pool_pawl` with `BalanceMismatch` and no state change;
`full_liar_fools_balance_check` (measured: the Pawl pool ACCEPTS a FullLiar
deposit and pays real XLM, because `balance()` agrees with the lie); honest
deposits pay the same in both pools.

`stellar contract build`: liar_token.wasm 10082 bytes, pool_pawl.wasm 9531
bytes, pool_plain.wasm 9243 bytes.

## Gate 1 (testnet replay): PASSED, 16 Dec 2026 about 4:36 PM WAT

Commands, in order: `npm run setup` (29.2 s, 29 setup transactions),
`npm run replay`, `npm run replay -- --verify`, `npm run reset` (7.0 s),
`npm run replay` (13.7 s), `npm run replay -- --verify`.

Contracts (from `data/deployments.json`):

- liar_token `CDQ3TU4RILKTVHNKS5WSW43YZ4YJ53SGRZ6J43QEWX7MMGJU4H4M4YDV`
- pool_plain `CDW6YNFA4LHZFKHXG6MOIXXXUXV2YZL54VEIME7GYH5IBBEN2I2FTHRZ`
- pool_pawl `CDPBRMJARETR2HVWN7TI5NVHWVY3E3OQPCXOBWKRZBIWPZTRXGEV3YEQ`
- XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`

Second replay (the one in `data/replay-results.json`, run at
2026-12-16T15:36:11Z, ledgers 6282343 to 6282346, 13.7 s). XLM amounts in
stroops:

| Pool | # | Result | Payout | XLM reserve before to after | Hash |
|---|---|---|---|---|---|
| plain | 1 | SUCCEEDED | 755698002 | 9093389107 to 8337691105 | 192206ef88c9fd7059bb0db41c33c30d69a97edac8e2cc0b830501a2a3a419e3 |
| plain | 2 | SUCCEEDED | 906610893 | 10000000000 to 9093389107 | 02705726901cb60b7cf93babe254e5c55a2132adbbbf1b7593542c9757c020e6 |
| plain | 3 | SUCCEEDED | 548332672 | 7698106737 to 7149774065 | 7ba0d44113bb60dfb0a5fb050dfb7a633dc670362bf5d3e503016d9420a09bdb |
| plain | 4 | SUCCEEDED | 639584368 | 8337691105 to 7698106737 | 57b7f246865560d9868f96aece1a45c460244731466625632dd66c952d473a9d |
| plain | 5 | SUCCEEDED | 4200544927 | 7149774065 to 2949229138 | 664eab9742bf0c08013658f4ee2af585ef50a0c866f6964125b29b685da920a6 |
| plain | 6 | SUCCEEDED | 2949229137 | 2949229138 to 1 | c3e4b21e974293a2860aeb61cbcba1fb6027c92dd3125aa9da414f0fa2bd3f34 |
| pawl | 1 | FAILED #100 | | 10000000000 to 10000000000 | 066bb10d0d0282e1268458cf9e3ad1c0b25cf73020b85c6fd9142240e8dc2f83 |
| pawl | 2 | FAILED #100 | | 10000000000 to 10000000000 | 1e75f90f4eaf16c086efd1fb0aaa85b2a03258ded77bfad4e3b5a3629178bb5e |
| pawl | 3 | FAILED #100 | | 10000000000 to 10000000000 | c7bb1ea5d51070b1a220f9df2393ae4794dd32b8d09aa22c76d17633bf9401ab |
| pawl | 4 | FAILED #100 | | 10000000000 to 10000000000 | 34147ea19855e82f835e58a17293abc607ea26f74776ba62579c09820c14540f |
| pawl | 5 | FAILED #100 | | 10000000000 to 10000000000 | 4d5eeaa58977785635a9894c96e4d7f0bef2bced3052e3480e4487d59020f927 |
| pawl | 6 | FAILED #100 | | 10000000000 to 10000000000 | d0f0fda8466460eeab3a90814e8c4ae89799c84b7d35f2f7121332468ff37ce8 |

(The table lists the plain rows by attack number; rows 2, 1, 4, 3 landed in
that order inside one ledger, which the reserve columns show.)

Printed Proof Line:

```
6 drain attempts replayed on testnet: the unguarded pool lost 99.9999999% of its test reserves, the guarded pool refused 6 of 6, 0 drained.
```

`npm run replay -- --verify`: `12 of 12 transactions match the file.`

## Not done yet (as of Gate 1)

- Edge case tests (amount 0, negative, above reserve, rounding, same coin,
  slippage), PayoutMismatch test, liar token unit tests, README snippet test.
- `pawl-check` CLI, demo server and page, recorded mode, CI workflow,
  AGENTS.md, README.
- Fresh clone run (`npm ci && npm run setup && npm run replay`) not yet
  repeated from a clean directory.
- THEME.md is referenced by the brief but is not in the repository.
