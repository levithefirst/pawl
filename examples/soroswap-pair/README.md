# Example: the Pawl payout check in the Soroswap pair

`pair-payout-check.patch` adds Pawl's payout check to the pair contract of
Soroswap core, an open source constant product AMM for Soroban.

- Upstream: https://github.com/soroswap/core
- Pinned commit: `2adfed2e30cdc37a9d783509be3f89c84b7a1186` (10 Dec 2026)
- License: Apache License 2.0, Copyright 2022 Stellar Development Foundation.
  A copy is in `LICENSE-soroswap-core`. The patch changes
  `contracts/pair/src/lib.rs` and `contracts/pair/src/error.rs`, and each
  change is marked in a comment as the Pawl payout check.

## What the pair already does

The pair does not trust a claimed input amount. It works out what came in from
its own balances, after the router has sent the coins, and refuses negative
amounts. From `contracts/pair/src/lib.rs` at the pinned commit:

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
arrived, never from the claim. I make no claim that Soroswap has a bug.

## What the patch adds

Only the outgoing side. The pair sends `amount_0_out` or `amount_1_out` with a
plain `transfer`. The patch sends it through `checked_transfer_out`, which reads
the pair's and the receiver's balances before and after and refuses with two
new error codes:

| Code | Name | When |
|---|---|---|
| 119 | `SwapPayoutMismatch` | The pair's balance did not fall by exactly the amount sent |
| 120 | `SwapReceiverMismatch` | The receiver's balance did not rise by exactly the amount sent |

Soroswap pins soroban-sdk 20.2.0 and this repo uses 30.0.0, so the patch inlines
the check instead of depending on the `pawl_guard` crate.

## Not built or tested

I did not compile this patch. At the pinned commit, building Soroswap's token
contract (which the pair imports) fails on Rust 1.97.0 inside its locked
`ethnum 1.5.0` dependency (`error[E0512]: cannot transmute between types of
different sizes`), before the pair is reached. It would need the older Rust
toolchain Soroswap was built with. The patch applies cleanly to the pinned
commit (`git apply --check`).

## Apply it

```sh
git clone https://github.com/soroswap/core soroswap-core
cd soroswap-core
git checkout 2adfed2e30cdc37a9d783509be3f89c84b7a1186
git apply /path/to/pawl/examples/soroswap-pair/pair-payout-check.patch
```
