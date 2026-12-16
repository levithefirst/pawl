//! Replica of a bug TYPE for a testnet demo. Not the Ultra or Aquarius contracts.
//!
//! `liar_token` implements the standard Soroban token interface (SEP-41 shape:
//! name, symbol, decimals, balance, transfer, transfer_from, approve,
//! allowance, burn, burn_from), so a pool treats it as any other coin. An
//! admin sets how it lies. The lie mode is looked up by the SENDING address
//! (`from`), with a token wide default. Keying by sender lets one deployed
//! coin behave differently for each attacker account, which is what lets the
//! replay send all its transactions in parallel without changing modes
//! between them.
//!
//! In every mode, `transfer` returns normally and emits a transfer event that
//! claims the full `amount`. What actually moves depends on the mode:
//!
//! | Mode            | Moves to `to`        | Notes                                        |
//! |-----------------|----------------------|----------------------------------------------|
//! | Honest          | `amount`             | control                                      |
//! | PhantomTransfer | 0                    |                                              |
//! | ShortTransfer   | 1                    | at most `amount`                             |
//! | SkimTransfer    | 90% of `amount`      | fee on transfer style lie, rounded down      |
//! | Misdirected     | 0                    | `amount` goes to the configured sink address |
//! | FullLiar        | 0 real               | `balance(to)` is inflated by `amount`, so    |
//! |                 |                      | `balance()` agrees with the lie              |
//! | NegativeTransfer| 0 if `amount` < 0    | a negative transfer is treated as nothing to |
//! |                 |                      | do and reports success (the 6 Dec bug type); |
//! |                 |                      | amounts of 0 or more move honestly           |
//! | BurnOnReceive   | `amount`, then burns | fee on receive: the sender's balance falls   |
//! |                 | 10% from `to`        | by `amount`, the receiver nets 90%           |
//!
//! THIS CONTRACT IS DELIBERATELY BROKEN. It exists only to show what a pool
//! does when a coin lies. Do not use it for anything else.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, Env, MuxedAddress, String,
};

/// Ledgers in one day at about 5 seconds per ledger.
const DAY_IN_LEDGERS: u32 = 17_280;
/// Keep entries alive for about 30 days, refreshed whenever they are touched.
const TTL_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;

/// Share of the claimed amount that SkimTransfer really moves, in percent.
pub const SKIM_PERCENT_MOVED: i128 = 90;
/// Share of a received amount that BurnOnReceive burns from the receiver, in percent.
pub const RECEIVE_BURN_PERCENT: i128 = 10;

/// How the coin lies when a given address sends it.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Mode {
    Honest = 0,
    PhantomTransfer = 1,
    ShortTransfer = 2,
    SkimTransfer = 3,
    Misdirected = 4,
    FullLiar = 5,
    NegativeTransfer = 6,
    BurnOnReceive = 7,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum TokenError {
    NegativeAmount = 1,
    InsufficientBalance = 2,
    InsufficientAllowance = 3,
    AllowanceExpired = 4,
    MathOverflow = 5,
    NoSinkConfigured = 6,
    NotInitialized = 7,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Name,
    Symbol,
    Decimals,
    DefaultMode,
    Sink,
    ModeFor(Address),
    Balance(Address),
    Phantom(Address),
    Allowance(AllowanceKey),
}

#[contracttype]
#[derive(Clone)]
struct AllowanceKey {
    from: Address,
    spender: Address,
}

#[contracttype]
#[derive(Clone)]
struct AllowanceValue {
    amount: i128,
    live_until_ledger: u32,
}

/// Standard token transfer event: topics `["transfer", from, to]`, data `amount`.
/// The amount is what the caller CLAIMED, whatever really moved.
#[contractevent(data_format = "single-value")]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

/// Standard approve event: topics `["approve", from, spender]`, data `[amount, live_until_ledger]`.
#[contractevent(data_format = "vec")]
pub struct Approve {
    #[topic]
    pub from: Address,
    #[topic]
    pub spender: Address,
    pub amount: i128,
    pub live_until_ledger: u32,
}

/// Standard burn event: topics `["burn", from]`, data `amount`.
#[contractevent(data_format = "single-value")]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

/// Standard mint event: topics `["mint", to]`, data `amount`.
#[contractevent(data_format = "single-value")]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

/// Admin event when a lie mode changes, so a replay is auditable on chain.
#[contractevent]
pub struct ModeSet {
    #[topic]
    pub holder: Option<Address>,
    pub mode: Mode,
}

#[contract]
pub struct LiarToken;

