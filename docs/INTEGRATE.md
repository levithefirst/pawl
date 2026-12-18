# Use Pawl in your pool

Pawl is a small Rust library (`crates/pawl_guard`) for Soroban pools. It wraps
the two coin transfers in your swap and checks your pool's own balances around
them. It is demo code for Stellar testnet and is not audited.

The steps below are short enough to follow in one sitting (about 15 minutes
is the aim). Only your swap function changes.

## Steps

**1. Add the crate.** One line in your pool's `Cargo.toml`, a git dependency
pinned to a commit of this repo (the guard has not changed since this one):

```toml
pawl_guard = { git = "https://github.com/levithefirst/pawl", rev = "e6ac64491c541fdb5404c203931d7f615bde02aa" }
```

Cargo fetches it from the public repository. Pin a commit (`rev`) or a tag (`tag`), never a branch, so the guard you
tested is the guard you ship. I checked this form by building a small
Soroban contract with `stellar contract build` against the same commit (from a
local clone, because the repo was private then). Your contract needs
`soroban-sdk = "=30.0.0"`, the version the guard is built with, and
`overflow-checks = true` in `[profile.release]`, which the Stellar CLI asks
for anyway.

Working inside this repo (a new pool under `contracts/`), use the path form
instead:

```toml
pawl_guard = { path = "../../crates/pawl_guard" }
```

**2. Replace the incoming transfer** with `measured_transfer_in`, and keep the
amount it returns: that is what really arrived.

**3. Price from what arrived, never from the claim.** Pass that returned
amount to your pricing function and to your reserve bookkeeping. If you
measure but still price from the claim, the check refuses short transfers but
the reason to send one is still there.

**4. Replace the outgoing transfer** with `checked_transfer_out_received` (or
`checked_transfer_out`, see "The receiver check" below).

This is the whole change in this repo, from the ordinary pool
(`contracts/pool_plain`) to the guarded one (`contracts/pool_pawl`):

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

**5. Map the errors** so `?` works. Add `From<pawl_guard::PawlError>` for your
error type, keeping the codes (this repo: `crates/pool_core`, 11 lines):

```rust
impl From<PawlError> for PoolError {
    fn from(e: PawlError) -> Self {
        match e {
            PawlError::BalanceMismatch => PoolError::BalanceMismatch,
            PawlError::PayoutMismatch => PoolError::PayoutMismatch,
            PawlError::GuardMathOverflow => PoolError::GuardMathOverflow,
            PawlError::NonPositiveAmount => PoolError::NonPositiveAmount,
            PawlError::ReceiverMismatch => PoolError::ReceiverMismatch,
        }
    }
}
```

**6. Test it with a coin that lies.** Run your pool's tests, then one swap
with a coin whose `transfer` moves less than it claims. It must fail with 100
and move nothing. This repo's `contracts/liar_token` does that per sender, and
`crates/attack_tests` shows the tests.

**7. Check a coin before you list it:** `npm run pawl-check -- <contract id>`
(see the end of this page).

A worked example in a pool written by someone else, without the crate (the
same checks written inline in one function, `do_swap`, +41/-27 plus 4 lines for error codes 333 and 334):
`examples/phoenix-pool/pawl-guard.patch`.

## Which tokens it fits

The guard compares what a coin says it moved with what the pool's own balance
shows. That decides which coins it fits:

- **Honest standard tokens and Stellar Asset Contracts (SACs) pass.** A coin
  that moves exactly what `transfer` is asked to move never trips the guard.
  `pawl-check` gives PASS on native XLM's SAC and on the honest test token
  (`data/pawl-check-results.txt`), and on 22 of the 25 third party testnet
  tokens in the README's scan (the other 3 were UNKNOWN, not SUSPECT).
- **Fee-on-transfer and other short-delivering tokens are refused with #100,
  by design.** If a coin keeps part of every transfer, less arrives than was
  claimed, and the guard cannot tell a fee from a lie. A pool team that wants
  to list such a coin has two honest options: keep it out of the guarded pool
  (a separate pool, with its own risk stated to traders), or change the pool
  so the trader states what is expected to arrive after the coin's fee and the
  guard measures against that (the measured amount is still what prices the
  swap). Do not loosen the check by a tolerance: a lie smaller than the
  tolerance would then be paid every time.
- **Rebasing or elastic supply coins are untested.** The guard compares
  balances it reads inside one transaction, so a rebase that lands in another
  transaction does not enter the comparison. A coin that moves balances as a
  side effect of `transfer` is read like a fee or a lie. No test here covers
  such a coin, so do not list one without your own test and a `pawl-check` run.
- **A coin that also lies in `balance()` (FullLiar) is out of scope.** It can
  make both readings agree with its claim, so no check that asks the coin can
  catch it. See "What the guard cannot catch" and the checklist below.

