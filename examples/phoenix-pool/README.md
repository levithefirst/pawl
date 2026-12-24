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
adds two error codes to `contracts/pool/src/error.rs`: `do_swap` changes by
+41/-27 (most of them moved) plus 4 lines for error codes 333 and 334. Phoenix's code is not copied into this repository: `run.sh`
fetches it at the pinned commit and applies the patches.

1. The incoming transfer and its balance measurement move to before the
   pricing (upstream already measured it, after paying).
2. If less arrived than was claimed, the swap is refused with
   `PawlShortTransfer = 333`.
3. The swap is priced from what arrived, not from the claim.
4. After the payout, the pool's balance of the bought coin must have fallen
   by exactly return plus commission, and the sender's must have risen by the
   return, or the swap is refused with `PawlPayoutMismatch = 334`.

`pawl-guard-crate.patch` is the other way to add it: the `pawl_guard` crate, byte
for byte this repository's file, in `packages/pawl_guard`, and its 5 lines in
`do_swap`. The errors are the crate's own, #100 to #104. The testnet runs below
used the inline copy, so they show #333; this one is tested in Rust only.

`attack-tests.patch` adds only the test file
`contracts/pool/src/tests/pawl_attacks.rs` (and its `mod` line). It runs the
7 attacks with a small test coin that lies in `transfer` and never in
`balance`, an honest swap, a payout side test, and 20 small phantom swaps
under the 10% spread cap of upstream's own test setup. The same file runs
against every copy; `PAWL_EXPECT=upstream|pawl|crate` says what to assert.

## Build and test it

```sh
examples/phoenix-pool/run.sh
```

It clones Phoenix at the pinned commit into `examples/phoenix-pool/.work`
(gitignored), and for each copy (upstream with only the test file, then with the
inline check, then with the crate instead) builds the token, stake and pool WASM the pool tests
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

The crate copy, run on 24 Dec 2026: also `103 passed; 0 failed; 2 ignored`. It
refused attacks 1 to 6 with #100, attack 7 by Phoenix's own input check, the
payout skim with #101, and all 20 phantom swaps under the 10% cap.

103 is Phoenix's own 99 pool tests (plus its 2 ignored), still passing in every
copy, and the 4 Pawl tests. In these tests each attack runs on a fresh pool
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

### Under the real 10% spread cap

The copies above allow a 100% spread. A real Phoenix pool caps it at 10%, so
`npm run outside -- setup-capped` deploys a second pair (fresh LIAR, the same
two pool WASMs) with `max_allowed_spread_bps` 1000, and
`npm run outside -- replay-capped` sends 20 phantom swaps at each: 50 LIAR claimed every time,
`max_spread_bps` 1000, and the coin moves nothing. It is the Rust test
`twenty_small_phantom_swaps_with_a_10_percent_spread_cap`, on testnet. Records:
`data/outside-capped-deployments.json`, `data/outside-capped-replay.json`.

Run of 17 Dec 2026, 09:13 UTC, ledgers 6295010 to 6295029, 97.8 s (one swap per ledger at each pool):

