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

Note: the Gate 1 contracts and hashes above are from the first deployment.
They were replaced in Gate 2 (see below) after `pool_pawl` changed.

## Gate 2 (tests, checker, demo, CI): PASSED, 16 Dec 2026 about 5:10 PM WAT

### Redeploy

`pool_pawl` changed (the guard snippet is now exactly 5 lines, with the
commit call inside the markers), so `npm run setup` redeployed everything
(37.8 s, 39 transactions). Current contracts (`data/deployments.json`):

- liar_token `CCRDNYWYFFGYJNAOYRVZQH7LNNNGRFQ7HSSDCP4XST3KX6F7ISFVDCCR`
- pool_plain `CBYMYZDKV62CYCXSLIJMOLITYCDRXP5CKAAJXDGKUJYWNBMT76LNFIAV`
- pool_pawl `CCLC36H3ZMNSBF5K3LJBG2BAX3N2GNF2F6NAKM2BCLK77YS5KETD6CH4`
- pawl_probe `CAPYAPWZRDBDIRE4TFS2DUS43RG5X7URFLJ7GQCBANJEIHZAI7IO6IQQ`
- checker fixtures: Honest `CCU2APH6Q4QEVXTHISBBHVBFBRN6KCEWFKZKTYVRLQJXXJUZ4VLZG23Q`,
  PhantomTransfer `CAVSLOUN7SDF4OFIW2YDXVV7N6SGIYFM5737WXV44LST4K6VD7H76FI5`,
  ShortTransfer `CBCWGFCJPK5BQVR65E7MKUEL6GWQDXT5DHDQIH27KPV3T4VCFBBYTU3E`,
  FullLiar `CC3W2ZADFUPHWOOYJTQ2VC7NHRLWVIO4FTAZJEBEKDUSOCUUGKYIXUQX`

### Recorded run (`data/replay-results.json`)

Run at 2026-12-16T15:52:01Z, ledgers 6282533 to 6282536, 14.6 s. Verified
by `npm run replay -- --verify` at 15:52:16Z: `12 of 12 transactions match
the file.` (`data/replay-verify.json`).

| Pool | # | Result | Payout (stroops) | Ledger | Hash |
|---|---|---|---|---|---|
| plain | 1 | SUCCEEDED | 906610893 | 6282534 | 8c197adfbc44d42fe380aa68c5dc060146ff17041d4107373556ab0ff8cc73e9 |
| plain | 2 | SUCCEEDED | 755698002 | 6282534 | 983efbb5027898f52f251e67d7fd8a97f27458067d9d4bb6e6674cd514980b06 |
| plain | 3 | SUCCEEDED | 548332672 | 6282534 | dd975bac470c50548061f68712ac696f8f2bda345bf9f0436b69d9344b1353f3 |
| plain | 4 | SUCCEEDED | 639584368 | 6282534 | 0751143cee8e53878343db95cb6cd946b4e3af8038c30c3ff56c3f556f4581ca |
| plain | 5 | SUCCEEDED | 4200544927 | 6282535 | 3db892316ac83effd2074d4eebc26fa3e1060b3db78e04ced137da4a9a8b5951 |
| plain | 6 | SUCCEEDED | 2949229137 | 6282536 | 4cec8e8b5d39e77c5faf8c17df7c0396582eb2d373dcc6b446b906c2fe04c3ed |
| pawl | 1 | FAILED #100 | | 6282534 | 15bda5a528cb65b344e6301a41f955eaaaee907fec7780a25276377684397792 |
| pawl | 2 | FAILED #100 | | 6282534 | 1f70ebfc56bf17d061a8736e5a0e10645850e6d514568cb647a1077f02fee817 |
| pawl | 3 | FAILED #100 | | 6282534 | 2b93f81161c8fced030e6662b247c2eb3683c676312a812d6af4597ce3954387 |
| pawl | 4 | FAILED #100 | | 6282534 | 6163644cda088f2f34d299afeedb10f235bc311fe925ffc52c3936226167a6a3 |
| pawl | 5 | FAILED #100 | | 6282534 | 29f62107c7935d2f59bed8c3a11d1255a88fa82e7d2490664b57d67ea08bf2a9 |
| pawl | 6 | FAILED #100 | | 6282534 | 9e471971ab76ad3da246a500c1d57f1963fd0a2d0da27a2354ded4817a31b137 |

