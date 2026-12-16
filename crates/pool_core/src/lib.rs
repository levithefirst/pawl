//! Everything `pool_plain` and `pool_pawl` share: configuration, reserves,
//! pricing, admin seeding and events. Keeping it here means the two pool
//! contracts differ only in the lines of `swap` that move coins, which is the
//! comparison the demo is about.
//!
//! Simplified for a demo: one admin provides all liquidity, there are no LP
//! shares and no deposits from other users.
#![no_std]

use pawl_guard::PawlError;
use soroban_sdk::{contracterror, contractevent, contracttype, token, Address, Env};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;

/// Pool errors. Codes 1 to 99 are pool errors; 100 and up mirror
/// [`PawlError`] one to one so a refusal shows the guard's own code on chain.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PoolError {
    NotInitialized = 1,
    InvalidAmount = 2,
    UnknownCoin = 3,
    SameCoin = 4,
    InvalidFee = 5,
    InsufficientLiquidity = 6,
    ZeroOutput = 7,
    SlippageExceeded = 8,
    MathOverflow = 9,
    /// Guard: less of the incoming coin arrived than claimed.
    BalanceMismatch = 100,
    /// Guard: the outgoing coin balance did not fall by exactly the payout.
    PayoutMismatch = 101,
    /// Guard: a balance difference did not fit in `i128`.
    GuardMathOverflow = 102,
    /// Guard: the claim or the payout was 0 or less.
    NonPositiveAmount = 103,
    /// Guard: the receiver did not get exactly the payout.
    ReceiverMismatch = 104,
}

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

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub coin_a: Address,
    pub coin_b: Address,
    pub fee_bps: u32,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Reserves {
    pub a: i128,
    pub b: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Reserves,
}

/// One direction of a swap, resolved from the incoming coin.
#[derive(Clone, Debug)]
pub struct Side {
    pub coin_out: Address,
    pub in_is_a: bool,
    pub reserve_in: i128,
    pub reserve_out: i128,
}

/// Emitted on every completed swap. `amount_in_claimed` is what the caller
/// said it sent; `amount_in_credited` is what the pool booked into reserves.
/// In the plain pool they are the size of the claim (it trusts the claim).
#[contractevent]
pub struct Swap {
    #[topic]
    pub user: Address,
    #[topic]
    pub coin_in: Address,
    pub amount_in_claimed: i128,
    pub amount_in_credited: i128,
    pub amount_out: i128,
}

