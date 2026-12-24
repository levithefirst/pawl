# Example: pawl_guard in the Soroswap pair

`pawl-guard-crate.patch` adds the `pawl_guard` crate to Soroswap core, an open
source constant product AMM for Soroban, and calls it from the pair contract.
The crate file is this repository's, byte for byte; `run.sh` compares them.

- Upstream: https://github.com/soroswap/core
- Pinned commit: `2adfed2e30cdc37a9d783509be3f89c84b7a1186` (10 Dec 2026)
- License: Apache License 2.0, Copyright 2022 Stellar Development Foundation.
  A copy is in `LICENSE-soroswap-core`. The patch changes
  the pair's `lib.rs`, `error.rs`, `test.rs` and `Cargo.toml`, and adds
  `contracts/pawl_guard` and `contracts/pair/src/test/pawl.rs`.

I make no claim that Soroswap has a bug.

Soroswap's own `swap` already refuses short and negative deposits, because it
works out the input from its own balances. For that function the guard adds only
the payout check. The new `swap_exact_in` uses the whole guard.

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

Result on 24 Dec 2026: `56 passed; 0 failed`. That is Soroswap's own 47 pair
tests, still passing with the patch, plus 9 Pawl tests.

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

1. `swap_exact_in(user, token_in, amount_in, min_out)`, a new entry point that
   pulls the deposit itself, with the same guard calls as the 5 lines in the main
   README: `measured_transfer_in`, price from what arrived,
   `checked_transfer_out_received`, book.
2. The payouts of the existing `swap` go through
   `checked_transfer_out_received`. Its callers and its arguments do not change.

The guard's errors are mapped to new codes after Soroswap's own:

| Code | When |
|---|---|
| 119 | The deposit that arrived is less than the amount claimed |
| 120 | The pair's balance did not fall by exactly the payout |
| 121 | Overflow |
| 122 | An amount of 0 or less |
| 123 | The receiver's balance did not rise by exactly the payout |

The tests, in `contracts/pair/src/test/pawl.rs`, cover `swap_exact_in` (an honest
swap in both directions goes through; a phantom deposit, a 10% fee on transfer
and a negative claim are refused; a payout that burns on arrival is refused) and
the existing `swap` (honest, short, negative, and burn on arrival).

The same limit as everywhere: a coin whose `balance()` lies in step with its
`transfer()` passes the checks.
