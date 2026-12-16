//! `pawl_probe`: the measurement behind `pawl-check`.
//!
//! `measure` reads both balances, asks the coin to transfer, and reads both
//! balances again, all inside one call. `pawl-check` only ever SIMULATES it,
//! so a check costs nothing and moves nothing. It has no storage and no
//! admin. Simulation records the sender's authorization without checking a
//! signature, which is why a check can use any address that holds the coin.
//!
//! `measure` extends the probe's own instance TTL on every call. Note that a
//! simulated call does not persist that extension; `npm run extend` (a real
//! ExtendFootprintTTL transaction) is what keeps the deployed probe alive.
#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, token, Address, Env};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Measurement {
    pub claimed: i128,
    pub from_before: i128,
    pub from_after: i128,
    pub to_before: i128,
    pub to_after: i128,
}

/// Ledgers in one day at about 5 seconds per ledger.
const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;

#[contract]
pub struct PawlProbe;

#[contractimpl]
impl PawlProbe {
    pub fn measure(
        env: Env,
        coin: Address,
        from: Address,
        to: Address,
        amount: i128,
    ) -> Measurement {
        // Ask for the sender's authorization at the root of the call, so it
        // also covers the coin's own transfer below.
        from.require_auth();
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        let c = token::Client::new(&env, &coin);
        let from_before = c.balance(&from);
        let to_before = c.balance(&to);
        c.transfer(&from, &to, &amount);
        Measurement {
            claimed: amount,
            from_before,
            from_after: c.balance(&from),
            to_before,
            to_after: c.balance(&to),
        }
    }
}
