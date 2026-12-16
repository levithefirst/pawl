//! Edge cases, honest controls and the second guard check, on both pools.

mod common;
use common::*;
use liar_token::{LiarToken, LiarTokenClient, Mode};
use pool_core::PoolError;
use pool_pawl::PoolPawl;
use pool_plain::PoolPlain;
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{Address, Env, String};

fn swap(
    pool: &PoolClient,
    user: &Address,
    coin: &Address,
    amount: i128,
    min_out: i128,
) -> Result<i128, PoolError> {
    match pool.try_swap(user, coin, &amount, &min_out) {
        Ok(Ok(v)) => Ok(v),
        Err(Ok(e)) => Err(e),
        other => panic!("unexpected host result: {other:?}"),
    }
}

/// Runs `f` against both pools and returns both results.
fn both<T>(w: &World, f: impl Fn(&PoolClient) -> T) -> (T, T) {
    (f(&w.plain), f(&w.pawl))
}

#[test]
fn zero_amount_is_refused_by_both() {
    let w = World::new();
    let u = w.honest_user();
    let (p, g) = both(&w, |pool| swap(pool, &u, &w.liar.address, 0, 0));
    // The plain pool has no amount check before transfer; its pricing step refuses 0.
    assert_eq!(p, Err(PoolError::InvalidAmount));
    // The Pawl pool is refused by the guard itself, before the coin is called.
    assert_eq!(g, Err(PoolError::NonPositiveAmount));
}

#[test]
fn negative_amount_with_an_honest_coin_is_refused_by_both() {
    let w = World::new();
    let u = w.honest_user();
    let before = (w.snapshot(&w.plain), w.snapshot(&w.pawl));
    // The plain pool calls transfer(-5): an honest coin rejects it, so the
    // whole call fails inside the coin.
    assert!(w
        .plain
        .try_swap(&u, &w.liar.address, &(-5 * ONE), &0)
        .is_err());
    // The Pawl guard refuses before the coin is called.
    assert_eq!(
        swap(&w.pawl, &u, &w.liar.address, -5 * ONE, 0),
        Err(PoolError::NonPositiveAmount)
    );
    assert_eq!(before, (w.snapshot(&w.plain), w.snapshot(&w.pawl)));
}

#[test]
fn amount_above_the_reserve_pays_less_than_the_reserve() {
    let w = World::new();
    let u = Address::generate(&w.env);
    w.liar.mint(&u, &(6 * SEED)); // enough for the swap in each pool
    let big = 3 * SEED;
    let expected = pool_math::amount_out(big, SEED, SEED, FEE_BPS).unwrap();
    let (p, g) = both(&w, |pool| swap(pool, &u, &w.liar.address, big, 0));
    assert_eq!(p, Ok(expected));
    assert_eq!(g, Ok(expected));
    assert!(expected < SEED);
}

#[test]
fn dust_that_rounds_to_zero_is_refused() {
    let w = World::new();
    let u = w.honest_user();
    let (p, g) = both(&w, |pool| swap(pool, &u, &w.liar.address, 1, 0));
    assert_eq!(p, Err(PoolError::ZeroOutput));
    assert_eq!(g, Err(PoolError::ZeroOutput));
}

#[test]
fn rounding_always_favours_the_pool() {
    let w = World::new();
    let u = w.honest_user();
    // 7,000 stroops in. After the 0.3% fee: 7000 * 9970 / 10000 = 6979 (floor).
    // Out: 1e10 * 6979 / (1e10 + 6979) = 6978.99... which floors to 6978.
    let got = swap(&w.pawl, &u, &w.liar.address, 7_000, 0).unwrap();
    assert_eq!(got, 6_978);
    assert_eq!(swap(&w.plain, &u, &w.liar.address, 7_000, 0), Ok(6_978));
}

#[test]
fn min_out_is_enforced_exactly() {
    let w = World::new();
    let u = w.honest_user();
    let amount = 10 * ONE;
    let quote = w.pawl.quote(&w.liar.address, &amount);
    assert_eq!(
        swap(&w.pawl, &u, &w.liar.address, amount, quote + 1),
        Err(PoolError::SlippageExceeded)
    );
    assert_eq!(
        swap(&w.plain, &u, &w.liar.address, amount, quote + 1),
        Err(PoolError::SlippageExceeded)
    );
    assert_eq!(swap(&w.pawl, &u, &w.liar.address, amount, quote), Ok(quote));
}

#[test]
fn min_out_above_the_reserve_is_refused() {
    let w = World::new();
    let u = w.honest_user();
    let (p, g) = both(&w, |pool| {
        swap(pool, &u, &w.liar.address, 10 * ONE, SEED + 1)
    });
    assert_eq!(p, Err(PoolError::SlippageExceeded));
    assert_eq!(g, Err(PoolError::SlippageExceeded));
}

