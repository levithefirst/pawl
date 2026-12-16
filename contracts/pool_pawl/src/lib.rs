//! `pool_pawl`: the same constant product pool as `pool_plain`, plus the
//! Pawl guard in `swap`.
//!
//! The pool measures its own balance of the incoming coin before and after
//! the transfer and refuses (`PoolError::BalanceMismatch`, code 100) if less
//! arrived than the caller claimed. It prices the swap from what arrived,
//! never from the claim, and checks its outgoing balance fell by exactly the
//! payout (`PoolError::PayoutMismatch`, code 101) and the trader's balance
//! rose by exactly the payout (`PoolError::ReceiverMismatch`, code 104). A
//! claim of 0 or less is refused by the guard before the coin is called
//! (`PoolError::NonPositiveAmount`, code 103). Soroban rolls back the whole
//! transaction on an error, so a refused swap moves nothing.
//!
//! Known limit: a coin whose `balance()` lies in step with its `transfer()`
//! passes the check. See the test `full_liar_fools_balance_check`.
//!
//! Demo contract for Stellar testnet. Everything except the lines of `swap`
//! that move coins lives in `pool_core` and is shared with `pool_plain`.
#![no_std]

use pool_core::{Config, PoolError, Reserves};
use soroban_sdk::{contract, contractimpl, Address, Env};

/// Whether `swap` checks the receiver's side of the payout too
/// (`pawl_guard::checked_transfer_out_received`).
pub const USES_RECEIVER_CHECK: bool = true;

#[contract]
pub struct PoolPawl;

#[contractimpl]
impl PoolPawl {
    pub fn __constructor(
        env: Env,
        admin: Address,
        coin_a: Address,
        coin_b: Address,
        fee_bps: u32,
    ) -> Result<(), PoolError> {
        pool_core::init(&env, admin, coin_a, coin_b, fee_bps)
    }

    /// Swaps `amount_in` of `coin_in` for the other coin. Returns the payout.
    pub fn swap(
        env: Env,
        user: Address,
        coin_in: Address,
        amount_in: i128,
        min_out: i128,
    ) -> Result<i128, PoolError> {
        user.require_auth();
        // No pool level amount check here on purpose: the guard refuses a
        // claim of 0 or less itself (NonPositiveAmount), so this pool is the
        // plain pool's shape plus the five guard lines and nothing else.
        let cfg = pool_core::config(&env)?;
        let side = pool_core::side(&env, &cfg, &coin_in)?;

        // pawl-guard-snippet:start
        // Pawl guard: price and book only what arrived, check what left and landed.
        let got = pawl_guard::measured_transfer_in(&env, &coin_in, &user, amount_in)?;
        let amount_out = pool_core::quote(&side, got, cfg.fee_bps, min_out)?;
        pawl_guard::checked_transfer_out_received(&env, &side.coin_out, &user, amount_out)?;
        pool_core::commit(&env, &user, &coin_in, &side, amount_in, got, amount_out)?;
        // pawl-guard-snippet:end
        Ok(amount_out)
    }

    /// Price of a swap at current reserves, without moving anything.
    pub fn quote(env: Env, coin_in: Address, amount_in: i128) -> Result<i128, PoolError> {
        let cfg = pool_core::config(&env)?;
        let side = pool_core::side(&env, &cfg, &coin_in)?;
        pool_core::quote(&side, amount_in, cfg.fee_bps, 0)
    }

    pub fn reserves(env: Env) -> Reserves {
        pool_core::reserves(&env)
    }

    pub fn config(env: Env) -> Result<Config, PoolError> {
        pool_core::config(&env)
    }

    /// Admin only, demo helper: return all holdings to the admin and reseed.
    pub fn reseed(env: Env, amount_a: i128, amount_b: i128) -> Result<Reserves, PoolError> {
        pool_core::reseed(&env, amount_a, amount_b)
    }
}
