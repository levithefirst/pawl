//! The replica coin on its own: each mode moves what its table says, and
//! every transfer event claims the full amount.

mod common;
use common::*;
use liar_token::Mode;
use soroban_sdk::testutils::{Address as _, Events as _};
use soroban_sdk::{Address, Event};

const AMT: i128 = 100 * ONE;

/// Sends AMT from a fresh holder in `mode` to a fresh receiver. Returns
/// (real moved to receiver, receiver's reported balance, sender's real loss).
fn send(w: &World, mode: Mode) -> (i128, i128, i128) {
    let from = w.attacker(mode, AMT);
    let to = Address::generate(&w.env);
    w.liar.transfer(&from, &to, &AMT);
    let event = liar_token::Transfer {
        from: from.clone(),
        to: to.clone(),
        amount: AMT,
    };
    assert!(
        w.env
            .events()
            .all()
            .filter_by_contract(&w.liar.address)
            .events()
            .contains(&event.to_xdr(&w.env, &w.liar.address)),
        "the event claims the full amount"
    );
    (
        w.liar.real_balance(&to),
        w.liar.balance(&to),
        AMT - w.liar.real_balance(&from),
    )
}

#[test]
fn honest_moves_everything() {
    assert_eq!(send(&World::new(), Mode::Honest), (AMT, AMT, AMT));
}
#[test]
fn phantom_moves_nothing() {
    assert_eq!(send(&World::new(), Mode::PhantomTransfer), (0, 0, 0));
}
#[test]
fn short_moves_one_stroop() {
    assert_eq!(send(&World::new(), Mode::ShortTransfer), (1, 1, 1));
}
#[test]
fn skim_moves_ninety_percent() {
    assert_eq!(
        send(&World::new(), Mode::SkimTransfer),
        (AMT * 9 / 10, AMT * 9 / 10, AMT * 9 / 10)
    );
}
#[test]
fn misdirected_sends_to_the_sink() {
    let w = World::new();
    assert_eq!(send(&w, Mode::Misdirected), (0, 0, AMT));
    assert_eq!(w.liar.real_balance(&w.sink), AMT);
}
#[test]
fn full_liar_reports_a_balance_that_never_arrived() {
    assert_eq!(send(&World::new(), Mode::FullLiar), (0, AMT, 0));
}

#[test]
fn clear_phantom_removes_the_full_liar_inflation() {
    let w = World::new();
    let from = w.attacker(Mode::FullLiar, AMT);
    let to = Address::generate(&w.env);
    w.liar.mint(&to, &(5 * ONE));
    w.liar.transfer(&from, &to, &AMT);
    assert_eq!(w.liar.balance(&to), 5 * ONE + AMT);
    w.liar.clear_phantom(&to);
    assert_eq!(
        w.liar.balance(&to),
        5 * ONE,
        "balance() reports the real holdings again"
    );
    assert_eq!(w.liar.real_balance(&to), 5 * ONE);
}

#[test]
fn mode_is_per_sender_with_a_default() {
    let w = World::new();
    let a = w.attacker(Mode::PhantomTransfer, 0);
    let b = Address::generate(&w.env);
    assert_eq!(w.liar.mode_of(&a), Mode::PhantomTransfer);
    assert_eq!(w.liar.mode_of(&b), Mode::Honest);
    w.liar.set_default_mode(&Mode::SkimTransfer);
    assert_eq!(w.liar.mode_of(&b), Mode::SkimTransfer);
    assert_eq!(w.liar.mode_of(&a), Mode::PhantomTransfer);
}

#[test]
fn negative_and_overdrawn_transfers_fail() {
    let w = World::new();
    let a = w.attacker(Mode::Honest, 10);
    let b = Address::generate(&w.env);
    assert!(w.liar.try_transfer(&a, &b, &-1).is_err());
    assert!(w.liar.try_transfer(&a, &b, &11).is_err());
}

#[test]
fn allowance_is_spent_by_transfer_from() {
    let w = World::new();
    let owner = w.attacker(Mode::Honest, AMT);
    let spender = Address::generate(&w.env);
    let to = Address::generate(&w.env);
    let until = w.env.ledger().sequence() + 100;
    w.liar.approve(&owner, &spender, &AMT, &until);
    w.liar.transfer_from(&spender, &owner, &to, &(AMT / 4));
    assert_eq!(w.liar.allowance(&owner, &spender), AMT * 3 / 4);
    assert!(w
        .liar
        .try_transfer_from(&spender, &owner, &to, &AMT)
        .is_err());
    assert_eq!(w.liar.real_balance(&to), AMT / 4);
}

#[test]
fn metadata() {
    let w = World::new();
    assert_eq!(w.liar.decimals(), 7);
    assert_eq!(
        w.liar.symbol(),
        soroban_sdk::String::from_str(&w.env, "LIAR")
    );
}