#[test]
fn a_coin_that_is_not_in_the_pool_is_refused() {
    let w = World::new();
    let u = w.honest_user();
    let stranger = Address::generate(&w.env);
    let (p, g) = both(&w, |pool| swap(pool, &u, &stranger, 10 * ONE, 0));
    assert_eq!(p, Err(PoolError::UnknownCoin));
    assert_eq!(g, Err(PoolError::UnknownCoin));
}

#[test]
fn a_pool_cannot_have_the_same_coin_on_both_sides() {
    let w = World::new();
    let coin = w.liar.address.clone();
    let r = w.env.as_contract(&w.pawl.address, || {
        pool_core::init(&w.env, w.admin.clone(), coin.clone(), coin.clone(), FEE_BPS)
    });
    assert_eq!(r, Err(PoolError::SameCoin));
}

#[test]
fn a_fee_above_ten_percent_is_refused() {
    let w = World::new();
    let r = w.env.as_contract(&w.pawl.address, || {
        pool_core::init(
            &w.env,
            w.admin.clone(),
            w.liar.address.clone(),
            w.xlm.address.clone(),
            1_001,
        )
    });
    assert_eq!(r, Err(PoolError::InvalidFee));
}

/// No false refusals: honest swaps in both directions pay exactly the curve,
/// and the Pawl pool's books match its real holdings afterwards.
#[test]
fn honest_swaps_in_both_directions_pay_exactly_the_curve() {
    let w = World::new();
    let u = w.honest_user();
    let a = 25 * ONE;
    let liar_in = pool_math::amount_out(a, SEED, SEED, FEE_BPS).unwrap();
    assert_eq!(swap(&w.pawl, &u, &w.liar.address, a, 0), Ok(liar_in));
    let r = w.pawl.reserves();
    let xlm_in = pool_math::amount_out(a, r.b, r.a, FEE_BPS).unwrap();
    assert_eq!(swap(&w.pawl, &u, &w.xlm.address, a, 0), Ok(xlm_in));
    let s = w.snapshot(&w.pawl);
    assert_eq!(s.reserve_liar, s.real_liar);
    assert_eq!(s.reserve_xlm, s.real_xlm);
}

#[test]
fn a_refused_swap_leaves_the_user_untouched() {
    let w = World::new();
    let attacker = w.attacker(Mode::SkimTransfer, 100 * ONE);
    let liar_before = w.liar.real_balance(&attacker);
    assert_eq!(
        swap(&w.pawl, &attacker, &w.liar.address, 100 * ONE, 0),
        Err(PoolError::BalanceMismatch)
    );
    assert_eq!(w.liar.real_balance(&attacker), liar_before);
    assert_eq!(w.xlm.balance(&attacker), 0);
}

/// Second check: if the OUTGOING coin moves less than the payout, the Pawl
/// pool refuses with PayoutMismatch (101). The plain pool just short changes
/// the user.
#[test]
fn payout_that_does_not_leave_the_pool_is_refused() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let mk = |sym: &str| {
        let id = env.register(
            LiarToken,
            (
                admin.clone(),
                String::from_str(&env, sym),
                String::from_str(&env, sym),
                7u32,
                Mode::Honest,
            ),
        );
        LiarTokenClient::new(&env, &id)
    };
    let coin_in = mk("IN");
    let coin_out = mk("OUT");
    let plain = PoolClient::new(
        &env,
        &env.register(
            PoolPlain,
            (
                admin.clone(),
                coin_in.address.clone(),
                coin_out.address.clone(),
                FEE_BPS,
            ),
        ),
    );
    let pawl = PoolClient::new(
        &env,
        &env.register(
            PoolPawl,
            (
                admin.clone(),
                coin_in.address.clone(),
                coin_out.address.clone(),
                FEE_BPS,
            ),
        ),
    );
    coin_in.mint(&admin, &(10 * SEED));
    coin_out.mint(&admin, &(10 * SEED));
    plain.reseed(&SEED, &SEED);
    pawl.reseed(&SEED, &SEED);
    // The OUT coin now lies whenever a pool sends it.
    coin_out.set_mode_for(&plain.address, &Mode::ShortTransfer);
    coin_out.set_mode_for(&pawl.address, &Mode::ShortTransfer);

    let user = Address::generate(&env);
    coin_in.mint(&user, &(100 * ONE));
    let r_plain = swap(&plain, &user, &coin_in.address, 10 * ONE, 0).unwrap();
    assert!(r_plain > 1);
    assert_eq!(
        coin_out.real_balance(&user),
        1,
        "plain pool promised {r_plain} and the user got 1 stroop"
    );
    assert_eq!(
        swap(&pawl, &user, &coin_in.address, 10 * ONE, 0),
        Err(PoolError::PayoutMismatch)
    );
}