Plain pool XLM 10000000000 to 1 stroops. Pawl pool 10000000000 to
10000000000. Proof Line as printed:

```
6 drain attempts replayed on testnet: the unguarded pool lost 99.9999999% of its test reserves, the guarded pool refused 6 of 6, 0 drained.
```

### Tests

`npm run test:rust`: pool_math 7, liar_modes 12, edge_cases 13,
liar_token 10, probe 4, readme_snippet 2 (48 passed, 0 failed).
The README snippet test skips its README half until README.md exists.
`npm run test:js`: 15 passed, 0 failed. `npm run typecheck`: clean.

### pawl-check verdicts (real output in `data/pawl-check-results.txt`)

| Coin | Verdict | Exit | Detail |
|---|---|---|---|
| Honest fixture | PASS | 0 | matched on all 3 probes |
| PhantomTransfer fixture | SUSPECT | 2 | mismatch on 3 of 3 probes |
| ShortTransfer fixture | SUSPECT | 2 | mismatch on 2 of 3 (the 1 stroop probe matched, as designed) |
| FullLiar fixture | SUSPECT | 2 | sender side only: sender down 0, receiver up the full amount |
| LIAR (attack coin) | PASS | 0 | probe holder was the admin, whose mode is Honest: a probe cannot see a per holder lie |
| XLM SAC | PASS | 0 | built into the protocol |

The FullLiar row shows the checker catches FullLiar through the sender's
balance, but the Pawl pool's guard does not (the pool only measures its own
side). The LIAR row shows why the checker is a screen, not proof.

### Demo page

Live (`npm run demo`, 127.0.0.1:8787) and recorded (`npm run demo:recorded`,
static, port 4173). Playwright pressed the run button with Enter at 390x844
and 1280x900, light and dark. Final screenshots (after the layout shift fix)
in `docs/screenshots/`:

| Run | Mode | Seconds | CLS | Overflow | Console errors |
|---|---|---|---|---|---|
| 390 light | live | 15.6 | 0.0005 | no | 0 |
| 390 dark | live | 14.4 | 0.0005 | no | 0 |
| 1280 light | live | 13.5 | 0.0084 | no | 0 |
| 1280 dark | live | 14.4 | 0.0037 | no | 0 |
| 390 light | recorded | 17.2 | 0.0005 | no | 0 |
| 390 dark | recorded | 17.2 | 0.0005 | no | 0 |
| 1280 light | recorded | 17.2 | 0.0074 | no | 0 |
| 1280 dark | recorded | 17.2 | 0.0039 | no | 0 |

Eight live runs in a row across the two screenshot passes, each auto reset
by the server. Every live run printed the same Proof Line. The remaining
CLS comes from the attack log rows appearing during a run. Build size:
index.html 8.96 kB, CSS 8.95 kB, JS 32.56 kB (fonts excluded).

### Fresh clone

`git clone` into an empty directory, then `npm ci && npm run setup && npm
run replay` (1 min 35 s in total, including the contract build): new keys,
new contracts, 6 of 6 refused, the same Proof Line. `npm run replay --
--verify` there: `12 of 12 transactions match the file.`

### CI

`.github/workflows/ci.yml`: dash check, Rust 1.97.0 with wasm32v1-none,
Stellar CLI 30.0.1 (sha256 pinned), `npm ci`, contract build, Rust tests,
typecheck, JS tests, page build. All steps also run locally and pass.

## Not done yet (as of Gate 2)

- README.md (held back on request).
- A contrast re-check of the final colours with a tool (THEME.md tokens are
  used as given).

## Round 1 fixes (Gate 3), 16 Dec 2026 from 6:22 PM WAT

### Why the pool needs no re-entrancy lock