/// Emitted when the admin (re)seeds the pool.
#[contractevent]
pub struct Seeded {
    pub reserve_a: i128,
    pub reserve_b: i128,
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

pub fn init(
    env: &Env,
    admin: Address,
    coin_a: Address,
    coin_b: Address,
    fee_bps: u32,
) -> Result<(), PoolError> {
    if coin_a == coin_b {
        return Err(PoolError::SameCoin);
    }
    if fee_bps > pool_math::MAX_FEE_BPS {
        return Err(PoolError::InvalidFee);
    }
    let storage = env.storage().instance();
    storage.set(
        &DataKey::Config,
        &Config {
            admin,
            coin_a,
            coin_b,
            fee_bps,
        },
    );
    storage.set(&DataKey::Reserves, &Reserves::default());
    bump(env);
    Ok(())
}

pub fn config(env: &Env) -> Result<Config, PoolError> {
    bump(env);
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(PoolError::NotInitialized)
}

pub fn reserves(env: &Env) -> Reserves {
    env.storage()
        .instance()
        .get(&DataKey::Reserves)
        .unwrap_or_default()
}

fn set_reserves(env: &Env, r: &Reserves) {
    env.storage().instance().set(&DataKey::Reserves, r);
}

pub fn check_amount(amount: i128) -> Result<(), PoolError> {
    if amount <= 0 {
        return Err(PoolError::InvalidAmount);
    }
    Ok(())
}

/// Resolves which coin goes out and the reserves on each side.
pub fn side(env: &Env, cfg: &Config, coin_in: &Address) -> Result<Side, PoolError> {
    let r = reserves(env);
    if *coin_in == cfg.coin_a {
        Ok(Side {
            coin_out: cfg.coin_b.clone(),
            in_is_a: true,
            reserve_in: r.a,
            reserve_out: r.b,
        })
    } else if *coin_in == cfg.coin_b {
        Ok(Side {
            coin_out: cfg.coin_a.clone(),
            in_is_a: false,
            reserve_in: r.b,
            reserve_out: r.a,
        })
    } else {
        Err(PoolError::UnknownCoin)
    }
}

/// Prices `amount_in` against the stored reserves and applies the caller's
/// minimum. The result is always strictly between 0 and the outgoing reserve.
pub fn quote(side: &Side, amount_in: i128, fee_bps: u32, min_out: i128) -> Result<i128, PoolError> {
    check_amount(amount_in)?;
    if side.reserve_in <= 0 || side.reserve_out <= 0 {
        return Err(PoolError::InsufficientLiquidity);
    }
    let out = pool_math::amount_out(amount_in, side.reserve_in, side.reserve_out, fee_bps)
        .ok_or(PoolError::MathOverflow)?;
    if out <= 0 {
        return Err(PoolError::ZeroOutput);
    }
    if out >= side.reserve_out {
        return Err(PoolError::InsufficientLiquidity);
    }
    if out < min_out {
        return Err(PoolError::SlippageExceeded);
    }
    Ok(out)
}

/// Books a finished swap into reserves and emits [`Swap`].
pub fn commit(
    env: &Env,
    user: &Address,
    coin_in: &Address,
    side: &Side,
    claimed_in: i128,
    credited_in: i128,
    amount_out: i128,
) -> Result<(), PoolError> {
    let new_in = side
        .reserve_in
        .checked_add(credited_in)
        .ok_or(PoolError::MathOverflow)?;
    let new_out = side
        .reserve_out
        .checked_sub(amount_out)
        .ok_or(PoolError::MathOverflow)?;
    let r = if side.in_is_a {
        Reserves {
            a: new_in,
            b: new_out,
        }
    } else {
        Reserves {
            a: new_out,
            b: new_in,
        }
    };
    set_reserves(env, &r);
    Swap {
        user: user.clone(),
        coin_in: coin_in.clone(),
        amount_in_claimed: claimed_in,
        amount_in_credited: credited_in,
        amount_out,
    }
    .publish(env);
    Ok(())
}

/// Admin only, demo helper. Sends everything the pool really holds back to
/// the admin, then pulls `amount_a` and `amount_b` from the admin and sets the
/// reserves to exactly those amounts. Used by setup and by `npm run reset`.
///
/// Uses the coins' own `transfer` and `balance`, so it should only be called
/// with honest coins and an admin whose lie mode is Honest.
pub fn reseed(env: &Env, amount_a: i128, amount_b: i128) -> Result<Reserves, PoolError> {
    let cfg = config(env)?;
    cfg.admin.require_auth();
    check_amount(amount_a)?;
    check_amount(amount_b)?;
    let me = env.current_contract_address();
    for coin in [&cfg.coin_a, &cfg.coin_b] {
        let client = token::Client::new(env, coin);
        let held = client.balance(&me);
        if held > 0 {
            client.transfer(&me, &cfg.admin, &held);
        }
    }
    token::Client::new(env, &cfg.coin_a).transfer(&cfg.admin, &me, &amount_a);
    token::Client::new(env, &cfg.coin_b).transfer(&cfg.admin, &me, &amount_b);
    let r = Reserves {
        a: amount_a,
        b: amount_b,
    };
    set_reserves(env, &r);
    Seeded {
        reserve_a: amount_a,
        reserve_b: amount_b,
    }
    .publish(env);
    Ok(r)
}
