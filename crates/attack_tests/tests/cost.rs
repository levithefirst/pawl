//! What the guard costs on an honest swap, on the host's own cost model, with
//! the real WASM builds (run `stellar contract build` first; skipped if the
//! WASM files are missing). The testnet numbers come from `npm run cost`;
//! this test adds memory, which the RPC does not report.
//!
//! Run with `cargo test -p attack_tests --test cost -- --nocapture`.

use liar_token::Mode;
use soroban_sdk::testutils::Address as _;
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{Address, Env, String};

const ONE: i128 = 10_000_000;
const SEED: i128 = 1_000 * ONE;

fn wasm(name: &str) -> Option<std::vec::Vec<u8>> {
    let path = std::format!(
        "{}/../../target/wasm32v1-none/release/{name}.wasm",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(path).ok()
}

/// Returns (instructions, memory bytes, read bytes, write bytes) of one honest
/// 10 LIAR swap into a fresh pool built from `pool_wasm`.
fn honest_swap(pool_wasm: &[u8], liar_wasm: &[u8]) -> (i64, i64, u32, u32) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let liar_id = env.register(
        liar_wasm,
        (
            admin.clone(),
            String::from_str(&env, "Liar Test Coin"),
            String::from_str(&env, "LIAR"),
            7u32,
            Mode::Honest,
        ),
    );
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let pool_id = env.register(
        pool_wasm,
        (admin.clone(), liar_id.clone(), sac.address(), 30u32),
    );
    let liar = liar_token::LiarTokenClient::new(&env, &liar_id);
    liar.mint(&admin, &(10 * SEED));
    StellarAssetClient::new(&env, &sac.address()).mint(&admin, &(10 * SEED));
    let pool = pool_plain::PoolPlainClient::new(&env, &pool_id);
    pool.reseed(&SEED, &SEED);
    let user = Address::generate(&env);
    liar.mint(&user, &(100 * ONE));
    let out = pool.swap(&user, &liar_id, &(10 * ONE), &0);
    // Read the resources of the swap call before any other call replaces them.
    let r = env.cost_estimate().resources();
    assert!(out > 0);
    assert_eq!(TokenClient::new(&env, &sac.address()).balance(&user), out);
    (
        r.instructions,
        r.mem_bytes,
        r.disk_read_bytes,
        r.write_bytes,
    )
}

#[test]
fn guard_cost_on_an_honest_swap() {
    let (Some(liar), Some(plain), Some(pawl)) =
        (wasm("liar_token"), wasm("pool_plain"), wasm("pool_pawl"))
    else {
        std::println!("skipped: build the WASM first with `stellar contract build`");
        return;
    };
    let a = honest_swap(&plain, &liar);
    let b = honest_swap(&pawl, &liar);
    std::println!("host model, honest 10 LIAR swap, WASM builds:");
    std::println!(
        "  pool_plain: instructions {}, memory {} bytes, read {} bytes, write {} bytes",
        a.0,
        a.1,
        a.2,
        a.3
    );
    std::println!(
        "  pool_pawl:  instructions {}, memory {} bytes, read {} bytes, write {} bytes",
        b.0,
        b.1,
        b.2,
        b.3
    );
    std::println!(
        "  difference: instructions {:+}, memory {:+} bytes",
        b.0 - a.0,
        b.1 - a.1
    );
    assert!(b.0 > a.0, "the guard does extra work");
}
