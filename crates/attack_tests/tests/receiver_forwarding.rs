//! What the receiver check (`checked_transfer_out_received`) does when the
//! payout goes to a contract that passes it on.
//!
//! The check reads the receiver's balance of the outgoing coin right before
//! and right after the coin's own `transfer` call. So:
//!
//! 1. A trader contract that calls `swap`, gets the payout and then forwards
//!    it, still inside its own call, works: the forward happens after the
//!    guard's second read.
//! 2. A coin that moves the payout on from the receiver during `transfer`
//!    (here: an auto forward setting) is refused with `ReceiverMismatch`
//!    (104), and the whole swap rolls back.
//! 3. A coin that calls the receiver back during `transfer`, so the trader
//!    could forward the moment the payout lands, cannot work: the trader is
//!    still on the call stack (trader, pool, coin), and Soroban refuses any
//!    call back into it with `Error(Context, InvalidAction)`, the host's
//!    "Contract re-entry is not allowed". The swap rolls back. So a trader's
//!    own code cannot move the payout between the guard's two reads.
//!
//! In every case nothing is lost: either the trade completes in full or no
//! balance changes.

use pawl_guard::PawlError;
use soroban_sdk::testutils::{Address as _, EnvTestConfig};
use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, vec, Address, Env, IntoVal};

#[contracttype]
enum Key {
    Bal(Address),
    /// Credit everything that arrives for this address to another one.
    ForwardTo(Address),
    /// Call `on_receive(amount)` on this address after crediting it.
    Notify(Address),
    /// The trader's destination for forwarding in its callback.
    Dest,
}

/// Honest coin with two optional receiver features: auto forward and a
/// receive callback.
#[contract]
pub struct FwdCoin;

#[contractimpl]
impl FwdCoin {
    pub fn mint(env: Env, to: Address, amount: i128) {
        let b = Self::balance(env.clone(), to.clone());
        env.storage().persistent().set(&Key::Bal(to), &(b + amount));
    }

    pub fn set_forward(env: Env, holder: Address, dest: Address) {
        env.storage()
            .persistent()
            .set(&Key::ForwardTo(holder), &dest);
    }

    pub fn set_notify(env: Env, holder: Address) {
        env.storage().persistent().set(&Key::Notify(holder), &true);
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&Key::Bal(id)).unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        assert!(amount >= 0, "negative amount");
        let fb = Self::balance(env.clone(), from.clone());
        assert!(fb >= amount, "insufficient balance");
        env.storage()
            .persistent()
            .set(&Key::Bal(from), &(fb - amount));
        let credit: Address = env
            .storage()
            .persistent()
            .get(&Key::ForwardTo(to.clone()))
            .unwrap_or(to.clone());
        let tb = Self::balance(env.clone(), credit.clone());
        env.storage()
            .persistent()
            .set(&Key::Bal(credit), &(tb + amount));
        if env.storage().persistent().has(&Key::Notify(to.clone())) {
            let _: () = env.invoke_contract(
                &to,
                &symbol_short!("on_recv"),
                vec![&env, amount.into_val(&env)],
            );
        }
    }
}

/// Minimal guarded pool: takes `claimed` of `coin_in`, pays what arrived
/// 1 for 1 in `coin_out`, with the receiver check.
#[contract]
pub struct Pool;

#[contractimpl]
impl Pool {
    pub fn swap(
        env: Env,
        user: Address,
        coin_in: Address,
        coin_out: Address,
        claimed: i128,
    ) -> Result<i128, PawlError> {
        user.require_auth();
        let got = pawl_guard::measured_transfer_in(&env, &coin_in, &user, claimed)?;
        pawl_guard::checked_transfer_out_received(&env, &coin_out, &user, got)?;
        Ok(got)
    }
}

/// A trader contract that swaps through the pool and passes the payout on.
#[contract]
pub struct Trader;

#[contractimpl]
impl Trader {
    /// Swap, then forward the payout to `dest`, all in this one call.
    pub fn swap_then_forward(
        env: Env,
        pool: Address,
        coin_in: Address,
        coin_out: Address,
        amount: i128,
        dest: Address,
    ) -> i128 {
        let me = env.current_contract_address();
        let got = PoolClient::new(&env, &pool).swap(&me, &coin_in, &coin_out, &amount);
        FwdCoinClient::new(&env, &coin_out).transfer(&me, &dest, &got);
        got
    }

