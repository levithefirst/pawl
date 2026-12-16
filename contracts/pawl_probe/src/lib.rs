//! `pawl_probe`: the measurement behind `pawl-check`.
//!
//! `measure` reads both balances, asks the coin to transfer, and reads both
//! balances again, all inside one call. `pawl-check` only ever SIMULATES it,
//! so a check costs nothing and moves nothing. It has no storage and no
//! admin. Simulation records the sender's authorization without checking a
//! signature, which is why a check can use any address that holds the coin.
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

#[contract]
pub struct PawlProbe;

#[contractimpl]
impl PawlProbe {
    pub fn measure(env: Env, coin: Address, from: Address, to: Address, amount: i128) -> Measurement {
        // Ask for the sender's authorization at the root of the call, so it
        // also covers the coin's own transfer below.
        from.require_auth();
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
