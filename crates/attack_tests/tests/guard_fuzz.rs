//! Seeded fuzz test for `pawl_guard`.
//!
//! A tiny pool (`Harness`) takes `claimed` of an incoming coin through
//! `measured_transfer_in` and pays out what arrived, 1 for 1, in an outgoing
//! coin through `checked_transfer_out` or `checked_transfer_out_received`.
//! Both coins are `Programmable` test coins that can misbehave in `transfer`
//! in random ways: move a fixed amount whatever the claim, treat a negative
//! transfer as nothing to do, deliver more than asked, or burn part of what
//! they deliver. Claimed amounts are random, with the edges 0, negative,
//! i128::MIN and i128::MAX mixed in.
//!
//! The property, for every case: the pool never loses more of the outgoing
//! coin than it really received of the incoming coin, a refused swap changes
//! no balance, and a claim of 0 or less is always refused.
//!
//! Out of scope by design: a coin whose `balance()` lies. That is the known
//! limit, measured in `full_liar_fools_balance_check`. Here `balance()` is
//! always honest.
//!
//! The seed is fixed so CI runs the same cases every time. Set
//! PAWL_FUZZ_SEED and PAWL_FUZZ_CASES to explore further.

use pawl_guard::PawlError;
use soroban_sdk::testutils::{Address as _, EnvTestConfig};
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env};

/// How a `Programmable` coin's `transfer` behaves.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Behaviour {
    /// Moves exactly the amount; refuses negative amounts.
    Honest,
    /// Moves this fixed amount whatever was asked (0 or more; less than 0 moves nothing).
    Fixed(i128),
    /// A negative amount is "nothing to do" and reports success; otherwise honest.
    NegativeNoop,
    /// Moves the amount plus this extra.
    OverDeliver(i128),
    /// Moves the amount, then burns this much of it from the receiver.
    BurnOnReceive(i128),
}

#[contracttype]
enum Key {
    Bal(Address),
    Behaviour,
}

#[contract]
pub struct Programmable;

#[contractimpl]
impl Programmable {
    pub fn set_behaviour(env: Env, b: Behaviour) {
        env.storage().instance().set(&Key::Behaviour, &b);
    }

    pub fn mint(env: Env, to: Address, amount: i128) {
        assert!(amount >= 0);
        let b = Self::balance(env.clone(), to.clone());
        env.storage().persistent().set(
            &Key::Bal(to),
            &(b.checked_add(amount).expect("mint overflow")),
        );
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&Key::Bal(id)).unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let b: Behaviour = env
            .storage()
            .instance()
            .get(&Key::Behaviour)
            .unwrap_or(Behaviour::Honest);
        let (moved, burn) = match b {
            Behaviour::Honest => {
                assert!(amount >= 0, "negative amount");
                (amount, 0)
            }
            Behaviour::Fixed(x) => (x.max(0), 0),
            Behaviour::NegativeNoop => {
                if amount < 0 {
                    return;
                }
                (amount, 0)
            }
            Behaviour::OverDeliver(extra) => {
                assert!(amount >= 0, "negative amount");
                (amount.checked_add(extra.max(0)).expect("overflow"), 0)
            }
            Behaviour::BurnOnReceive(x) => {
                assert!(amount >= 0, "negative amount");
                (amount, x.max(0).min(amount))
            }
        };
        let fb = Self::balance(env.clone(), from.clone());
        assert!(fb >= moved, "insufficient balance");
        env.storage()
            .persistent()
            .set(&Key::Bal(from), &(fb - moved));
        let tb = Self::balance(env.clone(), to.clone());
        let tb = tb.checked_add(moved).expect("overflow") - burn;
        env.storage().persistent().set(&Key::Bal(to), &tb);
    }
}

#[contract]
pub struct Harness;

#[contractimpl]
impl Harness {
    /// Takes `claimed` of `coin_in` from `user`, pays out what arrived in `coin_out`.
    pub fn swap(
        env: Env,
        user: Address,
        coin_in: Address,
        coin_out: Address,
        claimed: i128,
        receiver_check: bool,
    ) -> Result<i128, PawlError> {
        user.require_auth();
        let got = pawl_guard::measured_transfer_in(&env, &coin_in, &user, claimed)?;
        if receiver_check {
            pawl_guard::checked_transfer_out_received(&env, &coin_out, &user, got)?;
        } else {
            pawl_guard::checked_transfer_out(&env, &coin_out, &user, got)?;
        }
        Ok(got)
    }
}

/// xorshift64*, enough for test case generation.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    /// An amount: an edge value half the time, else a random value in about +-10^13.
    fn amount(&mut self) -> i128 {
        const EDGES: [i128; 9] = [
            0,
            1,
            -1,
            100 * UNIT,
            -100 * UNIT,
            i128::MIN,
            i128::MAX,
            i128::MAX - 1,
            i128::MIN + 1,
        ];
        if self.below(2) == 0 {
            EDGES[self.below(EDGES.len() as u64) as usize]
        } else {
            (self.next() % 20_000_000_000_000) as i128 - 10_000_000_000_000
        }
    }
    fn behaviour(&mut self) -> Behaviour {
        match self.below(5) {
            0 => Behaviour::Honest,
            1 => Behaviour::Fixed(self.amount()),
            2 => Behaviour::NegativeNoop,
            3 => Behaviour::OverDeliver(self.amount()),
            _ => Behaviour::BurnOnReceive(self.amount()),
        }
    }
}