    /// Swap and rely on `on_recv` to forward the payout the moment it lands.
    pub fn swap_forward_on_receive(
        env: Env,
        pool: Address,
        coin_in: Address,
        coin_out: Address,
        amount: i128,
        dest: Address,
    ) -> i128 {
        env.storage().instance().set(&Key::Dest, &dest);
        let me = env.current_contract_address();
        PoolClient::new(&env, &pool).swap(&me, &coin_in, &coin_out, &amount)
    }

    /// Called by the coin during `transfer`. Tries to forward at once.
    pub fn on_recv(env: Env, amount: i128) {
        let dest: Address = env.storage().instance().get(&Key::Dest).unwrap();
        let coin = env.call_stack_coin();
        FwdCoinClient::new(&env, &coin).transfer(&env.current_contract_address(), &dest, &amount);
    }

    pub fn set_coin(env: Env, coin: Address) {
        env.storage().instance().set(&symbol_short!("coin"), &coin);
    }
}

trait CoinOf {
    fn call_stack_coin(&self) -> Address;
}
impl CoinOf for Env {
    fn call_stack_coin(&self) -> Address {
        self.storage()
            .instance()
            .get(&symbol_short!("coin"))
            .unwrap()
    }
}

struct World {
    env: Env,
    coin_in: Address,
    coin_out: Address,
    pool: Address,
    trader: Address,
    dest: Address,
}

/// One unit of a coin with 7 decimals, in its smallest unit.
const UNIT: i128 = 10_000_000;
const POOL_OUT: i128 = 1_000 * UNIT;
const TRADER_IN: i128 = 100 * UNIT;
const AMOUNT: i128 = 10 * UNIT;

fn world() -> World {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths_allowing_non_root_auth();
    let coin_in = env.register(FwdCoin, ());
    let coin_out = env.register(FwdCoin, ());
    let pool = env.register(Pool, ());
    let trader = env.register(Trader, ());
    let dest = Address::generate(&env);
    FwdCoinClient::new(&env, &coin_in).mint(&trader, &TRADER_IN);
    FwdCoinClient::new(&env, &coin_out).mint(&pool, &POOL_OUT);
    TraderClient::new(&env, &trader).set_coin(&coin_out);
    World {
        env,
        coin_in,
        coin_out,
        pool,
        trader,
        dest,
    }
}

/// (pool in, pool out, trader in, trader out, dest out)
fn balances(w: &World) -> (i128, i128, i128, i128, i128) {
    let cin = FwdCoinClient::new(&w.env, &w.coin_in);
    let cout = FwdCoinClient::new(&w.env, &w.coin_out);
    (
        cin.balance(&w.pool),
        cout.balance(&w.pool),
        cin.balance(&w.trader),
        cout.balance(&w.trader),
        cout.balance(&w.dest),
    )
}

#[test]
fn trader_contract_that_forwards_after_swap_returns_works() {
    let w = world();
    let got = TraderClient::new(&w.env, &w.trader).swap_then_forward(
        &w.pool,
        &w.coin_in,
        &w.coin_out,
        &AMOUNT,
        &w.dest,
    );
    assert_eq!(got, AMOUNT);
    assert_eq!(
        balances(&w),
        (AMOUNT, POOL_OUT - AMOUNT, TRADER_IN - AMOUNT, 0, AMOUNT)
    );
}

#[test]
fn coin_that_forwards_on_arrival_is_refused_with_104_and_nothing_moves() {
    let w = world();
    FwdCoinClient::new(&w.env, &w.coin_out).set_forward(&w.trader, &w.dest);
    let before = balances(&w);
    // Called straight on the pool so the guard's error is visible.
    let res =
        PoolClient::new(&w.env, &w.pool).try_swap(&w.trader, &w.coin_in, &w.coin_out, &AMOUNT);
    assert_eq!(res, Err(Ok(PawlError::ReceiverMismatch)));
    assert_eq!(PawlError::ReceiverMismatch as u32, 104);
    assert_eq!(balances(&w), before);
}

#[test]
fn coin_cannot_call_back_into_a_trader_mid_swap_and_nothing_moves() {
    let w = world();
    FwdCoinClient::new(&w.env, &w.coin_out).set_notify(&w.trader);
    let before = balances(&w);
    let res = TraderClient::new(&w.env, &w.trader).try_swap_forward_on_receive(
        &w.pool,
        &w.coin_in,
        &w.coin_out,
        &AMOUNT,
        &w.dest,
    );
    // Error(Context, InvalidAction): "Contract re-entry is not allowed".
    assert_eq!(
        res,
        Err(Ok(soroban_sdk::Error::from_type_and_code(
            soroban_sdk::xdr::ScErrorType::Context,
            soroban_sdk::xdr::ScErrorCode::InvalidAction,
        )))
    );
    assert_eq!(balances(&w), before);
}
