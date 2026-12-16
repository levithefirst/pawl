# Use Pawl in your pool

Pawl is a small Rust library (`crates/pawl_guard`) for Soroban contracts. It
wraps the two token transfers in a swap and checks the pool's own balances
around them. It is demo code for Stellar testnet and is not audited.

## 1. Add the crate

```toml
[dependencies]
pawl_guard = { path = "../../crates/pawl_guard" }
```

## 2. The 5 line diff

This is the swap in this repo's ordinary pool (`contracts/pool_plain`) turned
into the guarded one (`contracts/pool_pawl`). Everything else in the two pools
is shared code.

```diff
-        let me = env.current_contract_address();
-        token::Client::new(&env, &coin_in).transfer(&user, &me, &amount_in);
-        let claimed =
-            i128::try_from(amount_in.unsigned_abs()).map_err(|_| PoolError::MathOverflow)?;
-        let amount_out = pool_core::quote(&side, claimed, cfg.fee_bps, min_out)?;
-        token::Client::new(&env, &side.coin_out).transfer(&me, &user, &amount_out);
-        pool_core::commit(&env, &user, &coin_in, &side, amount_in, claimed, amount_out)?;
+        // Pawl guard: price and book only what arrived, check what left and landed.
+        let got = pawl_guard::measured_transfer_in(&env, &coin_in, &user, amount_in)?;
+        let amount_out = pool_core::quote(&side, got, cfg.fee_bps, min_out)?;
+        pawl_guard::checked_transfer_out_received(&env, &side.coin_out, &user, amount_out)?;
+        pool_core::commit(&env, &user, &coin_in, &side, amount_in, got, amount_out)?;
```

Your pool's names will differ. The pattern is:

1. Replace the incoming `transfer` with `measured_transfer_in`, and keep the
   amount it returns.
2. **Price from what arrived, never from the claim.** Pass that returned amount
   to your pricing function and to your reserve bookkeeping. If you measure but
   still price from `amount_in`, the check refuses short transfers but you have
   not removed the reason to send one.
3. Replace the outgoing `transfer` with `checked_transfer_out_received` (or
   `checked_transfer_out`, see below).

Your error type needs a `From<pawl_guard::PawlError>` so `?` works. In this
repo that is `impl From<PawlError> for PoolError` in `crates/pool_core`, which
keeps the same codes.

## 3. Error codes

| Code | Name | When |
|---|---|---|
| 100 | `BalanceMismatch` | Less of the incoming coin arrived than was claimed |
| 101 | `PayoutMismatch` | The pool's balance of the outgoing coin did not fall by exactly the payout |
| 102 | `GuardMathOverflow` | A balance difference overflowed `i128` |
| 103 | `NonPositiveAmount` | A claim or payout of 0 or less. Refused before the coin is called |
| 104 | `ReceiverMismatch` | The trader's balance of the outgoing coin did not rise by exactly the payout |

Any of these errors makes Soroban roll back the whole transaction, so a refused
swap moves nothing. That is what the replay shows on testnet.

## 4. The receiver check

`checked_transfer_out_received` also reads the receiver's balance before and
after the payout. It catches an outgoing coin that charges a fee or burns part
of the payment on arrival (test: `receiver_check_catches_a_fee_burning_out_coin`).

It costs two more `balance()` calls: +103,245 CPU instructions and +19,033
bytes of memory on the host cost model (see `docs/COST.md`). `pool_pawl` uses
it. If your outgoing coins are only well known assets such as the XLM
contract, `checked_transfer_out` is enough and a little cheaper.

Note it will also refuse a coin that pays the receiver correctly but takes a
fee from somewhere else, and any coin that sends the receiver more than the
payout. If you list such coins on purpose, use `checked_transfer_out`.

### A coin that lies in `balance()` on the payout side

The receiver check reads the receiver's balance with the outgoing coin's own
`balance()`. If that coin lies in `balance()` in step with its `transfer()`,
it fools the receiver check exactly as a FullLiar incoming coin fools
`measured_transfer_in`. No check that asks the coin can catch a coin that lies
about every number it reports.

### Paying a trader contract that forwards the payout

The receiver check compares the receiver's balance right before and right after
the coin's `transfer` call, nothing later. Tested in
`crates/attack_tests/tests/receiver_forwarding.rs`:

| Case | Result |
|---|---|
| A trader contract calls `swap`, then forwards the payout to another address in the same call | Works. The forward runs after the guard's second read |
| The coin itself moves the payout on from the receiver during `transfer` (an auto forward setting) | Refused with 104 `ReceiverMismatch`. The whole swap rolls back |
| The coin calls the trader back during `transfer` so it can forward at once | Fails with `Error(Context, InvalidAction)`, Soroban's "Contract re-entry is not allowed": the trader is still on the call stack. The swap rolls back |

In every case nothing is lost: either the swap completes in full or no balance
changes. If you see 104 from a receiver that forwards:

- Forward after `swap` returns, not during the coin's `transfer`.
- Or, if the outgoing coin forwards on arrival by design and you list it on
  purpose, pay out with `checked_transfer_out`, which checks only the pool's
  own balance.

## 5. Run pawl-check before you list a coin

```sh
npm run pawl-check -- <contract id>
```

It simulates small transfers of the coin into a probe contract on testnet and
compares what each transfer claims with what each balance shows, including one
negative transfer that a correct coin must refuse. Exit code 0 is PASS, 2 is
SUSPECT, 3 is UNKNOWN. See `docs/PAWL-CHECK.md`.

pawl-check is a probe, not a proof. A coin can pass it and still lie later, for
example only for some senders or after a certain date. Keep the guard in the
pool either way.

## What the guard cannot catch

A coin whose `balance()` lies in step with its `transfer()` passes the check
(test: `full_liar_fools_balance_check`), on the incoming side and, for the
receiver check, on the payout side. The replay shows it on testnet: transaction
500dff673d9360171a9fb831e6e0a882a449729b8448a9ca6da5a3b8bd885eaa, where a copy
of the Pawl pool paid 90.6610893 XLM for 100 LIAR that never arrived. The guard also does nothing about pool
math bugs, bad prices, or a compromised admin key.