/// One unit of a coin with 7 decimals, in its smallest unit.
const UNIT: i128 = 10_000_000;
const POOL_OUT_FUNDS: i128 = 1_000_000 * UNIT; // 1,000,000 units of the outgoing coin

struct Case {
    claimed: i128,
    user_funds: i128,
    pool_in_funds: i128,
    b_in: Behaviour,
    b_out: Behaviour,
    receiver_check: bool,
}

struct Balances {
    pool_in: i128,
    pool_out: i128,
    user_in: i128,
    user_out: i128,
}

/// Checks one case. Returns whether the swap went through.
fn run_case(c: &Case) -> Result<bool, std::string::String> {
    // No snapshot file per case.
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let coin_in = env.register(Programmable, ());
    let coin_out = env.register(Programmable, ());
    let pool = env.register(Harness, ());
    let user = Address::generate(&env);
    let cin = ProgrammableClient::new(&env, &coin_in);
    let cout = ProgrammableClient::new(&env, &coin_out);
    cin.mint(&user, &c.user_funds);
    cin.mint(&pool, &c.pool_in_funds);
    cout.mint(&pool, &POOL_OUT_FUNDS);
    cin.set_behaviour(&c.b_in);
    cout.set_behaviour(&c.b_out);

    let read = || Balances {
        pool_in: cin.balance(&pool),
        pool_out: cout.balance(&pool),
        user_in: cin.balance(&user),
        user_out: cout.balance(&user),
    };
    let before = read();
    let res = HarnessClient::new(&env, &pool).try_swap(
        &user,
        &coin_in,
        &coin_out,
        &c.claimed,
        &c.receiver_check,
    );
    let after = read();

    let received_in = after.pool_in - before.pool_in;
    let lost_out = before.pool_out - after.pool_out;
    let user_got_out = after.user_out - before.user_out;

    if c.claimed <= 0 && !matches!(res, Err(Ok(PawlError::NonPositiveAmount))) {
        return Err(std::format!(
            "claim {} was not refused with NonPositiveAmount: {res:?}",
            c.claimed
        ));
    }
    match res {
        Ok(Ok(got)) => {
            if lost_out > received_in {
                return Err(std::format!(
                    "pool lost {lost_out} out but received only {received_in} in"
                ));
            }
            if got != received_in || lost_out != got || got < c.claimed {
                return Err(std::format!(
                    "success with got {got}, received {received_in}, lost {lost_out}, claimed {}",
                    c.claimed
                ));
            }
            if c.receiver_check && user_got_out != got {
                return Err(std::format!(
                    "receiver check passed but the user got {user_got_out} of {got}"
                ));
            }
            Ok(true)
        }
        _ => {
            if before.pool_in != after.pool_in
                || before.pool_out != after.pool_out
                || before.user_in != after.user_in
                || before.user_out != after.user_out
            {
                return Err(std::format!("refused swap changed balances: {res:?}"));
            }
            Ok(false)
        }
    }
}

#[test]
fn guard_never_pays_out_more_than_really_arrived() {
    let seed: u64 = std::env::var("PAWL_FUZZ_SEED")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(0x5EED_2026_1216);
    let cases: u32 = std::env::var("PAWL_FUZZ_CASES")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(400);
    let mut rng = Rng(seed);
    let (mut ok, mut refused) = (0u32, 0u32);
    for i in 0..cases {
        let claimed = rng.amount();
        let user_funds = match rng.below(3) {
            0 => claimed.max(0),
            1 => rng.amount().max(0),
            _ => 1_000_000 * UNIT,
        };
        let c = Case {
            claimed,
            user_funds,
            pool_in_funds: rng.amount().max(0) % (1_000_000 * UNIT),
            b_in: rng.behaviour(),
            b_out: if rng.below(2) == 0 {
                Behaviour::Honest
            } else {
                rng.behaviour()
            },
            receiver_check: rng.below(2) == 0,
        };
        match run_case(&c) {
            Ok(true) => ok += 1,
            Ok(false) => refused += 1,
            Err(why) => panic!(
                "case {i} (seed {seed:#x}): claimed {}, user funds {}, coin in {:?}, coin out {:?}, receiver check {}: {why}",
                c.claimed, c.user_funds, c.b_in, c.b_out, c.receiver_check
            ),
        }
    }
    std::println!("guard fuzz: {cases} cases from seed {seed:#x}: {ok} went through, {refused} refused, property held in all");
    assert!(
        ok > 0 && refused > 0,
        "the cases should include both outcomes"
    );
}
