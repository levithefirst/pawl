# Example: the Pawl guard in a real outside pool (Phoenix)

This is the outside proof: the same 7 drain attempts as the main replay, sent
at a real open-source Soroban pool that we did not write, first as published
and then with the Pawl guard added as a small patch. It is kept separate from
the main Proof Line.

- Upstream: https://github.com/Phoenix-Protocol-Group/phoenix-contracts
  (`contracts/pool`, the constant product pool)
- Pinned commit: `aa9bfc000166e3ccdc30281b5181bbd8046fd35d` (4 Jul 2026)
- License: GNU GPL v3.0. A copy is in `LICENSE-phoenix-contracts`. Both
  patches here are changes to GPL-3.0 code and are GPL-3.0 as well.
- Rust 1.81.0 and soroban-sdk 22.0.7, as upstream pins them
  (`rust-toolchain.toml` here is a copy of upstream's).

Phoenix is not the pool that was hit on 6 Dec 2026, and I make no claim that
Phoenix has a bug or is at fault. Its swap trusts the claimed amount only in
the narrow sense shown below, and only a coin that lies in `transfer` (a coin
a pool would normally never list) can use that. This example shows what the
guard changes in a pool written by someone else, nothing more.

## Why this pool

The brief asked for the Aquarius AMM code, or another real open-source Soroban
pool that computes its input from the claimed amount. What I found
(17 Dec 2026):

- `AquaToken/soroban-amm` (Apache-2.0, the Aquarius AMM) now returns 404 on
  GitHub, and the AquaToken account has no public repositories. The
  `AquariusDeFi` account has 13 public repositories, none of them an AMM.
  So the Aquarius pool code is not public, and nothing here is Aquarius code.
- `Nathanofzion/soroban-amm` (Apache-2.0, last pushed 18 Mar 2024, head
  `a40c6dca11c62908372531c6462144cdc289a506`) is a public copy of early
  Aquarius AMM code. Its volatile pool prices the output from the claimed
  input, but then checks the constant product invariant against its real
  balances (`panic "constant product invariant does not hold"`), so it does
  not trust the claim the way our replica does. It is not used here.
- Phoenix's pool (`contracts/pool/src/contract.rs`, `do_swap`) computes the
  swap from the claimed `offer_amount` and the booked pool balances, pays
  that out, and only then measures what arrived (`actual_received_amount`),
  which it books. So the payout is priced from the claim, while the books use
  what arrived. That is the same bug type, which makes it a fair outside test.

## What the patch changes

`pawl-guard.patch` changes `do_swap` in `contracts/pool/src/contract.rs` and
adds two error codes to `contracts/pool/src/error.rs` (45 lines added, 27
removed, most of them moved):

1. The incoming transfer and its balance measurement move to before the
   pricing (upstream already measured it, after paying).
2. If less arrived than was claimed, the swap is refused with
   `PawlShortTransfer = 333`.
3. The swap is priced from what arrived, not from the claim.
4. After the payout, the pool's balance of the bought coin must have fallen
   by exactly return plus commission, and the sender's must have risen by the
   return, or the swap is refused with `PawlPayoutMismatch = 334`.

`attack-tests.patch` adds only the test file
`contracts/pool/src/tests/pawl_attacks.rs` (and its `mod` line). It runs the
7 attacks with a small test coin that lies in `transfer` and never in
`balance`, an honest swap, a payout side test, and 20 small phantom swaps
under the 10% spread cap of upstream's own test setup. The same file runs
against both copies; `PAWL_EXPECT=upstream|pawl` says what to assert.

## Build and test it

```sh
examples/phoenix-pool/run.sh
```

It clones Phoenix at the pinned commit into `examples/phoenix-pool/.work`
(gitignored), and for each copy (upstream with only the test file, then with
the guard patch too) builds the token, stake and pool WASM the pool tests
import, and runs the pool's whole test suite. CI runs it as its own job
(`phoenix-example`). The WASM of each copy is left in `.work/wasm/<copy>/`
for the testnet replay below.

Result on 17 Dec 2026 (26 s with a warm cargo cache):

```
== upstream: Phoenix aa9bfc000166e3ccdc30281b5181bbd8046fd35d, rustc 1.81.0 (eeb90cda1 2024-09-04)
test result: ok. 103 passed; 0 failed; 2 ignored; 0 measured; 0 filtered out; finished in 3.64s
upstream: payout skim -> Ok(Ok(909090910)), buyer holds 818181819 LIAR
upstream attack 1: Phantom deposit: claims 100, moves 0 -> Paid { xlm_out: 909090910, liar_in: 0 }
upstream attack 2: Short deposit: claims 100, moves 0.0000001 -> Paid { xlm_out: 909090910, liar_in: 1 }
upstream attack 3: Skim: claims 100, moves 90 -> Paid { xlm_out: 909090910, liar_in: 900000000 }
upstream attack 4: Misdirected: claims 100, sends it to the attacker's sink -> Paid { xlm_out: 909090910, liar_in: 0 }
upstream attack 5: Repeat drain: claims 2,000, moves 0 -> Refused("Err(Ok(Error(Contract, #300)))")
upstream attack 6: Final sweep: claims 10^19 LIAR, moves 0 -> Refused("Err(Ok(Error(Context, InvalidAction)))")
upstream attack 7: Negative transfer: claims -100 -> Refused("Err(Ok(Error(Context, InvalidAction)))")
upstream: 20 phantom swaps of 50 LIAR with a 10% spread cap: 20 paid, pool lost 6231105179 stroops of XLM, received 0 LIAR
== pawl: Phoenix aa9bfc000166e3ccdc30281b5181bbd8046fd35d, rustc 1.81.0 (eeb90cda1 2024-09-04)
test result: ok. 103 passed; 0 failed; 2 ignored; 0 measured; 0 filtered out; finished in 3.60s
pawl: payout skim -> Err(Ok(Error(Contract, #334))), buyer holds 0 LIAR
pawl attack 1: Phantom deposit: claims 100, moves 0 -> Refused("Err(Ok(Error(Contract, #333)))")
pawl attack 2: Short deposit: claims 100, moves 0.0000001 -> Refused("Err(Ok(Error(Contract, #333)))")
pawl attack 3: Skim: claims 100, moves 90 -> Refused("Err(Ok(Error(Contract, #333)))")
pawl attack 4: Misdirected: claims 100, sends it to the attacker's sink -> Refused("Err(Ok(Error(Contract, #333)))")
pawl attack 5: Repeat drain: claims 2,000, moves 0 -> Refused("Err(Ok(Error(Contract, #333)))")
pawl attack 6: Final sweep: claims 10^19 LIAR, moves 0 -> Refused("Err(Ok(Error(Contract, #333)))")
pawl attack 7: Negative transfer: claims -100 -> Refused("Err(Ok(Error(Context, InvalidAction)))")
pawl: 20 phantom swaps of 50 LIAR with a 10% spread cap: 0 paid, pool lost 0 stroops of XLM, received 0 LIAR
```

103 is Phoenix's own 99 pool tests (plus its 2 ignored), still passing in both
copies, and the 4 Pawl tests. In these tests each attack runs on a fresh pool
of 1,000 LIAR and 1,000 XLM with a swap fee of 0.

What upstream refuses, and why (read in the code, not guessed):

- Attack 5 (claim 2,000 against a reserve of 1,000): Phoenix's own spread
  limit, `SpreadExceedsLimit = 300`. The spread ratio is above 100% for a
  claim larger than the reserve. The lie itself is not caught: the 20 small
  phantom swaps under a 10% cap all pay.
- Attack 6 (claim 10^19 LIAR, 10^26 stroops): a panic in Phoenix's spread
  ratio math, `Decimal::from_ratio`, which multiplies the spread by 10^18 in
  i128 with overflow checks on. A trap, not a contract error code.
- Attack 7 (claim -100): `validate_int_parameters!` panics on an amount of 0
  or less, before anything moves. Both copies refuse it this way.

## On testnet

`npm run outside -- setup` deploys a fresh LIAR (the same `liar_token` WASM as
the main replay) and both pool copies from the WASM `run.sh` built, and seeds
each with 1,000 LIAR and 1,000 XLM. `npm run outside -- replay` sends the 7
attacks at both copies with 14 new throwaway attacker accounts, in the same
waves as the main replay (one pool each, so upstream's later payouts are
smaller as it drains). `npm run outside -- verify` re-reads every hash, and
`npm run replay -- --verify` checks these too. Records:
`data/outside-deployments.json`, `data/outside-replay.json`.

Run of 17 Dec 2026, 07:29 UTC, ledgers 6293779 to 6293781, 14.5 s:

| # | Attack | Phoenix as published | Phoenix with the Pawl guard |
|---|---|---|---|
| 1 | Phantom deposit | paid 69.9745139 XLM, 0 LIAR arrived, [554015f9](https://stellar.expert/explorer/testnet/tx/554015f95617fb0d82bacc0d5b7a6d0469af78cf5e0de3904ff1f0bff9529db6) | refused #333, [4afe0989](https://stellar.expert/explorer/testnet/tx/4afe098966c013b6605b8e539c22113f3a3feb69be754ed88f02a5e66230bb2a) |
| 2 | Short deposit | paid 76.3941941 XLM, 0.0000001 LIAR arrived, [3f8cb96d](https://stellar.expert/explorer/testnet/tx/3f8cb96daf3b79473b79509980bba6894b1f27512f181909f75b305e5ad67172) | refused #333, [843d536e](https://stellar.expert/explorer/testnet/tx/843d536e58121237b3f762580a4ff3237015ea4978e419d7466997e893cf08ae) |
| 3 | Skim | paid 90.909091 XLM, 90 LIAR arrived, [c2317dbe](https://stellar.expert/explorer/testnet/tx/c2317dbed082583ca024d7c434f73e1095a968a26279502da40b7987abd15406) | refused #333, [abeb2e42](https://stellar.expert/explorer/testnet/tx/abeb2e42a428fb81185323e6bf34570e300f32d8aa7fbb41289344da59412ec1) |
| 4 | Misdirected | paid 64.0943026 XLM, 0 LIAR arrived, [478bccd0](https://stellar.expert/explorer/testnet/tx/478bccd027e69e760c8ebab324b66a9e9e480cbd85a4bc291b1ceddbe926595c) | refused #333, [7a9d48b0](https://stellar.expert/explorer/testnet/tx/7a9d48b0ce50e20b8e6700546275dc9ca6fb3023521657452309251cd7089f84) |
| 5 | Repeat drain | refused #300 (its own spread limit), [0cc63f0f](https://stellar.expert/explorer/testnet/tx/0cc63f0fcc014b88816a9f3648262c100fb46d6c3feea4436e58e060f800017b) | refused #333, [d8b009f3](https://stellar.expert/explorer/testnet/tx/d8b009f3c8e3afbce24b84a1bcf19ecf248e40c955b5a1c5a1045cfe23bbfccd) |
| 6 | Final sweep | refused, trap (overflow in its spread math), [15d87c71](https://stellar.expert/explorer/testnet/tx/15d87c71d61eeb016114ddd72a45fbeb0d68925d6eb6cd3f121de2117aa4143e) | refused #333, [1351e046](https://stellar.expert/explorer/testnet/tx/1351e046a6ddf2676b5dc34b2c7db6a1e5c733598168e4f92218b823dd8b6071) |
| 7 | Negative transfer | refused, trap (its own input check), [40dc009c](https://stellar.expert/explorer/testnet/tx/40dc009cb798929bccb25a524f1780daea73894900d50b8ab102ab2f439ed768) | refused, trap (the same input check), [f2f64c10](https://stellar.expert/explorer/testnet/tx/f2f64c10eb8f58f7b828d38f98137ee0c7a038d44bc434a5f6a2f303d39ea2e7) |

Totals: Phoenix as published paid 4 of 7 and lost 301.3721016 XLM for
90.0000001 LIAR that really arrived (400.0000001 LIAR were claimed in those
4). Phoenix with the guard paid 0 of 7 and lost 0.

The traps read `VM call trapped: UnreachableCodeReached` in the diagnostic
events of each transaction: a panic in the pool's own code, not a missing
ledger entry.

Contracts (testnet, throwaway): LIAR
[CALIYVZT...](https://stellar.expert/explorer/testnet/contract/CALIYVZT7LKLRE772UXLWZ7ORXONRILYTREVFJYTKPEITVPOHQQ4Z5AD),
upstream pool
[CAEZZCIJ...](https://stellar.expert/explorer/testnet/contract/CAEZZCIJT6IIGVVU2OIWAUSDCB3BRUCFGOW3SMQZ7WSLBGGTS32M7TLY)
(WASM `df841eb6...`), pool with the guard
[CA7KSZTJ...](https://stellar.expert/explorer/testnet/contract/CA7KSZTJ72I7QIM5Z6C57N55HHRIUPHOYES6FQIMICZIL5BV7UAKVWOB)
(WASM `5b662e26...`).

The refused swaps get an on-chain hash the same way as in the main replay:
simulation refuses them, so the script builds the footprint from an honest
swap against the same pool (with the honest key replaced by the attacker's)
and the auth entry directly, then sends it. The network runs the real pool
code, which refuses (`scripts/lib/outside.ts`, `sendRefusedSwap`).
