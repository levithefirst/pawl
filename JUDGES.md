# Judge Pawl in two minutes

Pawl is a 5-line swap guard for Soroban pools and a probe that checks a token
before you list it. You need no wallet, no login and no install. The same page
with a live check button: https://getpawl.vercel.app/judges

**Shortcuts:** [the attack menu](https://getpawl.vercel.app/#live), 7 attacks at two pools |
[the refusal](https://stellar.expert/explorer/testnet/tx/8fefca2f388e4104c9efc4d935428f640230203c81f61bb18eb3ff1028f47b14) on testnet |
[Soroswap patch](examples/soroswap-pair/pawl-guard-crate.patch) |
[Phoenix patch](examples/phoenix-pool/pawl-guard-crate.patch) |
[the token probe](https://getpawl.vercel.app/#checker) |
[SKILL.md for coding agents](https://getpawl.vercel.app/SKILL.md)

**No model decides.** The refusal is a fixed rule in Rust, run by Soroban inside the swap: compare the balance before and after, and return an error if they do not match the claim. No AI model, risk score or operator is involved, so the same transfer always gets the same answer.

## Quick start

| Time | Do this | You see |
|---|---|---|
| 0:00 | **Press Run the Dec 6 attack.** [Open the main page](https://getpawl.vercel.app/) and press the blue button. The recorded testnet run plays back in about 6.5 seconds. | The unguarded pool falls from 1,000 XLM to 0.0000001 and reads Drained. The guarded pool stays at 1,000 and reads Refused 7 of 7. |
| 0:20 | **Press Verify live on Horizon.** It is on [the judges page](https://getpawl.vercel.app/judges) and on the main one. Your browser asks Stellar's own server for every transaction I recorded. | A counter that ends at 180 / 180 verified, one dot per transaction, with an explorer link for each. |
| 0:45 | **Probe a token.** In [the token probe](https://getpawl.vercel.app/#checker), press My lying test token, then SolvBTC. | SUSPECT for mine: it claims 1, and nothing left the sender or reached the receiver. PASS for SolvBTC. Each takes a few seconds. |
| 1:20 | **Read the five lines.** In [the guard section](https://getpawl.vercel.app/#guard). Then the [two DEX table](https://getpawl.vercel.app/#dexs) above it. | The same crate file patched into Soroswap and Phoenix, both refusing a phantom deposit. |
| 1:45 | **Read what it cannot do.** [What Pawl cannot catch](https://getpawl.vercel.app/#limits). | A testnet swap where a token that also lies in `balance()` gets 90.6610893 XLM out of a guarded pool. |

The check in step 2 from a terminal: `npm ci && npm run replay -- --verify`. It
ends with `VERIFY OK (180/180)`.

## Evidence by criterion

| Criterion | Weight | Where to look |
|---|---|---|
| Working Product | 30% | Live: [the demo](https://getpawl.vercel.app/), [the token probe](https://getpawl.vercel.app/#checker), the Horizon check on [the judges page](https://getpawl.vercel.app/judges).<br>Attack 1 paid by the unguarded pool [f1116ada...3924](https://stellar.expert/explorer/testnet/tx/f1116ada29aa8135b35550dda799c0d777d549f547c8891ae7c77f215e1d3924), refused by the guarded pool [8fefca2f...7b14](https://stellar.expert/explorer/testnet/tx/8fefca2f388e4104c9efc4d935428f640230203c81f61bb18eb3ff1028f47b14). The negative transfer, refused [082cbd3a...4837](https://stellar.expert/explorer/testnet/tx/082cbd3a7606e3e8ef5a03dc5035c78afb62f3041fe2f81e303194113fe64837).<br>180 recorded transactions, re-read by `npm run replay -- --verify`: [data/replay-verify.json](data/replay-verify.json).<br>Tests: [crates/attack_tests/tests](crates/attack_tests/tests), [web/e2e/page.e2e.ts](web/e2e/page.e2e.ts). |
| Innovation | 25% | The check runs inside the swap, in the same transaction, so there is no alert to react to: [crates/pawl_guard/src/lib.rs](crates/pawl_guard/src/lib.rs).<br>The probe needs no contract of mine on mainnet. It simulates through a public router: [cli/src/probe.ts](cli/src/probe.ts).<br>Reading a balance before and after a transfer is a known pattern. What I add is a packaged Soroban crate, the receiver check, the negative transfer check and the probe. |
| Market Fit | 25% | Six Aquarius pools lost about $119,600 this way on 6 Dec 2026.<br>The same crate in two DEXs I did not write: [examples/soroswap-pair](examples/soroswap-pair), [examples/phoenix-pool](examples/phoenix-pool).<br>50 mainnet tokens checked: [data/pawl-check-mainnet.json](data/pawl-check-mainnet.json).<br>A listing gate for CI: [.github/workflows/pawl-check-template.yml](.github/workflows/pawl-check-template.yml).<br>No pool team has adopted it yet. |
| Code Quality | 20% | The guard is one file of 138 lines with no unsafe code: [crates/pawl_guard/src/lib.rs](crates/pawl_guard/src/lib.rs).<br>A seeded fuzz test of 400 lying tokens: [crates/attack_tests/tests/guard_fuzz.rs](crates/attack_tests/tests/guard_fuzz.rs).<br>CI runs the tests, clippy, a WASM rebuild check and both DEX patches: [.github/workflows/ci.yml](.github/workflows/ci.yml).<br>My own marks, criterion by criterion: [docs/self-score.md](docs/self-score.md). |

## What the guard costs per swap

The same honest swap simulated on both pools on testnet at ledger 6286508, built
with Soroban SDK 30.0.0.

| Resource | Unguarded pool | Guarded pool | Difference |
|---|---|---|---|
| Minimum resource fee, stroops | 18,460 | 19,045 | +585 (+3.2%) |
| CPU instructions | 1,623,457 | 2,761,254 | +1,137,797 (+70.1%) |
| Memory bytes, host cost model | 2,469,166 | 2,700,723 | +231,557 (+9.4%) |
| Ledger entries read | 10 | 11 | +1 |
| Ledger entries written | 5 | 5 | +0 |

585 stroops is 0.0000585 XLM. The RPC does not report memory, so that row is
measured with the WASM builds on the host cost model. Method:
[docs/COST.md](docs/COST.md).

## The five lines

```rust
// Pawl guard: price and book only what arrived, check what left and landed.
let got = pawl_guard::measured_transfer_in(&env, &coin_in, &user, amount_in)?;
let amount_out = pool_core::quote(&side, got, cfg.fee_bps, min_out)?;
pawl_guard::checked_transfer_out_received(&env, &side.coin_out, &user, amount_out)?;
pool_core::commit(&env, &user, &coin_in, &side, amount_in, got, amount_out)?;
```

From [contracts/pool_pawl/src/lib.rs](contracts/pool_pawl/src/lib.rs), the pool
the demo attacks. A test fails if this copy differs.

## What it does not do

- A token that also lies in `balance()` beats the guard. I ran it on testnet: [500dff67...5eaa](https://stellar.expert/explorer/testnet/tx/500dff673d9360171a9fb831e6e0a882a449729b8448a9ca6da5a3b8bd885eaa).
- It does not check the pool's price formula, its prices or its admin key.
- Fee-on-transfer tokens are refused by design. Rebasing tokens are untested.
- The probe is a screen. A token can behave today and lie later.
- Not audited. My pools are testnet replicas of the bug type, not the Aquarius contracts.

## Pre-existing work, and what was built during Full Orbit

**Pre-existing work:** none of my code. The before and after balance check is a known pattern, and Phoenix, Soroswap core, Stellar Router and the SDKs belong to their authors ([full list](README.md#15-pre-existing-work-and-what-was-built-during-full-orbit)).

Everything else was written during Stellar Hacks: Full Orbit. The first commit is `c881dc00fef096895e1caf9f9194b28dbe1433b5`, 16 Dec 2026 15:18:25 UTC.