| # | Phoenix as published | Phoenix with the Pawl guard |
|---|---|---|
| 1 | paid 47.6190477 XLM, [4fe6faf2](https://stellar.expert/explorer/testnet/tx/4fe6faf2668a7cfe07d772bb3f92a9f962ae6a4bb74ff8895ca1e6b023c46b7a) | refused #333, [029e0193](https://stellar.expert/explorer/testnet/tx/029e019326df8c81ee5d5db0cc186def99046ea9d08123ec052d7e50c1aca069) |
| 2 | paid 45.351474 XLM, [b51970fb](https://stellar.expert/explorer/testnet/tx/b51970fbbbc01e85f877ac1603d5d0ddd4c01228dbcd94630bcd4f52fd9d48a0) | refused #333, [b2861e72](https://stellar.expert/explorer/testnet/tx/b2861e72f56dcf25c387c7d1783d7bce951ed7979aa54038a2c5a915a0cd175f) |
| 3 | paid 43.19188 XLM, [6862edf2](https://stellar.expert/explorer/testnet/tx/6862edf2392a3794d234641ff7c11e90a1dd4350eb0a28068428ffe594609f11) | refused #333, [a19250d0](https://stellar.expert/explorer/testnet/tx/a19250d0661d686581c6f10aecf1c041765e7feba37899f21fc627c312ef97b8) |
| 4 | paid 41.1351238 XLM, [3e140174](https://stellar.expert/explorer/testnet/tx/3e140174c25c8e28be24079477795baac5a285d35cf74d17bc88429e9355b0a4) | refused #333, [0b3b6132](https://stellar.expert/explorer/testnet/tx/0b3b6132ee6a656570ba10de7d417178e293e1ad820d5be1fd51d75b5c6caefc) |
| 5 | paid 39.1763084 XLM, [f92b5300](https://stellar.expert/explorer/testnet/tx/f92b53007353576843c8d529b5df7af67e1eff97b0219cb60487da54f92a9c17) | refused #333, [141ce956](https://stellar.expert/explorer/testnet/tx/141ce9566ad1e0ff859d07bcc6ec189343614ce1d47b5afb2775f709c6314053) |
| 6 | paid 37.3107699 XLM, [dec64933](https://stellar.expert/explorer/testnet/tx/dec64933819ffc28d23d1286d149cfdf2915aa6df5aa5395bd3b3e6eaf10d511) | refused #333, [485ae29f](https://stellar.expert/explorer/testnet/tx/485ae29ff551aaad633e629ebc62030eac61309465460e772cfd662c27f4b195) |
| 7 | paid 35.5340665 XLM, [1901f13f](https://stellar.expert/explorer/testnet/tx/1901f13f246101e34e422f97b96580b42ba9af71a36da05854d3c66cc508f5d5) | refused #333, [0674fb6e](https://stellar.expert/explorer/testnet/tx/0674fb6e114089466803d7e4910d9a4587235b93b5d79aa7c82e55b2f68fc5e1) |
| 8 | paid 33.8419681 XLM, [5673b91d](https://stellar.expert/explorer/testnet/tx/5673b91d8b964173a35ee2d16b944acac83c8c0005eca9ab1ddecd7376923986) | refused #333, [c4f0f58f](https://stellar.expert/explorer/testnet/tx/c4f0f58fd85e4cbd5c2970c5f8265ef5127d983a676b0d0f0b915f1270ba2310) |
| 9 | paid 32.2304458 XLM, [49ded608](https://stellar.expert/explorer/testnet/tx/49ded60849edd4dd101bf2eea452957d27d1fefe8124e196c7414c7b5febc3aa) | refused #333, [cd817321](https://stellar.expert/explorer/testnet/tx/cd8173219fe1bb6ed93a090209fa505db437d5fe71b24d9de1454b927a55f432) |
| 10 | paid 30.6956627 XLM, [9e6456ff](https://stellar.expert/explorer/testnet/tx/9e6456ff31f6d91df395a15e69d54617f8263fbad3a8548068b4dab31eb88d58) | refused #333, [21a5773e](https://stellar.expert/explorer/testnet/tx/21a5773e5149e816517d49803c441126c1728e4e5d49cbac209aae52c841a5ad) |
| 11 | paid 29.2339645 XLM, [95591ae5](https://stellar.expert/explorer/testnet/tx/95591ae5a5a73648aa8e640036b9f35898ba9434e0b4870e6f775949ed975179) | refused #333, [2bf3b96a](https://stellar.expert/explorer/testnet/tx/2bf3b96ab68fd4da89d4d2c546f20668e6bc16152dbfa0353e1b7e000090fab3) |
| 12 | paid 27.8418709 XLM, [cb21723f](https://stellar.expert/explorer/testnet/tx/cb21723fe47274e81ecbe580c6d710088c6f66298420f941f29198db637e1e37) | refused #333, [a1aee750](https://stellar.expert/explorer/testnet/tx/a1aee7504b46b2b61818c4e9a68ca9c5f69be987ea09b31ac5f50883ee5f2c2c) |
| 13 | paid 26.5160676 XLM, [b9685760](https://stellar.expert/explorer/testnet/tx/b96857601cd649e3f129357f769a25a2c85c8e33a1e2405923cb028e0eb677a5) | refused #333, [aa49eba1](https://stellar.expert/explorer/testnet/tx/aa49eba1ed6ad9cfe8c9dac0037480495f4d050ac377ae7c1aa32ec15819e4db) |
| 14 | paid 25.2533977 XLM, [e6a0f44f](https://stellar.expert/explorer/testnet/tx/e6a0f44fb0fdfad1fc70b382fd23256737426fe722581d2d832d02645f16c961) | refused #333, [215100b8](https://stellar.expert/explorer/testnet/tx/215100b8f473ce7277f8737d836598e28b6dd14bfed69d528a20219f49edb498) |
| 15 | paid 24.0508549 XLM, [b4b7e804](https://stellar.expert/explorer/testnet/tx/b4b7e804c4836a5d3ba0668e4d96594e960f9d620e36391df958bdcde3356597) | refused #333, [e9f68fa5](https://stellar.expert/explorer/testnet/tx/e9f68fa5efc835f35321b2eafbc85e668fd9f6f4a6f48ff095b2a447709bb377) |
| 16 | paid 22.9055761 XLM, [ec1b9111](https://stellar.expert/explorer/testnet/tx/ec1b91111458658f27179647c9ef73f252a257ecb6a2114e952560e2eb935fef) | refused #333, [63f3c998](https://stellar.expert/explorer/testnet/tx/63f3c9988379d47019d29a42b46521393d479a5c31b772ffb74ea6b78c28322b) |
| 17 | paid 21.8148344 XLM, [865212a6](https://stellar.expert/explorer/testnet/tx/865212a6d9aabfd9616ba361bdce29b8cea9e01501072b94a221975e9d878acf) | refused #333, [4b169fe6](https://stellar.expert/explorer/testnet/tx/4b169fe64ad37f8e2cc8c42c1cc7239fdd061ebe18cf8dc8edf8b5c9381b2694) |
| 18 | paid 20.7760328 XLM, [630f64cc](https://stellar.expert/explorer/testnet/tx/630f64cc46740dc43ef0d14705642267a0ab6d835e68bf43d650136981dbfc1c) | refused #333, [69d2f717](https://stellar.expert/explorer/testnet/tx/69d2f717c520e830ec34e1729073cb8464fe09adbd6c62399c23f42843e4cebe) |
| 19 | paid 19.7866979 XLM, [7a61c0b6](https://stellar.expert/explorer/testnet/tx/7a61c0b610075f2057962ffb7423a09c76ed2fde2cfb228c93577ba395911564) | refused #333, [c7233b0e](https://stellar.expert/explorer/testnet/tx/c7233b0e5c01419a8e7ee884de408d8d6d1bdaba3adde860b9a7d3b9dc32a252) |
| 20 | paid 18.8444742 XLM, [67504348](https://stellar.expert/explorer/testnet/tx/6750434820630ee276970954c3bf0d2fb93131444311d133646d3ce3a0c5bda8) | refused #333, [c974e92f](https://stellar.expert/explorer/testnet/tx/c974e92f611406cd31d88402f776776a7fcf178943abd134b758d3c2b06eb5ab) |

Totals: Phoenix as published paid 20 of 20 and lost 623.1105179 XLM; 1,000 LIAR
was claimed and 0 LIAR arrived. Phoenix with the guard refused 20 of 20 with
#333 and lost 0. This is the same as the Rust test: 20 paid, 6,231,105,179
stroops lost, 0 LIAR received; 0 paid with the guard.
`npm run outside -- verify` and `npm run replay -- --verify` re-check all 40 hashes and both pools'
code: 42 of 42 matched.

Contracts (testnet, throwaway): LIAR
[CB3ZS4MQ...](https://stellar.expert/explorer/testnet/contract/CB3ZS4MQAFT4556KZ2JSNTE5UAAXFHWFM6TDIA3QMI4KNVOAV53DSJ3C),
upstream pool
[CD62IVIK...](https://stellar.expert/explorer/testnet/contract/CD62IVIKFEM64RPKGDLZQHL64OTFR62VEINYGB3ONNXXL2DUXVZYY2QP),
pool with the guard
[CCUDFWBZ...](https://stellar.expert/explorer/testnet/contract/CCUDFWBZELZMSYNM2PDS6ZESQNEP55NYJKCNDKNUBETLQD4XZH7NPQB2).

The refused swaps get an on-chain hash the same way as in the main replay:
simulation refuses them, so the script builds the footprint from an honest
swap against the same pool (with the honest key replaced by the attacker's)
and the auth entry directly, then sends it. The network runs the real pool
code, which refuses (`scripts/lib/outside.ts`, `sendRefusedSwap`).
