<!-- Draft for manual review. Not submitted. Target: stellar/soroban-examples, main,
     patch made against 2c482d3eafba836731fcde04569bf07aeac0aeaa. -->

Title: liquidity_pool: check how much of the sold token arrived in swap

### What

`swap` now reads the pool's balance of the sold token before and after the
transfer, and panics if less than `sell_amount` arrived. Two tests use a small
token whose `transfer` can report success without moving anything.

### Why

A token's `transfer` can return without error and still move less than asked: a
fee on transfer, or a malicious token. The example already handles the common
case, because the invariant is computed from real balances. The new test
`swap_refuses_transfer_that_moved_nothing` passes with and without this change.

The case it does not handle is a pool holding some of the sold token outside its
reserves, for example after a direct transfer. That unbooked balance is counted
as if the swapper had just sent it, so a transfer that moved nothing still gets
paid. `swap_does_not_count_unbooked_balance_as_received` covers this. It fails on
the current code and passes with the check.

Many people start their first pool from this example, so having the check
visible next to the transfer seemed useful, with an error that says what went
wrong.

### Known limitations

- A token that also lies in `balance` passes this check. A pool cannot detect
  that from inside the swap.
- Costs two more `balance` calls per swap.
- `deposit` and `withdraw` are unchanged.

Tested with `cargo test` in `liquidity_pool` (5 passed) and `cargo fmt --check`.

levithefirst
