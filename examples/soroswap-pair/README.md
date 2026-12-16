# Example: a payout check for the Soroswap pair

`pair-payout-check.patch` adds Pawl's payout check to the pair contract of
Soroswap core, an open source constant product AMM for Soroban, plus tests.

- Upstream: https://github.com/soroswap/core
- Pinned commit: `2adfed2e30cdc37a9d783509be3f89c84b7a1186` (10 Dec 2026)
- License: Apache License 2.0, Copyright 2022 Stellar Development Foundation.
  A copy is in `LICENSE-soroswap-core`. The patch changes
  `contracts/pair/src/lib.rs`, `contracts/pair/src/error.rs` and
  `contracts/pair/src/test.rs`, and adds `contracts/pair/src/test/pawl.rs`.
  Each change is marked in a comment as the Pawl payout check.

I make no claim that Soroswap has a bug.

In one line: Soroswap's own balance design already covers the incoming side
(short and negative transfers are refused by the pair itself); what Pawl adds
here is only the payout side check.

## Build and test it

```sh
examples/soroswap-pair/run.sh
```

It clones Soroswap core at the pinned commit into `examples/soroswap-pair/.work`
(gitignored), applies the patch, builds the token, pair and factory WASM that
the pair's tests import, and runs the pair's whole test suite. CI runs it as
its own job (`soroswap-example`).

It uses Rust 1.76.0, pinned by `rust-toolchain.toml` in this folder only. At
the pinned commit Soroswap uses soroban-sdk 20.2.0, and its locked
`ethnum 1.5.0` fails to compile on Rust 1.97.0 (`error[E0512]: cannot
transmute between types of different sizes`). Rust 1.76.0 builds it. The rest
of this repo stays on Rust 1.97.0.

Result on 16 Dec 2026 (from a fresh clone, 2 min 25 s):

```
test test::pawl::pawl_honest_swap_still_works ... ok
test test::pawl::pawl_negative_transfer_coin_is_refused ... ok
test test::pawl::pawl_payout_check_refuses_a_coin_that_burns_on_arrival ... ok
test test::pawl::pawl_short_transfer_coin_is_refused ... ok
test result: ok. 51 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

51 is Soroswap's own 47 pair tests, still passing with the patch, plus the 4
Pawl tests.

## What the pair already does

The pair does not trust a claimed input amount. It works out what came in from
its own balances, after the coins were sent, and refuses negative amounts. From
`contracts/pair/src/lib.rs` at the pinned commit:

```rust
        let (balance_0, balance_1) = (get_balance_0(&e), get_balance_1(&e));

        let amount_0_in = if balance_0 > reserve_0.checked_sub(amount_0_out).unwrap() {
            balance_0.checked_sub(reserve_0.checked_sub(amount_0_out).unwrap()).unwrap()
```

```rust
        if amount_0_out < 0 || amount_1_out < 0 {
            return Err(SoroswapPairError::SwapNegativesOutNotSupported);
        }
```

So the incoming side already follows the rule Pawl is built on: price from what
arrived, never from the claim. The tests show it: a ShortTransfer coin is
refused with Soroswap's own `SwapKConstantNotMet`, and a NegativeTransfer coin
with Soroswap's own `SwapInsufficientInputAmount`. Those two refusals come from
Soroswap's design, not from the patch.

## What the patch adds

Only the outgoing side. The pair sends `amount_0_out` or `amount_1_out` with a
plain `transfer`. The patch sends it through `checked_transfer_out`, which reads
the pair's and the receiver's balances before and after and refuses with two
new error codes:

| Code | Name | When |
|---|---|---|
| 119 | `SwapPayoutMismatch` | The pair's balance did not fall by exactly the amount sent |
| 120 | `SwapReceiverMismatch` | The receiver's balance did not rise by exactly the amount sent |

The test `pawl_payout_check_refuses_a_coin_that_burns_on_arrival` sends a
payout in a coin that burns 10% of it on arrival: the patched pair refuses it
with `SwapReceiverMismatch`, and nothing leaves the pair.

The same limit as Pawl applies: a coin whose `balance()` lies in step with its
`transfer()` passes both checks.

Soroswap pins soroban-sdk 20.2.0 and this repo uses 30.0.0, so the patch inlines
the check instead of depending on the `pawl_guard` crate.
