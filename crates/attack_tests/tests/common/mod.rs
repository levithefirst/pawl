//! Shared fixture: one lying coin (LIAR), native XLM as a Stellar Asset
//! Contract, and both pools seeded with the same reserves.
#![allow(dead_code)]

use liar_token::{LiarToken, LiarTokenClient, Mode};
use pool_pawl::PoolPawl;
use pool_plain::{PoolPlain, PoolPlainClient};
use soroban_sdk::testutils::Address as _;
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{Address, Env, String};

/// 1 coin with 7 decimals.
pub const ONE: i128 = 10_000_000;
/// Reserves each pool starts with, on both sides (same as the testnet setup).
pub const SEED: i128 = 1_000 * ONE;
pub const FEE_BPS: u32 = 30;

/// Both pools expose the same contract interface, so one client type drives
/// either one. The contract behind the address decides the behaviour.
pub type PoolClient<'a> = PoolPlainClient<'a>;

pub struct World<'a> {
    pub env: Env,
    pub admin: Address,
    pub sink: Address,
    pub liar: LiarTokenClient<'a>,
    pub xlm: TokenClient<'a>,
    pub xlm_admin: StellarAssetClient<'a>,
    pub plain: PoolClient<'a>,
    pub pawl: PoolClient<'a>,
}

impl<'a> World<'a> {
    pub fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        // Allow long attack sequences in one test without hitting the
        // default per test invocation budget.
        env.cost_estimate().budget().reset_unlimited();

        let admin = Address::generate(&env);
        let sink = Address::generate(&env);

        let liar_id = env.register(
            LiarToken,
            (
                admin.clone(),
                String::from_str(&env, "Liar Test Coin"),
                String::from_str(&env, "LIAR"),
                7u32,
                Mode::Honest,
            ),
        );
        let liar = LiarTokenClient::new(&env, &liar_id);
        liar.set_sink(&sink);

        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let xlm = TokenClient::new(&env, &sac.address());
        let xlm_admin = StellarAssetClient::new(&env, &sac.address());

        let plain_id = env.register(
            PoolPlain,
            (admin.clone(), liar_id.clone(), sac.address(), FEE_BPS),
        );
        let pawl_id = env.register(
            PoolPawl,
            (admin.clone(), liar_id.clone(), sac.address(), FEE_BPS),
        );
        let plain = PoolClient::new(&env, &plain_id);
        let pawl = PoolClient::new(&env, &pawl_id);

        liar.mint(&admin, &(10 * SEED));
        xlm_admin.mint(&admin, &(10 * SEED));
        plain.reseed(&SEED, &SEED);
        pawl.reseed(&SEED, &SEED);

        World {
            env,
            admin,
            sink,
            liar,
            xlm,
            xlm_admin,
            plain,
            pawl,
        }
    }

    /// A fresh account whose LIAR transfers lie in `mode`, holding `liar_balance` real LIAR.
    pub fn attacker(&self, mode: Mode, liar_balance: i128) -> Address {
        let a = Address::generate(&self.env);
        self.liar.set_mode_for(&a, &mode);
        if liar_balance > 0 {
            self.liar.mint(&a, &liar_balance);
        }
        a
    }

    /// An honest user holding both coins.
    pub fn honest_user(&self) -> Address {
        let u = Address::generate(&self.env);
        self.liar.mint(&u, &(100 * ONE));
        self.xlm_admin.mint(&u, &(100 * ONE));
        u
    }

    pub fn snapshot(&self, pool: &PoolClient) -> Snapshot {
        let r = pool.reserves();
        Snapshot {
            reserve_liar: r.a,
            reserve_xlm: r.b,
            real_liar: self.liar.real_balance(&pool.address),
            reported_liar: self.liar.balance(&pool.address),
            real_xlm: self.xlm.balance(&pool.address),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Snapshot {
    /// Reserves as the pool has booked them.
    pub reserve_liar: i128,
    pub reserve_xlm: i128,
    /// What the pool really holds.
    pub real_liar: i128,
    /// What the LIAR coin reports the pool holds.
    pub reported_liar: i128,
    pub real_xlm: i128,
}