### Checklist for the FullLiar limit

The guard cannot help here, so this is up to the pool team:

1. List only coins whose code you have read: an allowlist of token contract
   WASM hashes, not just contract ids, so an upgraded contract has to be
   approved again.
2. Run `npm run pawl-check -- <contract id>` before listing, and again after
   any upgrade of the coin. Anything but PASS means do not list.
3. Prefer SACs (classic Stellar assets wrapped by the network), whose
   `transfer` and `balance` the network itself implements.
4. Watch reserves against an independent source (for example the coin's
   events or a separate indexer), and pause the pool if they drift.
5. Cap the size of a single swap, so one bad coin cannot empty a pool in one
   transaction.
6. Keep the guard in the pool anyway: it still stops every coin that lies in
   `transfer` but not in `balance()`.

## Error codes, and what to do about each

Every one of these makes Soroban roll back the whole transaction, so a refused
swap moves nothing. There is nothing to undo on chain.

| Code | Name | When | What to do |
|---|---|---|---|
| 100 | `BalanceMismatch` | Less of the incoming coin arrived than was claimed | Treat the coin as unsafe to list. Run `pawl-check` on it. A coin that charges a fee on transfer also lands here, always: the guard cannot price a claim the coin does not deliver |
| 101 | `PayoutMismatch` | Your pool's balance of the outgoing coin did not fall by exactly the payout | The outgoing coin misbehaves. Stop listing it and run `pawl-check` on it |
| 102 | `GuardMathOverflow` | A balance difference does not fit in `i128` | Only a coin that reports absurd balances gets here. Treat it as 101 |
| 103 | `NonPositiveAmount` | A claim or payout of 0 or less, refused before the coin is called | From a trader: fix the client so it sends only amounts above 0. From a payout of 0: the swap was too small to pay anything; ask for a larger amount |
| 104 | `ReceiverMismatch` | The trader's balance of the outgoing coin did not rise by exactly the payout | The outgoing coin burns or forwards part of the payment on arrival. See "The receiver check" |

Show the code to the trader in plain words (for example "This coin did not
deliver what it claimed"), and log the coin's contract id.

## Reference

### The receiver check

`checked_transfer_out_received` also reads the receiver's balance before and
after the payout. It catches an outgoing coin that charges a fee or burns part
of the payment on arrival (test: `receiver_check_catches_a_fee_burning_out_coin`).
It costs two more `balance()` calls: +103,245 CPU instructions and +19,033
bytes of memory on the host cost model (`docs/COST.md`). `pool_pawl` uses it.

Use `checked_transfer_out` instead (pool side check only) if you list, on
purpose, a coin that takes its fee from somewhere else, sends the receiver
more than the payout, or forwards the payment on arrival.

Paying a trader contract that forwards the payout, tested in
`crates/attack_tests/tests/receiver_forwarding.rs`:

| Case | Result |
|---|---|
| The trader contract calls `swap`, then forwards the payout in the same call | Works. The forward runs after the guard's second read |
| The coin itself moves the payout on from the receiver during `transfer` | Refused with 104. The swap rolls back |
| The coin calls the trader back during `transfer` so it can forward at once | Fails with `Error(Context, InvalidAction)` ("Contract re-entry is not allowed"). The swap rolls back |

### What it costs

Measured on testnet with the same honest swap on both pools (`docs/COST.md`):
minimum resource fee +585 stroops per swap (+3.2%), CPU +1,137,797
instructions (+70.1%), one more ledger entry read, memory +231,557 bytes
(+9.4%, host cost model).

### pawl-check

```sh
npm run pawl-check -- <contract id>
```

It simulates small transfers of the coin into a probe contract on testnet and
compares what each transfer claims with what each balance shows, including one
negative transfer that a correct coin must refuse. Nothing is signed or sent.
Exit code 0 is PASS, 2 is SUSPECT, 3 is UNKNOWN. See `docs/PAWL-CHECK.md`.

pawl-check is a probe, not a proof. A coin can pass it and still lie later,
for example only for some senders or after a certain date. Keep the guard in
the pool either way.

### What the guard cannot catch

A coin whose `balance()` lies in step with its `transfer()` passes the check
(test: `full_liar_fools_balance_check`), on the incoming side and, for the
receiver check, on the payout side. No check that asks the coin can catch a
coin that lies about every number it reports. The replay shows it on testnet:
transaction 500dff673d9360171a9fb831e6e0a882a449729b8448a9ca6da5a3b8bd885eaa,
where a copy of the Pawl pool paid 90.6610893 XLM for 100 LIAR that never
arrived. The guard also does nothing about pool math bugs, bad prices, or a
compromised admin key.