A lying coin's `transfer` runs inside the pool's `swap`. On Ethereum it could
call back into the pool before `swap` finishes. On Soroban it cannot: the
host refuses to call a contract that is already on the call stack.

- Verified source, Stellar: "What's a surefire way to prevent re-entrancy
  attacks? Don't allow contract re-entry, which is what Soroban does!"
  https://stellar.org/blog/developers/sorobans-technical-design-decisions-learnings-from-ethereum
  (read on 16 Dec 2026).
- Verified in code: `soroban-env-host` 30.0.1, `src/host.rs`, both `call` and
  `try_call` pass `CallParams::default_external_call()`, which sets
  `ContractReentryMode::Prohibited` (`src/host/frame.rs`). The only other
  mode in use is `SelfAllowed`, for the built in account contract's
  `__check_auth`. Contract code has no way to turn re-entry on.

So `pool_pawl` takes no lock. If a later protocol lets contracts opt in to
re-entry, this needs a second look.

### Keeping contracts alive (M2)

Pools and LIAR already extended their instance TTL to 30 days on every swap
and transfer (`pool_core::config` and `liar_token::bump_instance`). The probe
now does too, but `pawl-check` only simulates it, and a simulated extension
is not saved, so the probe relies on `npm run extend`.

`npm run extend` (one ExtendFootprintTTL transaction, read only footprint of
every entry that exists), run 16 Dec 2026 after the attack 7 redeploy:

```
Network max entry TTL: 3110400 ledgers. Extending 42 entries by up to 3110399 ledgers (latest ledger 6283713).
ExtendFootprintTTL SUCCESS in ledger 6283714: https://stellar.expert/explorer/testnet/tx/fe418bec56a7e589f5a6e29dfc26bd8ed13d4405698a359de63e65085ad16974

New expiry (estimated at 5 s per ledger from ledger 6283714):
  instance liar_token, pool_plain, pool_pawl, pawl_probe, XLM asset contract,
  the 4 checker fixtures, the 4 WASM code entries, and 29 LIAR storage
  entries (balances and lie modes): all ledger 9394113, about 2027-06-14
```

(The full per entry list printed 42 lines, all with ledger 9394113.) 13
storage keys did not exist (for example lie modes of accounts that never had
one set) and were skipped. Testnet itself is reset by SDF from time to time;
after a reset, or if anything expires, `npm run setup` deploys fresh
replicas.

### Attack 7, the negative transfer (M1)

The plain pool replica prices from the size of the claim
(`amount_in.unsigned_abs()`). That sign slip is my choice for the replica of
the bug type; it is not quoted from any real pool's code. The LIAR coin in
`NegativeTransfer` mode treats a negative transfer as nothing to do and reports
success. `pool_pawl` refuses the claim in the guard before the coin is called
(`NonPositiveAmount`, code 103).

Replay of 16 Dec 2026 17:28:03 UTC, ledgers 6283685 to 6283689, 17.7 s:
attack 7 drained 639584368 stroops from the plain pool
(949919efbc5c1a3ddfd4db301bbb787ecc1ed1498a0c999c5ce0e379ec468182) and was
refused by the Pawl pool with error #103
(e90d2030b99c2498fd3e12bafde99be6fed3a56a6a185bdcc269240d900b77e5).
`npm run replay -- --verify`: 14 of 14 transactions match the file.

### Receiver side check (M1.5)

`checked_transfer_out_received` adds +103,245 CPU instructions and +19,033
memory bytes over `checked_transfer_out` on the host cost model (test
`receiver_check_cost`). That is under a tenth of the guard's whole cost, so
`pool_pawl` uses it. The testnet cost in `docs/COST.md` includes it.

### Guard cost (M5.1)

`npm run cost` (testnet simulation, ledger 6283799): +1,113,532 CPU
instructions (+68.7%), +579 stroops minimum resource fee (+3.1%), one more
ledger entry read, the same bytes read and written. The RPC reports no memory,
so the Rust test `guard_cost_on_an_honest_swap` measures it on the host model
with the real WASM builds: +229,061 bytes (+9.3%), and +1,093,438 CPU, within
2% of testnet. Table in `docs/COST.md`.

