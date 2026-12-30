//! The Rust in `web/public/SKILL.md` (served at /SKILL.md) is what other
//! projects paste. This file compiles and runs it, and checks the copy matches.

use pawl_guard::{measured_transfer_in, PawlError};
use soroban_sdk::panic_with_error;
use soroban_sdk::{contract, contractimpl, testutils::Address as _, Address, Env};

const SKILL: &str = include_str!("../../../web/public/SKILL.md");
const THIS: &str = include_str!("skill_md.rs");

// skill:start
/// Says yes to every transfer and moves nothing.
#[contract]
pub struct LyingToken;

#[contractimpl]
impl LyingToken {
    pub fn balance(_env: Env, _id: Address) -> i128 {
        0
    }
    pub fn transfer(_env: Env, _from: Address, _to: Address, _amount: i128) {}
}

#[contract]
pub struct Receiver;

#[test]
fn phantom_deposit_is_refused() {
    let env = Env::default();
    let token = env.register(LyingToken, ());
    let receiver = env.register(Receiver, ());
    let from = Address::generate(&env);
    let result = env.as_contract(&receiver, || measured_transfer_in(&env, &token, &from, 100));
    assert_eq!(result, Err(PawlError::BalanceMismatch));
}
// skill:end

/// A contract that takes deposits, guarded with the lines SKILL.md gives.
#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    pub fn deposit(env: Env, from: Address, token: Address, amount: i128) -> i128 {
        from.require_auth();
        // guard:start
        let got = pawl_guard::measured_transfer_in(&env, &token, &from, amount)
            .unwrap_or_else(|e| panic_with_error!(&env, e));
        // guard:end
        got
    }
}

#[test]
fn guarded_vault_takes_an_honest_deposit() {
    let env = Env::default();
    env.mock_all_auths();
    let from = Address::generate(&env);
    let coin = env.register_stellar_asset_contract_v2(Address::generate(&env));
    soroban_sdk::token::StellarAssetClient::new(&env, &coin.address()).mint(&from, &100);
    let vault = env.register(Vault, ());
    let got = VaultClient::new(&env, &vault).deposit(&from, &coin.address(), &100);
    assert_eq!(got, 100);
}

#[test]
#[should_panic(expected = "Error(Contract, #100)")]
fn guarded_vault_refuses_a_phantom_deposit() {
    let env = Env::default();
    env.mock_all_auths();
    let token = env.register(LyingToken, ());
    let vault = env.register(Vault, ());
    VaultClient::new(&env, &vault).deposit(&Address::generate(&env), &token, &100);
}

fn between(name: &str) -> String {
    let (start, end) = (format!("// {name}:start\n"), format!("// {name}:end"));
    let body = THIS.split_once(&start).expect("start marker").1;
    let body = body.split_once(&end).expect("end marker").0.trim_end();
    let indent = body.len() - body.trim_start().len();
    body.lines()
        .map(|l| l.get(indent..).unwrap_or(""))
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn skill_md_has_this_code() {
    for name in ["skill", "guard"] {
        let code = between(name);
        assert!(SKILL.contains(&code), "SKILL.md must contain:\n{code}");
    }
}
