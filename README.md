# Pawl: a trading pool that cancels the swap when a coin lies about what it sent
On 6 Dec 2026 an attacker drained six Aquarius pools on Stellar for about $119.6K. The pools were paused 40 minutes after the first drain.  
I built a pool that counts its own money before and after every swap. If the numbers do not match what the swap promised, the swap cancels in the same transaction, so nothing leaves.  
**Who it is for:** liquidity providers, teams that run Soroban pools, and anyone who lists new coins in one.  
**Try it in 10 seconds:** run npm run demo and press "Run the Dec 6 attack". No wallet, no login.  
**Proof:** 7 drain attempts replayed on testnet: the unguarded pool lost 99.9999999% of its test reserves, the guarded pool refused 7 of 7, 0 drained. `npm run replay` prints all 14 transaction hashes.  
**How to run:** git clone https://github.com/levithefirst/pawl && cd pawl && npm ci && npm run setup && npm run replay (Stellar testnet, accounts funded by the setup script).  
**Real vs simplified:** this is a testnet replica of the bug type. It is not the Ultra or Aquarius contracts. Table below.  
**What I do not claim:** a coin that also lies inside its own balance() call can fool the check. Details below.  
**Not an existing build:** Pawl cancels the swap inside the pool, in the same transaction. It does not move funds out afterwards like Emporia, an autonomous circuit breaker that exits a holder's position.

## 1. Watch it

Video: (link to be added)

The page, recorded mode, 390 px wide, after pressing the button. The verdicts
sit under the button on the first screen:

<img src="docs/screenshots/390-light-recorded-after.png" alt="Pawl demo at 390 px, light theme, after the recorded run: the ordinary pool is drained, the Pawl pool refused 7 of 7" width="320">

The page at 1280 px, dark theme, after a live run on testnet:

<img src="docs/screenshots/1280-dark-after.png" alt="Pawl demo at 1280 px, dark theme, after a live run" width="720">

All screenshots (390 and 1280, light and dark, before and after, live and
recorded) are in [docs/screenshots](docs/screenshots).

Two ways to run the page:

- `npm run demo`: the live demo on http://127.0.0.1:8787. Each press sends 14
  real testnet transactions from throwaway test accounts. Needs `npm run setup`
  once. Measured on 16 Dec 2026 at 390 px: first refusal on screen after 4.9 s
  and 6.4 s, the whole run in 14.3 s and 16.5 s (two runs; at 1280 px, 3.4 s to
  3.9 s and 13.5 s to 14.2 s).
