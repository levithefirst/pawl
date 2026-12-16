//! Each pool gets the same lying deposit. The plain pool pays for coins that
//! never arrived; the Pawl pool refuses with BalanceMismatch (code 100) and
//! nothing changes. FullLiar is the measured exception, see the last tests.

mod common;
use common::*;
use liar_token::Mode;
use pool_core::PoolError;

const CLAIM: i128 = 100 * ONE;

/// Runs one lying deposit of CLAIM into `pool`. Returns the payout result and
/// the snapshots before and after.
fn attack(
    w: &World,
    pool: &PoolClient,
    mode: Mode,
) -> (Result<i128, PoolError>, Snapshot, Snapshot) {
    let attacker = w.attacker(mode, CLAIM);
    let before = w.snapshot(pool);
    let res = match pool.try_swap(&attacker, &w.liar.address, &CLAIM, &0) {
        Ok(Ok(out)) => Ok(out),
        Err(Ok(e)) => Err(e),
        other => panic!("unexpected host result: {other:?}"),
    };
    let after = w.snapshot(pool);
    if let Ok(out) = res {
        assert_eq!(
            w.xlm.balance(&attacker),
            out,
            "attacker received the payout"
        );
    }
    (res, before, after)
}

fn plain_pool_loses(mode: Mode, expected_real_in: i128) {
    let w = World::new();
    let (res, before, after) = attack(&w, &w.plain, mode);
    let out = res.expect("plain pool accepts the lying deposit");
    assert!(out > 0);
    // It paid real XLM out...
    assert_eq!(after.real_xlm, before.real_xlm - out);
    // ...booked the full claim as if it arrived...
    assert_eq!(after.reserve_liar, before.reserve_liar + CLAIM);
    // ...but only `expected_real_in` really arrived.
    assert_eq!(after.real_liar - before.real_liar, expected_real_in);
    assert!(expected_real_in < CLAIM);
    // Its books no longer match its holdings: the gap is the loss.
    assert!(after.reserve_liar > after.real_liar);
}

fn pawl_pool_refuses(mode: Mode) {
    let w = World::new();
    let (res, before, after) = attack(&w, &w.pawl, mode);
    assert_eq!(res, Err(PoolError::BalanceMismatch));
    assert_eq!(before, after, "a refused swap changes nothing");
}

#[test]
fn plain_pool_pays_for_phantom_transfer() {
    plain_pool_loses(Mode::PhantomTransfer, 0);
}
#[test]
fn plain_pool_pays_for_short_transfer() {
    plain_pool_loses(Mode::ShortTransfer, 1);
}
#[test]
fn plain_pool_pays_for_skim_transfer() {
    plain_pool_loses(Mode::SkimTransfer, CLAIM * 90 / 100);
}
#[test]
fn plain_pool_pays_for_misdirected_transfer() {
    plain_pool_loses(Mode::Misdirected, 0);
}

#[test]
fn pawl_pool_refuses_phantom_transfer() {
    pawl_pool_refuses(Mode::PhantomTransfer);
}
#[test]
fn pawl_pool_refuses_short_transfer() {
    pawl_pool_refuses(Mode::ShortTransfer);
}
#[test]
fn pawl_pool_refuses_skim_transfer() {
    pawl_pool_refuses(Mode::SkimTransfer);
}
#[test]
fn pawl_pool_refuses_misdirected_transfer() {
    pawl_pool_refuses(Mode::Misdirected);
}

#[test]
fn misdirected_coins_reach_the_sink_not_the_pool() {
    let w = World::new();
    let (_, before, after) = attack(&w, &w.plain, Mode::Misdirected);
    assert_eq!(w.liar.real_balance(&w.sink), CLAIM);
    assert_eq!(after.real_liar, before.real_liar);
}

/// HONEST LIMIT, measured: a coin whose balance() lies in step with its
/// transfer() passes the balance check. The Pawl pool pays out real XLM for
/// LIAR that never really arrived, exactly like the plain pool.
#[test]
fn full_liar_fools_balance_check() {
    let w = World::new();
    let (res, before, after) = attack(&w, &w.pawl, Mode::FullLiar);
    let out = res.expect("measured: the Pawl pool ACCEPTS a FullLiar deposit");
    assert!(out > 0);
    assert_eq!(
        after.real_xlm,
        before.real_xlm - out,
        "real XLM left the pool"
    );
    assert_eq!(
        after.reported_liar - before.reported_liar,
        CLAIM,
        "balance() agrees with the claim"
    );
    assert_eq!(after.real_liar, before.real_liar, "nothing really arrived");
}

/// The demo's reset after the known limit run: the fooled pool's reported
/// LIAR includes 100 that never arrived, so `reseed` (which hands back what
/// `balance()` reports) fails until the admin clears that inflation.
#[test]
fn after_a_full_liar_swap_the_pool_resets_only_once_the_phantom_is_cleared() {
    let w = World::new();
    let (res, _, _) = attack(&w, &w.pawl, Mode::FullLiar);
    assert!(res.is_ok());
    assert!(
        w.pawl.try_reseed(&SEED, &SEED).is_err(),
        "reseed cannot hand back LIAR that never arrived"
    );
    w.liar.clear_phantom(&w.pawl.address);
    w.pawl.reseed(&SEED, &SEED);
    let s = w.snapshot(&w.pawl);
    assert_eq!(
        (s.reserve_liar, s.real_liar, s.reported_liar),
        (SEED, SEED, SEED)
    );
    assert_eq!(s.real_xlm, SEED);
}

#[test]
fn full_liar_also_drains_plain_pool() {
    let w = World::new();
    let (res, before, after) = attack(&w, &w.plain, Mode::FullLiar);
    let out = res.expect("plain pool accepts");
    assert_eq!(after.real_xlm, before.real_xlm - out);
    assert_eq!(after.real_liar, before.real_liar);
}

/// Same deposit, same reserves: when nothing lies, both pools pay the same.
#[test]
fn honest_deposit_pays_the_same_in_both_pools() {
    let w = World::new();
    let (plain, _, _) = attack(&w, &w.plain, Mode::Honest);
    let (pawl, before, after) = attack(&w, &w.pawl, Mode::Honest);
    let expected = pool_math::amount_out(CLAIM, SEED, SEED, FEE_BPS).unwrap();
    assert_eq!(plain, Ok(expected));
    assert_eq!(pawl, Ok(expected));
    assert_eq!(after.real_liar - before.real_liar, CLAIM);
    assert_eq!(after.reserve_liar, after.real_liar, "books match holdings");
    assert_eq!(after.reserve_xlm, after.real_xlm);
}