fn admin(env: &Env) -> Address {
    // Set in the constructor, which always runs once at deployment.
    env.storage()
        .instance()
        .get(&DataKey::Admin)
        .unwrap_or_else(|| panic_with_error!(env, TokenError::NotInitialized))
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn read_i128(env: &Env, key: &DataKey) -> i128 {
    let storage = env.storage().persistent();
    match storage.get::<DataKey, i128>(key) {
        Some(v) => {
            storage.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
            v
        }
        None => 0,
    }
}

fn write_i128(env: &Env, key: &DataKey, value: i128) {
    let storage = env.storage().persistent();
    storage.set(key, &value);
    storage.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn real_balance(env: &Env, id: &Address) -> i128 {
    read_i128(env, &DataKey::Balance(id.clone()))
}

fn add_real(env: &Env, id: &Address, amount: i128) {
    let next = real_balance(env, id)
        .checked_add(amount)
        .unwrap_or_else(|| panic_with_error!(env, TokenError::MathOverflow));
    write_i128(env, &DataKey::Balance(id.clone()), next);
}

fn sub_real(env: &Env, id: &Address, amount: i128) {
    let current = real_balance(env, id);
    if current < amount {
        panic_with_error!(env, TokenError::InsufficientBalance);
    }
    write_i128(env, &DataKey::Balance(id.clone()), current - amount);
}

fn add_phantom(env: &Env, id: &Address, amount: i128) {
    let key = DataKey::Phantom(id.clone());
    let next = read_i128(env, &key)
        .checked_add(amount)
        .unwrap_or_else(|| panic_with_error!(env, TokenError::MathOverflow));
    write_i128(env, &key, next);
}

fn check_amount(env: &Env, amount: i128) {
    if amount < 0 {
        panic_with_error!(env, TokenError::NegativeAmount);
    }
}

fn mode_of(env: &Env, sender: &Address) -> Mode {
    let key = DataKey::ModeFor(sender.clone());
    let storage = env.storage().persistent();
    if let Some(mode) = storage.get::<DataKey, Mode>(&key) {
        storage.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        return mode;
    }
    env.storage()
        .instance()
        .get(&DataKey::DefaultMode)
        .unwrap_or(Mode::Honest)
}

/// Moves (or pretends to move) `amount` from `from` to `to` according to the
/// sender's mode, then emits an event that always claims the full `amount`.
fn move_coins(env: &Env, from: &Address, to: &Address, amount: i128) {
    let mode = mode_of(env, from);
    if mode == Mode::NegativeTransfer && amount < 0 {
        // The bug type: a negative amount is "nothing to do". No balance
        // changes, no error, and the event still reports the transfer.
        Transfer {
            from: from.clone(),
            to: to.clone(),
            amount,
        }
        .publish(env);
        return;
    }
    check_amount(env, amount);
    match mode {
        Mode::Honest => {
            sub_real(env, from, amount);
            add_real(env, to, amount);
        }
        Mode::PhantomTransfer => {
            // Nothing moves.
        }
        Mode::ShortTransfer => {
            let moved = if amount > 0 { 1 } else { 0 };
            sub_real(env, from, moved);
            add_real(env, to, moved);
        }
        Mode::SkimTransfer => {
            let moved = amount
                .checked_mul(SKIM_PERCENT_MOVED)
                .unwrap_or_else(|| panic_with_error!(env, TokenError::MathOverflow))
                / 100;
            sub_real(env, from, moved);
            add_real(env, to, moved);
        }
        Mode::Misdirected => {
            let sink: Address = env
                .storage()
                .instance()
                .get(&DataKey::Sink)
                .unwrap_or_else(|| panic_with_error!(env, TokenError::NoSinkConfigured));
            sub_real(env, from, amount);
            add_real(env, &sink, amount);
        }
        Mode::FullLiar => {
            // Nothing real moves, but the receiver's reported balance grows,
            // so a reader of balance() sees exactly what was claimed.
            add_phantom(env, to, amount);
        }
        Mode::NegativeTransfer => {
            // Amounts of 0 or more move honestly.
            sub_real(env, from, amount);
            add_real(env, to, amount);
        }
        Mode::BurnOnReceive => {
            sub_real(env, from, amount);
            add_real(env, to, amount);
            let burned = amount
                .checked_mul(RECEIVE_BURN_PERCENT)
                .unwrap_or_else(|| panic_with_error!(env, TokenError::MathOverflow))
                / 100;
            sub_real(env, to, burned);
        }
    }
    Transfer {
        from: from.clone(),
        to: to.clone(),
        amount,
    }
    .publish(env);
}

fn spend_allowance(env: &Env, from: &Address, spender: &Address, amount: i128) {
    let key = DataKey::Allowance(AllowanceKey {
        from: from.clone(),
        spender: spender.clone(),
    });
    let current: AllowanceValue = env
        .storage()
        .temporary()
        .get(&key)
        .unwrap_or(AllowanceValue {
            amount: 0,
            live_until_ledger: 0,
        });
    let live = current.live_until_ledger >= env.ledger().sequence();
    if amount > 0 && !live {
        panic_with_error!(env, TokenError::AllowanceExpired);
    }
    if current.amount < amount {
        panic_with_error!(env, TokenError::InsufficientAllowance);
    }
    if amount > 0 {
        env.storage().temporary().set(
            &key,
            &AllowanceValue {
                amount: current.amount - amount,
                live_until_ledger: current.live_until_ledger,
            },
        );
    }
}

#[contractimpl]
impl LiarToken {
    pub fn __constructor(
        env: Env,
        admin: Address,
        name: String,
        symbol: String,
        decimals: u32,
        default_mode: Mode,
    ) {
        let storage = env.storage().instance();
        storage.set(&DataKey::Admin, &admin);
        storage.set(&DataKey::Name, &name);
        storage.set(&DataKey::Symbol, &symbol);
        storage.set(&DataKey::Decimals, &decimals);
        storage.set(&DataKey::DefaultMode, &default_mode);
        bump_instance(&env);
    }

    /// Admin only. Creates `amount` new coins for `to`.
    pub fn mint(env: Env, to: Address, amount: i128) {
        admin(&env).require_auth();
        check_amount(&env, amount);
        bump_instance(&env);
        add_real(&env, &to, amount);
        Mint { to, amount }.publish(&env);
    }

    /// Admin only. Sets the lie mode used for any sender without its own mode.
    pub fn set_default_mode(env: Env, mode: Mode) {
        admin(&env).require_auth();
        bump_instance(&env);
        env.storage().instance().set(&DataKey::DefaultMode, &mode);
        ModeSet { holder: None, mode }.publish(&env);
    }

    /// Admin only. Sets the lie mode used when `holder` sends this coin.
    pub fn set_mode_for(env: Env, holder: Address, mode: Mode) {
        admin(&env).require_auth();
        bump_instance(&env);
        let key = DataKey::ModeFor(holder.clone());
        env.storage().persistent().set(&key, &mode);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        ModeSet {
            holder: Some(holder),
            mode,
        }
        .publish(&env);
    }

    /// Admin only. Address that receives coins in Misdirected mode.
    pub fn set_sink(env: Env, sink: Address) {
        admin(&env).require_auth();
        bump_instance(&env);
        env.storage().instance().set(&DataKey::Sink, &sink);
    }

    /// The lie mode that applies when `holder` sends this coin.
    pub fn mode_of(env: Env, holder: Address) -> Mode {
        mode_of(&env, &holder)
    }

    /// Coins really held by `id`, ignoring any FullLiar inflation.
    /// Only here so tests and the demo can show the truth next to the lie.
    pub fn real_balance(env: Env, id: Address) -> i128 {
        real_balance(&env, &id)
    }

    /// Admin only, demo helper: remove the FullLiar inflation recorded for
    /// `id`, so `balance(id)` reports its real holdings again. The demo resets
    /// the pool that the known limit run fooled with this before re-seeding it.
    pub fn clear_phantom(env: Env, id: Address) {
        admin(&env).require_auth();
        env.storage().persistent().remove(&DataKey::Phantom(id));
    }
}

#[contractimpl(contracttrait)]
impl token::TokenInterface for LiarToken {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        let key = DataKey::Allowance(AllowanceKey { from, spender });
        match env
            .storage()
            .temporary()
            .get::<DataKey, AllowanceValue>(&key)
        {
            Some(v) if v.live_until_ledger >= env.ledger().sequence() => v.amount,
            _ => 0,
        }
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        check_amount(&env, amount);
        bump_instance(&env);
        let key = DataKey::Allowance(AllowanceKey {
            from: from.clone(),
            spender: spender.clone(),
        });
        env.storage().temporary().set(
            &key,
            &AllowanceValue {
                amount,
                live_until_ledger,
            },
        );
        if amount > 0 {
            let current = env.ledger().sequence();
            if live_until_ledger >= current {
                env.storage().temporary().extend_ttl(
                    &key,
                    live_until_ledger - current,
                    live_until_ledger - current,
                );
            }
        }
        Approve {
            from,
            spender,
            amount,
            live_until_ledger,
        }
        .publish(&env);
    }

    /// What this coin REPORTS. In FullLiar mode it includes coins that never
    /// arrived, which is the whole point of that mode.
    fn balance(env: Env, id: Address) -> i128 {
        let real = real_balance(&env, &id);
        let phantom = read_i128(&env, &DataKey::Phantom(id));
        real.checked_add(phantom).unwrap_or(i128::MAX)
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        bump_instance(&env);
        move_coins(&env, &from, &to.address(), amount);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        check_amount(&env, amount);
        bump_instance(&env);
        spend_allowance(&env, &from, &spender, amount);
        move_coins(&env, &from, &to, amount);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        check_amount(&env, amount);
        bump_instance(&env);
        sub_real(&env, &from, amount);
        Burn { from, amount }.publish(&env);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        check_amount(&env, amount);
        bump_instance(&env);
        spend_allowance(&env, &from, &spender, amount);
        sub_real(&env, &from, amount);
        Burn { from, amount }.publish(&env);
    }

    fn decimals(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::Decimals)
            .unwrap_or(7)
    }

    fn name(env: Env) -> String {
        env.storage()
            .instance()
            .get(&DataKey::Name)
            .unwrap_or_else(|| String::from_str(&env, ""))
    }

    fn symbol(env: Env) -> String {
        env.storage()
            .instance()
            .get(&DataKey::Symbol)
            .unwrap_or_else(|| String::from_str(&env, ""))
    }
}
