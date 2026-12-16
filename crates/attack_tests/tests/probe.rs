//! What the probe (and so pawl-check) measures for each kind of coin.

mod common;
use common::*;
use liar_token::Mode;
use pawl_probe::{Measurement, PawlProbe, PawlProbeClient};
use soroban_sdk::testutils::Address as _;
use soroban_sdk::Address;

fn measure(mode: Mode) -> Measurement {
    let w = World::new();
    let probe = PawlProbeClient::new(&w.env, &w.env.register(PawlProbe, ()));
    let holder = w.attacker(mode, 10 * ONE);
    let to = Address::generate(&w.env);
    probe.measure(&w.liar.address, &holder, &to, &ONE)
}

fn deltas(m: &Measurement) -> (i128, i128) {
    (m.from_before - m.from_after, m.to_after - m.to_before)
}

#[test]
fn honest_coin_matches_on_both_sides() {
    assert_eq!(deltas(&measure(Mode::Honest)), (ONE, ONE));
}
#[test]
fn phantom_coin_moves_nothing() {
    assert_eq!(deltas(&measure(Mode::PhantomTransfer)), (0, 0));
}
#[test]
fn short_coin_moves_one_stroop() {
    assert_eq!(deltas(&measure(Mode::ShortTransfer)), (1, 1));
}
/// Measured: our FullLiar replica fakes the RECEIVER's balance but not the
/// sender's, so the sender side gives it away. A coin that faked both sides
/// would show (ONE, ONE) here and pass.
#[test]
fn full_liar_replica_shows_on_the_sender_side_only() {
    assert_eq!(deltas(&measure(Mode::FullLiar)), (0, ONE));
}
