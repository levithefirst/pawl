//! `pool_plain`: an ordinary two coin constant product pool with NO balance
//! check. This is the vulnerable shape the demo attacks.
//!
//! `swap` asks the incoming coin to transfer `amount_in` and then trusts that
//! it did. A coin that lies about the transfer is paid out of the other
//! reserve for coins that never arrived.
//!
//! Demo contract for Stellar testnet. Everything except the lines of `swap`
//! that move coins lives in `pool_core` and is shared with `pool_pawl`.
#![no_std]

use pool_core::{Config, PoolError, Reserves};
use soroban_sdk::{contract, contractimpl, token, Address, Env};

#[contract]
pub struct PoolPlain;

#[contractimpl]
impl PoolPlain {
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
        let cfg = pool_core::config(&env)?;
        let side = pool_core::side(&env, &cfg, &coin_in)?;
        let me = env.current_contract_address();

        // VULNERABLE (replica of the bug type, not any real pool's code):
        // 1. no check that `amount_in` is above 0 before calling transfer, so
        //    a coin that treats a negative transfer as a no-op reports success;
        // 2. the price comes from the size of the claim (a sign slip), so a
        //    claim of -100 is paid like a deposit of 100;
        // 3. it trusts that the coin moved what it claimed.
        token::Client::new(&env, &coin_in).transfer(&user, &me, &amount_in);
        let claimed =
            i128::try_from(amount_in.unsigned_abs()).map_err(|_| PoolError::MathOverflow)?;
        let amount_out = pool_core::quote(&side, claimed, cfg.fee_bps, min_out)?;
        token::Client::new(&env, &side.coin_out).transfer(&me, &user, &amount_out);

        pool_core::commit(&env, &user, &coin_in, &side, amount_in, claimed, amount_out)?;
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
