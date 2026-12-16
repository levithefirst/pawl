//! The 6 Dec bug type: a coin that treats a negative transfer as nothing to
//! do and reports success. Plus the guard's own amount checks and the
//! optional receiver side check.

mod common;
use common::*;
use liar_token::{LiarToken, LiarTokenClient, Mode};
use pawl_guard::PawlError;
use pool_core::PoolError;
use pool_pawl::PoolPawl;
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{Address, Env, String};

const CLAIM: i128 = -100 * ONE;

fn try_swap(
    pool: &PoolClient,
    user: &Address,
    coin: &Address,
    amount: i128,
) -> Result<i128, PoolError> {
    match pool.try_swap(user, coin, &amount, &0) {
        Ok(Ok(v)) => Ok(v),
        Err(Ok(e)) => Err(e),
        other => panic!("unexpected host result: {other:?}"),
    }
}

#[test]
fn negative_transfer_mode_reports_success_and_moves_nothing() {
    let w = World::new();
    let a = w.attacker(Mode::NegativeTransfer, 5 * ONE);
    let to = Address::generate(&w.env);
    w.liar.transfer(&a, &to, &CLAIM); // no error
    assert_eq!(w.liar.balance(&a), 5 * ONE);
    assert_eq!(w.liar.balance(&to), 0);
    // Amounts of 0 or more move honestly.
    w.liar.transfer(&a, &to, &ONE);
    assert_eq!(w.liar.balance(&to), ONE);
}

#[test]
fn plain_pool_is_drained_by_a_negative_transfer() {
    let w = World::new();
    let a = w.attacker(Mode::NegativeTransfer, 0);
    let before = w.snapshot(&w.plain);
    let out = try_swap(&w.plain, &a, &w.liar.address, CLAIM).expect("plain pool pays");
    let after = w.snapshot(&w.plain);
    // It priced the claim as a deposit of 100 and paid real XLM for it.
    assert_eq!(
        out,
        pool_math::amount_out(100 * ONE, SEED, SEED, FEE_BPS).unwrap()
    );
    assert_eq!(w.xlm.balance(&a), out);
    assert_eq!(after.real_xlm, before.real_xlm - out);
    // Not one LIAR arrived, yet 100 were booked.
    assert_eq!(after.real_liar, before.real_liar);
    assert_eq!(after.reserve_liar, before.reserve_liar + 100 * ONE);
}

#[test]
fn pawl_pool_refuses_a_negative_transfer_and_nothing_changes() {
    let w = World::new();
    let a = w.attacker(Mode::NegativeTransfer, 0);
    let before = w.snapshot(&w.pawl);
    assert_eq!(
        try_swap(&w.pawl, &a, &w.liar.address, CLAIM),
        Err(PoolError::NonPositiveAmount)
    );
    assert_eq!(w.snapshot(&w.pawl), before);
    assert_eq!(w.xlm.balance(&a), 0);
}

/// Calls guard functions directly as the Pawl pool contract, with no pool
/// code in front of them.
fn guard_env() -> (World<'static>, Address) {
    let w = World::new();
    let user = w.honest_user();
    (w, user)
}

#[test]
fn guard_alone_rejects_zero_and_negative_claims() {
    let (w, user) = guard_env();
    let liar = w.liar.address.clone();
    for claimed in [0, -1, -100 * ONE, i128::MIN] {
        let r = w.env.as_contract(&w.pawl.address, || {
            pawl_guard::measured_transfer_in(&w.env, &liar, &user, claimed)
        });
        assert_eq!(r, Err(PawlError::NonPositiveAmount), "claimed {claimed}");
    }
}

#[test]
fn guard_alone_rejects_zero_and_negative_payouts() {
    let (w, user) = guard_env();
    let xlm = w.xlm.address.clone();
    for amount in [0, -1, -100 * ONE] {
        let r = w.env.as_contract(&w.pawl.address, || {
            pawl_guard::checked_transfer_out(&w.env, &xlm, &user, amount)
        });
        assert_eq!(r, Err(PawlError::NonPositiveAmount), "payout {amount}");
        let r = w.env.as_contract(&w.pawl.address, || {
            pawl_guard::checked_transfer_out_received(&w.env, &xlm, &user, amount)
        });
        assert_eq!(r, Err(PawlError::NonPositiveAmount), "payout {amount}");
    }
}