### examples/ patch on Soroswap core (M5.3)

Soroswap core is Apache 2.0, so a patch is allowed. Pinned at
2adfed2e30cdc37a9d783509be3f89c84b7a1186. Its pair already derives the input
amount from its own balances and refuses negative amounts, so the patch only
adds the payout and receiver check on the outgoing transfer. No vulnerability
claim is made.

Blocker (15 minute rule): the patch is not compiled. Soroswap's token contract,
which the pair imports as WASM, fails to build on Rust 1.97.0 in its locked
`ethnum 1.5.0` (`error[E0512]: cannot transmute between types of different
sizes`). `cargo update -p ethnum` found no newer compatible version. Building
it would need the older toolchain Soroswap used. The patch applies cleanly
(`git apply --check`).

Resolved in round 2: Rust 1.76.0 with `wasm32-unknown-unknown`, pinned in
`examples/soroswap-pair/rust-toolchain.toml` only, builds it. See round 2 below.

## Round 2 fixes (Gate 4), 16 Dec 2026

### Soroswap example (G4.2.1)

`examples/soroswap-pair/run.sh` clones Soroswap core at the pinned commit,
applies the patch, builds token, pair and factory WASM (the pair tests import
all three), then runs `cargo test` in the pair. From a fresh clone it took
2 min 25 s: 51 passed (47 Soroswap, 4 Pawl), rustc 1.76.0. ShortTransfer and
NegativeTransfer coins are refused by the pair's own balance design
(`SwapKConstantNotMet`, `SwapInsufficientInputAmount`), not by the patch; the
patch's receiver check refuses a coin that burns the payout on arrival (120).
The root workspace excludes `examples` so the nested crates are not members.
Own CI job `soroswap-example`.

### Known limit on testnet (G4.3.1)

A FullLiar swap succeeds against the Pawl pool, which is the point, but it also
leaves a phantom `balance()` entry, so `pool_core::reseed` would hand back a
balance that does not exist. Decisions:

- A separate copy of `pool_pawl` (source account LIMIT) takes the FullLiar
  swap, so the main Pawl pool and the 7 attacks are untouched.
- `liar_token` gets an admin-only `clear_phantom(id)`; `npm run reset` calls it
  for the copy before re-seeding. Tests:
  `clear_phantom_removes_the_full_liar_inflation` and
  `after_a_full_liar_swap_the_pool_resets_only_once_the_phantom_is_cleared`.
- Testnet: 500dff673d9360171a9fb831e6e0a882a449729b8448a9ca6da5a3b8bd885eaa,
  ledger 6284967, the copy paid 90.6610893 XLM, LIAR really received 0.

