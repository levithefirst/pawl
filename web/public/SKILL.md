---
name: pawl
description: Add Pawl to a Stellar repository. Path A adds a CI check that fails when a token lies about its transfers. Path B guards token.transfer calls in a Soroban contract so a deposit that never arrived rolls back.
---

# Pawl: stop tokens that lie about transfers

Some Soroban tokens return success from `transfer` and move nothing. A contract that trusts the call credits a deposit that never arrived. Pawl reads the balance before and after instead.

Instructions for a coding agent. Finish the path in one go, without asking follow-up questions.

| Path | Use it when | What changes |
|---|---|---|
| **A. Token check in CI** (start here) | Any Stellar app | 1 workflow, 1 token list, 1 badge. No contract changes, no secrets |
| **B. Guard in Rust** | The repo has a Soroban contract that receives tokens: DEX, pool, vault, escrow | 1 file copied in, 5 lines of Rust, 1 badge |

Do A in every repo. Do B as well if a contract calls `token.transfer` to pull tokens in.

## Path A: token check in CI

**1. List the tokens.** From the repo root:

```sh
grep -rhoE '\bC[A-Z2-7]{55}\b' . --exclude-dir={.git,node_modules,target,dist,build,.next} | sort -u
```

Write the token IDs to `tokens.txt`, one per line (`#` starts a comment). If the file exists, add to it. Leave out the project's own non-token contracts.

- Default to testnet. Put mainnet IDs in `tokens-mainnet.txt`. An ID checked on the wrong network comes back UNKNOWN, not checked.
- No IDs found, but the app moves XLM? Use native XLM:
  - testnet `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
  - mainnet `CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA`
- No token at all? Skip Path A and say so. An empty list fails the job.

**2. Add `.github/workflows/pawl-check.yml`:**

```yaml
name: pawl-check
on: [push, pull_request]
permissions:
  contents: read
jobs:
  testnet:
    uses: levithefirst/pawl/.github/workflows/pawl-check-template.yml@v0.1.0
    with:
      token-file: tokens.txt
      network: testnet
      allow-unknown: true
```

Only if you wrote `tokens-mainnet.txt`, add this under `jobs:`

```yaml
  mainnet:
    uses: levithefirst/pawl/.github/workflows/pawl-check-template.yml@v0.1.0
    with:
      token-file: tokens-mainnet.txt
      network: mainnet
      allow-unknown: true
```

| Verdict | Meaning | Job |
|---|---|---|
| PASS | Every simulated transfer moved what it claimed | passes |
| SUSPECT | A transfer claimed more than it moved | always fails |
| UNKNOWN | Not checked: no holder yet, wrong network, not a token, or RPC down | passes, because of `allow-unknown: true` |

A fresh testnet token with no holder is UNKNOWN. To get a real verdict, put an address that holds it after the ID: `C... G...`.

**3. Run the same check locally** (Node 22.12 or newer, read only, sends no transaction):

```sh
REPO="$PWD"; DIR="$(mktemp -d)"
git clone -q --depth 1 -b v0.1.0 https://github.com/levithefirst/pawl "$DIR"
(cd "$DIR" && npm ci --ignore-scripts --silent && CALLER_DIR="$REPO" TOKEN_FILE=tokens.txt NETWORK=testnet ALLOW_UNKNOWN=true ./scripts/listing-gate.sh)
```

**4. Add the badge** under the title in `README.md`, if at least one token is PASS. If all are UNKNOWN, nothing was checked yet: leave it out and tell the user.

```md
[![Token-Checked by Pawl](https://img.shields.io/badge/Token--Checked_by_Pawl-1D4ED8)](https://getpawl.vercel.app)
```

## Path B: guard in Rust

**1. Copy the guard** next to the contract's `lib.rs`. It is one MIT file whose only dependency is your own `soroban-sdk`. Run this in the contract's crate:

```sh
curl -fsSL https://raw.githubusercontent.com/levithefirst/pawl/v0.1.0/crates/pawl_guard/src/lib.rs | sed '/^#!\[no_std\]$/d' > src/pawl_guard.rs
```

Tested this way on soroban-sdk 21, 22, 23 and 25 to 30. Copying avoids a version clash: the crate itself pins `=30.0.0`.

**2. Add the 5 lines.** At the top of `lib.rs`:

```rust
#[allow(dead_code)]
mod pawl_guard;
use soroban_sdk::panic_with_error;
```

Then replace each incoming `token::Client::new(&env, &token).transfer(&from, &env.current_contract_address(), &amount);` with:

```rust
let got = pawl_guard::measured_transfer_in(&env, &token, &from, amount)
    .unwrap_or_else(|e| panic_with_error!(&env, e));
```

**3. Use `got`, not `amount`, in everything after it:** shares, price, reserves, stored balances, events. Keep the existing `from.require_auth()`.

Optional, for payouts: `pawl_guard::checked_transfer_out(&env, &token, &to, amount)` with the same `unwrap_or_else`. It checks that the contract paid exactly `amount`.

**4. Test with a token that lies.** Save as `src/pawl_guard_test.rs` and add `#[cfg(test)] mod pawl_guard_test;` to `lib.rs`. `soroban-sdk` needs the `testutils` feature in `[dev-dependencies]`.

```rust
use crate::pawl_guard::{measured_transfer_in, PawlError};
use soroban_sdk::{contract, contractimpl, testutils::Address as _, Address, Env};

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
```

On soroban-sdk 21, use `env.register_contract(None, LyingToken)` instead of `env.register(LyingToken, ())`. On 21 to 23, if tests fail to compile inside `soroban-env-host`, run `cargo update -p ed25519-dalek@3.0.0 --precise 2.2.0`.

That tests the guard. Also add one test that calls this contract's own deposit or swap function with `LyingToken` and expects `Error(Contract, #100)`. Then run `cargo test`.

**5. Add the badge** once the tests pass:

```md
[![Guarded by Pawl](https://img.shields.io/badge/Guarded_by_Pawl-1D4ED8)](https://getpawl.vercel.app)
```

| Code | Refused because |
|---|---|
| 100 | Less arrived than claimed |
| 101 | The payout did not match what left the contract |
| 102 | The balance change does not fit in `i128` |
| 103 | The amount was 0 or less |

## Why not a watcher that pauses the contract?

A pause watcher sees a bad transaction and then sends its own. By then the first one has settled, and the watcher needs a key that can pause you. Pawl runs inside the swap. If the deposit did not arrive, the call fails before the payout line and Soroban rolls it all back, before a single stroop leaves. No off-chain watcher, no shared admin key, no reaction delay.

## Scope

- Fee-on-transfer tokens are refused with #100, by design.
- A token that also lies in `balance()` can pass the guard, so only list tokens whose code you trust.
- PASS describes the simulated transfers, not every future one.
- Not audited.

## Verify Pawl itself

- The same lie on testnet: [paid by an unguarded pool](https://stellar.expert/explorer/testnet/tx/f1116ada29aa8135b35550dda799c0d777d549f547c8891ae7c77f215e1d3924), [refused with #100 by a guarded one](https://stellar.expert/explorer/testnet/tx/8fefca2f388e4104c9efc4d935428f640230203c81f61bb18eb3ff1028f47b14).
- Pawl runs the Path A workflow on itself: [pawl-check.yml](https://github.com/levithefirst/pawl/blob/main/.github/workflows/pawl-check.yml).
- Source: https://github.com/levithefirst/pawl

When done, report the files you changed, each token's verdict and the `cargo test` result.