/// An outgoing coin that burns 10% from the receiver. The pool's own balance
/// falls by exactly the payout, so only the receiver side check sees it.
fn burning_out_coin(env: &Env, admin: &Address, holder: &Address) -> LiarTokenClient<'static> {
    let id = env.register(
        LiarToken,
        (
            admin.clone(),
            String::from_str(env, "Burn On Receive"),
            String::from_str(env, "BURN"),
            7u32,
            Mode::Honest,
        ),
    );
    let c = LiarTokenClient::new(env, &id);
    c.mint(holder, &(10 * SEED));
    c.set_mode_for(holder, &Mode::BurnOnReceive);
    c
}

#[test]
fn receiver_check_catches_a_fee_burning_out_coin() {
    let (w, user) = guard_env();
    let pool = w.pawl.address.clone();
    let burn = burning_out_coin(&w.env, &w.admin, &pool);
    let amount = 10 * ONE;
    // Pool side check alone passes: the pool's balance fell by exactly `amount`.
    let r = w.env.as_contract(&pool, || {
        pawl_guard::checked_transfer_out(&w.env, &burn.address, &user, amount)
    });
    assert_eq!(r, Ok(()));
    assert_eq!(burn.balance(&user), amount - amount / 10);
    // The receiver side check sees the user got less than the payout.
    let r = w.env.as_contract(&pool, || {
        pawl_guard::checked_transfer_out_received(&w.env, &burn.address, &user, amount)
    });
    assert_eq!(r, Err(PawlError::ReceiverMismatch));
}

#[test]
fn receiver_check_passes_an_honest_out_coin() {
    let (w, user) = guard_env();
    let pool = w.pawl.address.clone();
    let xlm = w.xlm.address.clone();
    let before = w.xlm.balance(&user);
    let r = w.env.as_contract(&pool, || {
        pawl_guard::checked_transfer_out_received(&w.env, &xlm, &user, ONE)
    });
    assert_eq!(r, Ok(()));
    assert_eq!(w.xlm.balance(&user), before + ONE);
}

#[test]
fn pawl_pool_with_a_fee_burning_out_coin() {
    // A Pawl pool whose OUT coin burns from the receiver: honest LIAR in, BURN out.
    let w = World::new();
    let user = w.honest_user();
    let burn = burning_out_coin(&w.env, &w.admin, &w.admin);
    let pool_id = w.env.register(
        PoolPawl,
        (
            w.admin.clone(),
            w.liar.address.clone(),
            burn.address.clone(),
            FEE_BPS,
        ),
    );
    let pool = PoolClient::new(&w.env, &pool_id);
    // The admin seeds honestly, then every send FROM the pool burns 10% from the receiver.
    burn.set_mode_for(&w.admin, &Mode::Honest);
    pool.reseed(&SEED, &SEED);
    burn.set_mode_for(&pool_id, &Mode::BurnOnReceive);
    let r = try_swap(&pool, &user, &w.liar.address, 10 * ONE);
    if pool_pawl::USES_RECEIVER_CHECK {
        assert_eq!(r, Err(PoolError::ReceiverMismatch));
        assert_eq!(burn.balance(&user), 0);
    } else {
        let out = r.expect("without the receiver check the swap completes");
        assert!(
            burn.balance(&user) < out,
            "the trader got less than the payout"
        );
    }
}

/// Measures what the receiver side check adds, on the host's own cost model.
/// Run with `cargo test -p attack_tests --test negative_transfer -- --nocapture receiver_check_cost`.
#[test]
fn receiver_check_cost() {
    let (w, user) = guard_env();
    let pool = w.pawl.address.clone();
    let xlm = w.xlm.address.clone();
    let measure = |received: bool| {
        let mut budget = w.env.cost_estimate().budget();
        budget.reset_unlimited();
        w.env
            .as_contract(&pool, || {
                if received {
                    pawl_guard::checked_transfer_out_received(&w.env, &xlm, &user, ONE)
                } else {
                    pawl_guard::checked_transfer_out(&w.env, &xlm, &user, ONE)
                }
            })
            .unwrap();
        (budget.cpu_instruction_cost(), budget.memory_bytes_cost())
    };
    let (cpu_a, mem_a) = measure(false);
    let (cpu_b, mem_b) = measure(true);
    std::println!("checked_transfer_out:          cpu {cpu_a} instructions, memory {mem_a} bytes");
    std::println!("checked_transfer_out_received: cpu {cpu_b} instructions, memory {mem_b} bytes");
    std::println!(
        "receiver check adds:           cpu {} instructions, memory {} bytes",
        cpu_b - cpu_a,
        mem_b - mem_a
    );
    assert!(cpu_b > cpu_a);
}
