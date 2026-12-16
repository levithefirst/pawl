//! `pawl_guard`: pay out only for coins that really arrived.
//!
//! A pool that does `coin_in.transfer(user, pool, amount_in)` and then prices
//! the swap from `amount_in` trusts the coin to have moved what it claimed. A
//! coin that lies (moves nothing, moves less, moves it elsewhere) drains such
//! a pool. The guard measures instead of trusting:
//!
//! 1. [`measured_transfer_in`]: read the pool's own balance of the incoming
//!    coin, call `transfer`, read it again, and fail with
//!    [`PawlError::BalanceMismatch`] if less than the claim arrived. Returns
//!    the amount that arrived, which is what the pool must price from.
//! 2. [`checked_transfer_out`]: pay out, then check the pool's balance of the
//!    outgoing coin fell by exactly the payout, else
//!    [`PawlError::PayoutMismatch`].
//!
//! Soroban rolls back every state change of a failed transaction, so returning
//! one of these errors from a contract function cancels the whole swap in the
//! same transaction: nothing is paid, nothing is recorded.
//!
//! Limit (measured in `pool_pawl`'s test `full_liar_fools_balance_check`): the
//! guard trusts `balance()`. A coin whose `balance()` lies in step with its
//! `transfer()` passes the check.
#![no_std]

use soroban_sdk::{contracterror, token, Address, Env};

/// Errors raised by the guard. Codes are stable and start at 100 so they do
/// not collide with a pool's own error codes (a pool can map them 1 to 1).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PawlError {
    /// Less of the incoming coin arrived than the caller claimed.
    BalanceMismatch = 100,
    /// The pool's balance of the outgoing coin did not fall by exactly the payout.
    PayoutMismatch = 101,
    /// A balance read overflowed or went backwards in a way `i128` cannot hold.
    GuardMathOverflow = 102,
}

/// Moves `claimed` of `coin` from `from` to the current contract and returns
/// how much really arrived, measured from the contract's own balance.
///
/// Fails with [`PawlError::BalanceMismatch`] if less than `claimed` arrived.
/// If more arrived (a coin that over delivers), the larger measured amount is
/// returned: it is real, and the caller prices from it.
pub fn measured_transfer_in(
    env: &Env,
    coin: &Address,
    from: &Address,
    claimed: i128,
) -> Result<i128, PawlError> {
    let me = env.current_contract_address();
    let client = token::Client::new(env, coin);
    let before = client.balance(&me);
    client.transfer(from, &me, &claimed);
    let after = client.balance(&me);
    let got = after
        .checked_sub(before)
        .ok_or(PawlError::GuardMathOverflow)?;
    if got < claimed {
        return Err(PawlError::BalanceMismatch);
    }
    Ok(got)
}

/// Pays `amount` of `coin` from the current contract to `to`, then checks the
/// contract's own balance fell by exactly `amount`.
pub fn checked_transfer_out(
    env: &Env,
    coin: &Address,
    to: &Address,
    amount: i128,
) -> Result<(), PawlError> {
    let me = env.current_contract_address();
    let client = token::Client::new(env, coin);
    let before = client.balance(&me);
    client.transfer(&me, to, &amount);
    let after = client.balance(&me);
    let sent = before
        .checked_sub(after)
        .ok_or(PawlError::GuardMathOverflow)?;
    if sent != amount {
        return Err(PawlError::PayoutMismatch);
    }
    Ok(())
}