- `npm run demo:recorded`: the page alone, no keys, no server, on port 4173. It
  plays back the run of 16 Dec 2026 17:28 UTC and says so on screen ("Recorded
  testnet run. No wallet. No login."). First refusal after 2.9 s, done in 6.4 s.

## 2. What happened on 6 Dec

At 12:42 UTC on 6 Dec 2026 the first of six Aquarius pools on Stellar was
drained, and all six were drained by 12:47 UTC. The pools paid out for deposits
that never arrived; the attacker did not create any tokens. An alert went out
at 13:00 UTC. The pools were paused at 13:22 UTC, 40 minutes after the first
drain, and about $119.6K was gone.

## 3. What Pawl does

A pool asks the incoming coin to transfer the trader's deposit. The coin's
`transfer()` is someone else's code, and it can say "done" without moving the
full amount, or anything. Pawl does not ask the coin. In the same swap it:

1. refuses a claimed amount of 0 or less before the coin is called (error 103);
2. reads the pool's own balance of the incoming coin, transfers, reads it again,
   and refuses if less arrived than the trader claimed (error 100);
3. prices the swap from what arrived, never from the claim;
4. pays out, then checks the pool's balance fell by exactly the payout
   (error 101) and the trader's balance rose by exactly the payout (error 104).

An error rolls back the whole Soroban transaction, so a refused swap moves
nothing.

The replay, run on Stellar testnet on 16 Dec 2026 at 17:28 UTC (ledgers 6283685
to 6283689, 17.7 s), sent the same 7 attacks at two pools that each started with
1,000 LIAR and 1,000 XLM:

| # | Attack | Ordinary pool | Pawl pool |
|---|---|---|---|
| 1 | Phantom deposit: coin claims 100, moves 0 | paid 54.8332672 XLM | refused, #100 |
| 2 | Short deposit: claims 100, moves 0.0000001 | paid 47.5316712 XLM | refused, #100 |
| 3 | Skim: claims 100, moves 90 | paid 75.5698002 XLM | refused, #100 |
| 4 | Misdirected: claims 100, sends it to the attacker's other account | paid 90.6610893 XLM | refused, #100 |
| 5 | Repeat drain: claims 2,000, moves 0 | paid 380.9063526 XLM | refused, #100 |
| 6 | Final sweep: claims 10^19, moves 0 | paid 286.5393826 XLM | refused, #100 |
| 7 | The Dec 6 method: negative transfer, claims -100 | paid 63.9584368 XLM | refused, #103 |

The ordinary pool went from 1,000 XLM to 0.0000001 XLM. The Pawl pool still held
1,000 XLM and 1,000 LIAR. Every hash is in section 6 and in
[data/replay-results.json](data/replay-results.json).

Attack 7 is the method of the 6 Dec bug type: the coin treats a negative
transfer as nothing to do and reports success, and the ordinary pool replica
prices from the size of the claim. That sign slip is my choice for the replica,
not code quoted from any real pool.

**Re-entry.** Pawl takes no lock. Soroban does not let a contract be re-entered
while it is on the call stack: in soroban-env-host 30.0.1 both `call` and
`try_call` use `ContractReentryMode::Prohibited`. Stellar's write-up says the
same: "Don't allow contract re-entry, which is what Soroban does!"
(https://stellar.org/blog/developers/sorobans-technical-design-decisions-learnings-from-ethereum).
Details in [docs/NOTES.md](docs/NOTES.md).

## 4. The 5 lines

These are the lines in `contracts/pool_pawl/src/lib.rs` that move coins. The
ordinary pool is the same contract with the plain `transfer` calls instead. A
test (`crates/attack_tests/tests/readme_snippet.rs`) fails if this README and
the compiled source ever differ.

```rust
// Pawl guard: price and book only what arrived, check what left and landed.
let got = pawl_guard::measured_transfer_in(&env, &coin_in, &user, amount_in)?;
let amount_out = pool_core::quote(&side, got, cfg.fee_bps, min_out)?;
pawl_guard::checked_transfer_out_received(&env, &side.coin_out, &user, amount_out)?;
pool_core::commit(&env, &user, &coin_in, &side, amount_in, got, amount_out)?;
```

To add it to your own pool, with the diff and every error code:
[docs/INTEGRATE.md](docs/INTEGRATE.md). A patch that adds the payout check to
the Soroswap core pair (Apache 2.0, pinned commit, not compiled) is in
[examples/soroswap-pair](examples/soroswap-pair).

## 5. pawl-check

`pawl-check` screens a coin before you list it. It simulates small transfers on
testnet into a probe contract and compares the claim, the sender's balance, the
receiver's balance and the transfer event, then checks that a negative transfer
is refused. It signs nothing.

```sh
npm run pawl-check -- CDFEJTVQFTAUYRZ3GUIV5M7M5HVED3YDLTLZOHAURQMK3SXZCPO2JRZV
```

A sample (the Phantom test coin, from `data/pawl-check-results.txt`):

```
  probe: claimed 1 FX2, sender down 0 FX2, receiver up 0 FX2, event 1 FX2
  probe: claimed 0.0000001 FX2, sender down 0 FX2, receiver up 0 FX2, event 0.0000001 FX2
  probe: claimed 100 FX2, sender down 0 FX2, receiver up 0 FX2, event 100 FX2
  probe: claimed -0.0000001 FX2, the coin refused it (correct)
Verdict: SUSPECT (mismatch on 3 of 4 probes)
A coin can behave on a probe and still lie later. This is a screen, not proof.
exit code: 2
```

| Verdict | Exit code | Meaning |
|---|---|---|
| PASS | 0 | Every probe matched, or it is a Stellar Asset Contract (built into the protocol) |
| SUSPECT | 2 | At least one probe did not match, or a negative transfer reported success |
| UNKNOWN | 3 | It could not probe: no funded holder found, the coin is unreachable, or a call failed |

The test coins (`npm run check:fixtures`, 16 Dec 2026):

| Coin | Verdict | Exit | What the probes saw |
|---|---|---|---|
| Honest fixture | PASS | 0 | matched on all 4 probes |
| PhantomTransfer fixture | SUSPECT | 2 | mismatch on 3 of 4 |
| ShortTransfer fixture | SUSPECT | 2 | mismatch on 2 of 4 |
| FullLiar fixture | SUSPECT | 2 | mismatch on 3 of 4: the receiver's balance rose, the sender's did not fall |
| LIAR (honest account) | PASS | 0 | matched on all 4 probes |
| LIAR from the NegativeTransfer account | SUSPECT | 2 | accepted a transfer of -0.0000001 LIAR and reported success |
| XLM | PASS | 0 | Stellar Asset Contract |

Third party testnet tokens (16 Dec 2026, `data/pawl-check-real-tokens.txt`):

| Coin | Contract | Verdict | Exit |
|---|---|---|---|
| USDC, issuer GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 | CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA | PASS (Stellar Asset Contract) | 0 |
| EURC, issuer GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO | CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ | PASS (Stellar Asset Contract) | 0 |
| XLM | CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC | PASS (Stellar Asset Contract) | 0 |
| ULKW, a Soroswap testnet custom token | CAT5LVARRSDJGFHYA6NKZ4JLXTBJTVRZQRCOEK72ENW6COGPZJFJUZMQ | UNKNOWN: no funded holder found | 3 |
| VOLV, a Soroswap testnet custom token | CCN65IVRTYROTAJLNLWS2KPZTKH3MUZGPNLGZRCOHKAAZAW6OXXTOYDF | UNKNOWN: no funded holder found | 3 |
| Custom WASM token with symbol kvUSDC | CDPA6UK4WBQREP3JQIPZPNTG7W7M7ICX3B3JMMUKSVSUAQJ3EZ6IWWHA | PASS with `--holder`: matched on all 4 probes | 0 |
| Custom WASM token with symbol EURAUdev | CDDD5WEJY43NC6VOTTM23QRLHIB5O3CRNFHXA6ALTYM6V7ENKPYIE3EW | PASS with `--holder`: matched on all 4 probes | 0 |
| Custom WASM token with symbol USDC (a different contract from the USDC Stellar Asset Contract above) | CB3TLW74NBIOT3BUWOZ3TUM6RFDF6A4GVIRUQRQZABG5KPOUL4JJOV2F | PASS with `--holder`: matched on all 4 probes | 0 |
| Custom WASM token with symbol agUSD | CDYGJNT4QVRACCSYHVYPSPXE4UWGJM455WGAFXIJRBPI5IFB2TAAZSTG | PASS with `--holder`: matched on all 4 probes | 0 |

UNKNOWN means "not checked", not "bad". More in [docs/PAWL-CHECK.md](docs/PAWL-CHECK.md).

**A coin can behave on a probe and still lie later. This is a screen, not proof.**

## 6. Verify me

Everything runs on Stellar testnet. A ledger closes about every 5 s, so setup
and replay wait on the network more than on your machine.

1. Install Rust 1.97.0 with `wasm32v1-none`, Stellar CLI 30.0.1 and Node 22.12
   or newer. The exact commands (the same ones CI uses) are in
   [AGENTS.md](AGENTS.md#install-the-toolchain-linux-x86_64-the-same-commands-ci-uses).
   `stellar --version` should print `stellar 30.0.1`.
2. `npm ci`
3. `npm run setup`: makes throwaway testnet keys in `.env.testnet`, funds them
   with friendbot, builds and deploys every contract, seeds both pools. My last
   run took 37.5 s and ended:
   ```
   Both pools seeded with 1,000 LIAR and 1,000 XLM. 41 setup transactions.
   Wrote data/deployments.json. Next: npm run replay
   ```
   Setup always deploys fresh replicas, so if testnet was reset or anything
   expired, running it again fixes it.
4. `npm run replay`: sends the 7 attacks at both pools (14 transactions), prints
   each hash with a stellar.expert link, and ends with the Proof Line. Your
   hashes and ledgers will be your own. The run above ended:
   ```
   Finished in 17.7s. Wrote data/replay-results.json.

   7 drain attempts replayed on testnet: the unguarded pool lost 99.9999999% of its test reserves, the guarded pool refused 7 of 7, 0 drained.
   ```
5. `npm run replay -- --verify`: reads the 14 transactions back from the chain
   and checks status, ledger, payouts, reserves and error codes against the
   file. Run on the committed file on 16 Dec 2026:
   ```
     OK   plain attack 1  fc806afd7f25201531bd9f6e5d27c653cf59101336ce65bdf254a3cf439f4268  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 2  1ff28bc1d2facfe93f528175a2b379173bcd66975ff8335d2a8e8c16012067f1  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 3  0263b11e9c9ff57211aff06c14452640824757f7b091336cc5820a6728812639  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 4  494304c7115e1b25a6fb3d4039923ed469742cffa086464ee54f890df54f8993  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 5  61fd624a9929a9c998ec075796a848a5bddd64f5117071c46fa27fa686fda703  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 6  73f03e8f9eb5a2d11a4ea3e2b57164a87fd9b53103b56bf0d2911128ff083a8b  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 7  949919efbc5c1a3ddfd4db301bbb787ecc1ed1498a0c999c5ce0e379ec468182  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   pawl  attack 1  ddc10ae2a788eaefb7824a212de5140554e158e1807cc2a255ad44ca651e8d1a  checked: status, ledger, contract error code
     OK   pawl  attack 2  ea116b5f31f1b90139a64ba9cee34fa1cba44f72e72e12becb9675095c5daa2c  checked: status, ledger, contract error code
     OK   pawl  attack 3  1e30faf88d1d2d0dbfbf1719818d83e53b0966718cadb1cacf3b104f3ab4b51d  checked: status, ledger, contract error code
     OK   pawl  attack 4  b78075402151a222022fb266c8c292415032bb114b476d020195d01ed2437f14  checked: status, ledger, contract error code
     OK   pawl  attack 5  333765c0ca45c2792644d8e683a9f299f57d21460fb70c34bbaaac2952b08680  checked: status, ledger, contract error code
     OK   pawl  attack 6  2f543f50cd5e5966d59be94d1708588571a91567c8154973d2400ab6c273ef4f  checked: status, ledger, contract error code
     OK   pawl  attack 7  e90d2030b99c2498fd3e12bafde99be6fed3a56a6a185bdcc269240d900b77e5  checked: status, ledger, contract error code

   14 of 14 transactions match the file.
   ```
6. `npm test`: the Rust tests (attacks, edge cases, the guard alone, the
   FullLiar limit, the README snippet, cost) and then the JS tests. On my last
   run: 58 Rust tests and 17 JS tests, all passing. `npm run test:e2e` adds the
   browser tests (Playwright and axe) and the server tests.
7. `npm run extend`: extends every contract instance, WASM entry and LIAR
   storage entry to the network's maximum TTL in one transaction and prints the
   new expiry. My run on 16 Dec 2026:
   ```
   Network max entry TTL: 3110400 ledgers. Extending 42 entries by up to 3110399 ledgers (latest ledger 6283713).
   ExtendFootprintTTL SUCCESS in ledger 6283714: https://stellar.expert/explorer/testnet/tx/fe418bec56a7e589f5a6e29dfc26bd8ed13d4405698a359de63e65085ad16974
   ```
   All 42 entries now live until ledger 9394113, about 14 Jun 2027 (estimated
   at 5 s per ledger).

## 7. Cost

The same honest swap (10 LIAR for XLM) simulated on both pools on testnet at
ledger 6283799, with `npm run cost`:

| Resource | Ordinary pool | Pawl pool | Difference |
|---|---|---|---|
| CPU instructions | 1,619,876 | 2,733,408 | +1,113,532 (+68.7%) |
| Disk read bytes | 144 | 144 | +0 |
| Write bytes | 1,108 | 1,108 | +0 |
| Ledger entries read | 10 | 11 | +1 |
| Ledger entries written | 5 | 5 | +0 |
| Minimum resource fee (stroops) | 18,458 | 19,037 | +579 (+3.1%) |

579 stroops is 0.0000579 XLM per swap. The RPC does not report memory; on the
host cost model with the real WASM builds the guard adds 229,061 bytes (+9.3%).
The receiver check alone adds 103,245 CPU instructions and 19,033 bytes, so
`pool_pawl` keeps it. Sources and method: [docs/COST.md](docs/COST.md).

## 8. Real vs simplified

| Part | Real or simplified |
|---|---|
| Network | Stellar testnet, Protocol 30. Not mainnet, no real money |
| Balance check | Real contract code, deployed and running on chain |
| Buggy coin (LIAR) | A replica of the bug type that can lie per sender. Not the Ultra or Aquarius contracts |
| Ordinary pool | A real deployed minimal constant product pool without the check. Not Aquarius's code |
| Attacks | Real transactions with real hashes, sized for testnet (pools of 1,000 XLM) |
| Refusals | Real failed transactions with the error code on chain |
| Payout coin | Real testnet XLM through the native asset contract. Only the incoming coin is a replica |
| Attack 5 | The repeated drain is batched: 20 repeats of attack 1 as one swap that claims 2,000 and moves 0, so the run stays at 14 transactions and under 20 s |
| Demo | Live mode sends real transactions. Recorded mode plays back a real run and says so on screen |
| Checker | A real RPC probe. It cannot prove a coin honest |

## 9. What I do not claim

- **A coin that lies in `balance()` too fools the check.** The test
  `full_liar_fools_balance_check` measures it: the Pawl pool accepts a FullLiar
  deposit of 100 LIAR, `balance()` reports the 100 as arrived, no LIAR really
  arrives, and real XLM leaves the pool, exactly as in the ordinary pool.
  pawl-check did flag that coin SUSPECT, from the sender's side: the receiver's
  balance rose but the sender's did not fall. The replay runs it on testnet too,
  separate from the 7 attacks and not counted in the Proof Line: a second copy
  of the Pawl pool paid 90.6610893 XLM for 100 LIAR that never arrived,
  transaction
  [500dff67...5eaa](https://stellar.expert/explorer/testnet/tx/500dff673d9360171a9fb831e6e0a882a449729b8448a9ca6da5a3b8bd885eaa).
- **The same holds on the payout side.** The receiver check reads the
  receiver's balance with the outgoing coin's own `balance()`, so an outgoing
  coin that lies in `balance()` fools it too.
- **The receiver check refuses a coin that moves the payout on during its own
  `transfer`** (error 104, the whole swap rolls back, nothing is lost). A trader
  contract that forwards the payout after `swap` returns is fine. See
  [docs/INTEGRATE.md](docs/INTEGRATE.md) and
  `crates/attack_tests/tests/receiver_forwarding.rs`.
- **The ordinary pool accepts negative claims because I built it that way.** It
  sends no zero or sign check before the transfer and prices from the size of
  the claim (`amount_in.unsigned_abs()` in `contracts/pool_plain/src/lib.rs`).
  That is my choice for the replica, not code from any real pool. On testnet it
  paid 75.5698002 XLM for a claim of -100 LIAR, transaction
  [00710a2c...502c](https://stellar.expert/explorer/testnet/tx/00710a2c9173ecdb0bfca81055cbddd7abcd8b51cfd1a07a6e346b4773e6502c);
  the Pawl pool refused the same claim with #103,
  [082cbd3a...4837](https://stellar.expert/explorer/testnet/tx/082cbd3a7606e3e8ef5a03dc5035c78afb62f3041fe2f81e303194113fe64837).
- No protection against bugs in the pool's own math, bad or manipulated prices,
  or a compromised admin key.
- It protects one swap at a time. It does not watch the network or send alerts.
- These are replicas of the bug type. The real Ultra and Aquarius contracts were
  not touched or tested.
- pawl-check is a probe, not a proof.
- Testnet only. Not audited. Do not use it with real money.

## 10. How it compares

| | Pawl (this repo) | Emporia | use-assay/Assay |
|---|---|---|---|
| Where it runs | Inside the pool, same transaction as the swap | Off chain quant model decides, KeeperHub executes the exit on chain | Off chain scanner writes attestations to an on-chain registry; a contract reads the registry in the same transaction |
| What it stops | The swap that is lying right now | Moves a holder's funds out of a pool when its risk score crosses a threshold | Lets a contract refuse assets whose issuer can freeze or claw back balances |
| Needs someone to act | No, it cancels itself | No. It is autonomous: the model decides and KeeperHub executes | The integrating contract must call get_safety and act on the result |
| What it cannot do | Catch a coin that also lies in balance() | Cancel a swap inside the pool; it moves a holder's position out | Judge anything except issuer powers such as freeze and clawback (inferred from its stated scope) |

## 11. What's next

- Fuzz the guard with random lying coins, not just the seven I wrote.
- More pawl-check probes: the `transfer_from` path and repeated transfers.
- Publish `pawl_guard` as a crate once someone other than me has reviewed it.
- An independent security review. Until then this is a testnet demo, not for
  real money.

## 12. Repo map

| Path | What it is |
|---|---|
| `crates/pawl_guard` | The guard: `measured_transfer_in`, `checked_transfer_out`, `checked_transfer_out_received` |
| `crates/pool_core`, `crates/pool_math` | Shared pool logic and constant product math |
| `contracts/liar_token` | The LIAR test coin, which can lie per sender |
| `contracts/pool_plain`, `contracts/pool_pawl` | The same pool without and with the guard |
| `contracts/pawl_probe` | Measures a transfer for pawl-check |
| `crates/attack_tests` | Rust tests: attacks, edge cases, the guard alone, cost, the README snippet |
| `scripts/` | setup, replay, verify, reset, extend, cost |
| `cli/` | pawl-check |
| `web/` | The demo page and its local run server |
| `data/` | Real outputs of testnet runs |
| `docs/` | NOTES (decisions and gate outputs), COST, INTEGRATE, PAWL-CHECK, THEME, screenshots |
| `examples/` | The Soroswap core pair patch |

Every command and the rules for working in this repo are in
[AGENTS.md](AGENTS.md).

| Environment variable | Default | Used by |
|---|---|---|
| `PAWL_RPC_URL` | `https://soroban-testnet.stellar.org` | scripts and the demo server |
| `PAWL_DEMO_PORT` | `8787` | demo server (binds 127.0.0.1 only) |
| `PAWL_ENV_FILE` | `.env.testnet` | path of the throwaway key file |

## 13. Pinned versions

| Tool | Version |
|---|---|
| Stellar CLI | 30.0.1 |
| soroban-sdk | =30.0.0 |
| Rust | 1.97.0, target `wasm32v1-none` |
| Node | 22.12 or newer (ESM, TypeScript strict) |
| @stellar/stellar-sdk | 17.4.0 exact |
| Vite | 8.4.4 (vanilla TS, no framework) |
| Playwright | 1.63.0 (tests only) |
| axe-core | 4.14.1 (tests only) |

The page uses IBM Plex Sans and IBM Plex Mono, self hosted (SIL Open Font
License).

## 14. Built during Full Orbit

All of this was written during Stellar Hacks: Full Orbit. The first commit is
`c881dc00fef096895e1caf9f9194b28dbe1433b5`, 16 Dec 2026 15:18:25 UTC
("Scaffold Cargo workspace and add checked constant product math crate").