Setup on an existing `.env.testnet` failed once with `Error(Contract, #10)`
(the XLM contract's insufficient balance): old pools keep the admin's XLM.
`ensureAdminXlm` tops the admin up to 5,000 XLM from the other throwaway
accounts, each keeping 1,000.

### Receiver forwarding (G4.3.3)

Measured, not assumed (`receiver_forwarding.rs`): a trader contract that
forwards after `swap` returns works; a coin that moves the payout on during
`transfer` gets 104; a coin that calls the trader back mid swap fails with
`Error(Context, InvalidAction)` because the trader is on the call stack. A
control run with an empty callback failed the same way, so it is the re-entry
into the trader, not the forward, that the host refuses.

### Fuzz test (G4.4.1)

`guard_fuzz.rs`, seed 0x5EED_2026_1216, 400 cases: 60 through, 340 refused,
property held in all, about 2 s. Seed 777 with 5,000 cases: 740 through, 4,260
refused, held in all, 24.5 s. A mutated guard (returns the claim, no shortfall
check) fails at case 3.

### Third party tokens (G4.2.3)

Holders found from every `transfer` and `mint` event the RPC still had
(ledgers 6175100 to 6285100), WASM contracts only, a G recipient with balance
above 0. Four probed with `--holder`, all PASS. ULKW and VOLV still have no
holder in that window.

### Timings (G4.4.2, 16 Dec 2026)

- Setup, 8 runs: 30.0 s to 62.1 s (62.1 s: 18 new keys and a cold WASM build).
- Live page, 8 runs timed from the click: 390 px first refusal 1.9 s to 9.4 s,
  finished 17.7 s to 19.9 s; 1280 px 8.4 s to 9.4 s and 18.7 s to 19.9 s.
- Recorded page: first refusal 2.9 s, done 6.4 s (4 runs).

### Default branch (G4.1.5)

`PATCH repos/levithefirst/pawl default_branch=main` through the session's
GitHub proxy returned 403 ("Repository settings writes are not permitted
through this proxy"). It has to be changed in the repository settings by hand.
The repository stays private.

## Gate 5 (17 Dec 2026)

### Outside pool (G5.2)

- `AquaToken/soroban-amm` (Apache-2.0) returns 404; `git clone` was refused
  and `add_repo` said not found. AquaToken has no public repositories;
  AquariusDeFi has 13, none an AMM. The Aquarius pool code is not public, so
  none is used and nothing here is called Aquarius code.
- `Nathanofzion/soroban-amm` (Apache-2.0, head `a40c6dca`, last push 18 Mar
  2024) holds early Aquarius AMM code. Its volatile pool prices from the
  claimed input but then panics unless the constant product invariant holds on
  real balances, so it does not trust the claim. Not used.
- Used instead: Phoenix `contracts/pool` at `aa9bfc0` (GPL-3.0). `do_swap`
  prices from the claimed `offer_amount`, pays, then measures and books what
  arrived. Patch: `examples/phoenix-pool/pawl-guard.patch` (+41/-27 plus
  4 lines for error codes 333 and 334). Phoenix's own 99 pool tests pass in
  both copies; 4 Pawl tests added.
- Upstream refusals were read in the code, not guessed: attack 5 is
  `SpreadExceedsLimit` (#300, spread ratio over 100% for a claim larger than
  the reserve); attack 6 traps in `Decimal::from_ratio` (spread * 10^18
  overflows i128, overflow checks on); attack 7 traps in
  `validate_int_parameters!`. On testnet each trap reads `VM call trapped:
  UnreachableCodeReached` in the diagnostic events, not a storage error.
- Testnet run 17 Dec 07:29 UTC, ledgers 6293779 to 6293781, 14.5 s: upstream
  paid 4 of 7, lost 301.3721016 XLM for 90.0000001 LIAR; with the guard 0 of
  7. Verify: 16 of 16. An earlier run the same morning (pools
  CCGB4SZT... and CBBF2MWH...) gave the same outcomes; it was replaced only
  to record the trap message in the data, from one clean run.

### Setup time (G5.5)

I did not reproduce the 217 s. On a 4 core container, from a fresh clone at
another path with an empty `CARGO_HOME` and new keys: 74.6 s to 85.2 s, of
which compiling the contracts was 31.5 s to 40.1 s and friendbot about 19 s.
A fresh clone builds byte-identical WASM, so setup now deploys the committed
`wasm/` (sha256 checked against a source hash; CI checks a fresh build is
identical): 44.2 s to 45.5 s cold (4 runs), 24.2 s to 30.4 s warm (3 runs).
A slower machine, a cold Rust install or slower friendbot would explain more
than that, but I have not measured it.

Gate 6 re-measure (17 Dec 2026, same container, fresh clone, new keys,
prebuilt): 47.0 s, 44.6 s, 45.0 s cold; 25.4 s, 29.9 s warm; `npm ci` 4.8 s.
An outside QA run saw 44 s and 48.5 s, so the stated cold range is now 44 s to
49 s.

### Page and README (G5.1, G5.4, G5.6)

- Hosted page checked read-only: https://pawl-rho.vercel.app answered 200. (Historical: the current address is https://getpawl.vercel.app; the old one still works.)
- Annotated screenshots are the real recorded page with callouts drawn on
  top (`scripts/annotated-screenshots.cjs`).
- The Phoenix repo appears as text, not a link: the e2e test allows no
  github.com link while `REPO_PUBLIC` is false.
