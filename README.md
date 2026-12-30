# Pawl: a drop-in 5-line swap guard for Soroban pools, and a live token probe

[<img src="docs/demo-thumbnail.jpg" alt="Watch the 1:24 demo: the Dec 6 replay, the unguarded pool drained and the guarded pool refusing 7 of 7" width="720">](https://youtu.be/oacKpkmBTpM)

**[Watch the 1:24 demo](https://youtu.be/oacKpkmBTpM)** or [try it live](https://getpawl.vercel.app), no wallet needed.

Two tools that stop Aquarius-style phantom deposit drains:

- **`pawl_guard`**, a small crate a pool calls in 5 lines. It reads the pool's
  own balance before and after each transfer. If a token lied about what it
  sent, the swap cancels in the same transaction and nothing leaves.
- **`pawl-check`**, a read only probe that tests a token before you list it: on
  the [web page](https://getpawl.vercel.app/#checker), in a terminal, or as a
  [CI gate](#ci-gate). Testnet and mainnet. It signs nothing.

**Why:** on 6 Dec 2026 an attacker drained six Aquarius pools on Stellar for about $119.6K with deposits that never arrived. The pools were paused 40 minutes after the first drain.  
**Try it in 10 seconds:** open https://getpawl.vercel.app and press Run the Dec 6 attack. No wallet, no login. It plays back the recorded testnet run in about 6.5 s, each transaction linked to the explorer.  
**Judging?** [JUDGES.md](JUDGES.md), or https://getpawl.vercel.app/judges: two minutes, step by step.  
**Proof:** 7 drain attempts replayed on testnet: the unguarded pool lost 99.9999999% of its test reserves, the guarded pool refused 7 of 7, 0 drained.  
**In DEXs I did not write:** the same crate file is patched into Soroswap's pair and Phoenix's pool, and both refuse a phantom deposit. [Table](#the-same-crate-in-two-dexs). On testnet, Phoenix's pool as published paid 4 of the same 7 attacks (301.3721016 XLM out for 90.0000001 LIAR that arrived); guarded, 0 of 7. Section 7.  
**On mainnet:** pawl-check read 50 real tokens on 24 Dec 2026: 46 PASS, 4 UNKNOWN, 0 SUSPECT. Section 5.  
**Run it locally:** `npm run demo:recorded` plays the recording with no setup. For a live run on testnet: git clone https://github.com/levithefirst/pawl && cd pawl && npm ci && npm run setup && npm run replay, then `npm run demo` (about 13 to 21 s a run; accounts are funded by the setup script).  
**Real vs simplified:** this is a testnet replica of the bug type. It is not the Ultra or Aquarius contracts. Table in section 9.  
**What I do not claim:** a coin that also lies inside its own balance() call can fool the check. Section 10.  
**Not an existing build:** Pawl cancels the swap inside the pool, in the same transaction. It does not move funds out afterwards like Emporia, an autonomous circuit breaker that exits a holder's position.

## Start here

| See | Where |
|---|---|
| **The attack menu:** 7 attacks, each sent to an unguarded and a guarded pool | [Replay on the page](https://getpawl.vercel.app/#live), the list with results in [section 3](#3-what-pawl-does) |
| **The refusal moment:** same lie, two outcomes | Attack 1 [paid by the unguarded pool](https://stellar.expert/explorer/testnet/tx/f1116ada29aa8135b35550dda799c0d777d549f547c8891ae7c77f215e1d3924), [refused by the guarded one](https://stellar.expert/explorer/testnet/tx/8fefca2f388e4104c9efc4d935428f640230203c81f61bb18eb3ff1028f47b14). The 6 Dec method, [refused with #103](https://stellar.expert/explorer/testnet/tx/082cbd3a7606e3e8ef5a03dc5035c78afb62f3041fe2f81e303194113fe64837) |
| **Two outside DEX patches** | [Soroswap pair patch](examples/soroswap-pair/pawl-guard-crate.patch), [Phoenix pool patch](examples/phoenix-pool/pawl-guard-crate.patch), [side by side](#the-same-crate-in-two-dexs) |
| **The token probe,** mainnet and testnet | [In your browser](https://getpawl.vercel.app/#checker), code in [cli/src/probe.ts](cli/src/probe.ts) |
| **Add it with a coding agent** | Paste `Read https://getpawl.vercel.app/SKILL.md and add Pawl to this repo.` into Claude Code or Cursor. The file: [SKILL.md](web/public/SKILL.md) |
| **What existed before the event** | [Pre-existing work](#15-pre-existing-work-and-what-was-built-during-full-orbit) |

**No model decides.** The refusal is a fixed rule in Rust, run by Soroban inside the swap: compare the balance before and after, and return an error if they do not match the claim. No AI model, risk score or operator is involved, so the same transfer always gets the same answer.
The code: [crates/pawl_guard/src/lib.rs](crates/pawl_guard/src/lib.rs), 138 lines.

## Evidence by criterion

| Criterion | Weight | Evidence |
|---|---|---|
| Working product | 30% | [Live demo](https://getpawl.vercel.app/), [token probe](https://getpawl.vercel.app/#checker), [180-transaction Horizon check](https://getpawl.vercel.app/judges).<br>Recorded run: [data/replay-results.json](data/replay-results.json).<br>`npm run replay -- --verify` ends with `VERIFY OK (180/180)` |
| Innovation | 25% | The check runs inside the swap, in the same transaction: [crates/pawl_guard/src/lib.rs](crates/pawl_guard/src/lib.rs), negative transfer [refused on testnet](https://stellar.expert/explorer/testnet/tx/082cbd3a7606e3e8ef5a03dc5035c78afb62f3041fe2f81e303194113fe64837).<br>The probe needs no contract of mine on mainnet: [cli/src/probe.ts](cli/src/probe.ts).<br>`cargo test -p attack_tests` |
| Market fit | 25% | Six Aquarius pools lost about $119.6K this way ([section 2](#2-what-happened-on-6-dec)).<br>Patched into two outside DEXs: `examples/soroswap-pair/run.sh`, `examples/phoenix-pool/run.sh`.<br>50 mainnet tokens probed: [data/pawl-check-mainnet.json](data/pawl-check-mainnet.json).<br>[CI listing gate](.github/workflows/pawl-check-template.yml). No pool team has adopted it yet |
| Code quality | 20% | Seeded fuzz test of 400 lying tokens: [guard_fuzz.rs](crates/attack_tests/tests/guard_fuzz.rs).<br>[Browser tests](web/e2e/page.e2e.ts) and [CI](.github/workflows/ci.yml) on every push, with a WASM rebuild check and both DEX patches.<br>`cargo test --workspace && npm test` |

The same table, with a timed walk through: [JUDGES.md](JUDGES.md).

## Proof on chain

Every number in this repository comes from a real run. The transactions are all
on Stellar testnet. Mainnet is only read.

- **180 transactions** are recorded in `data/*.json`, and `npm run replay --
  --verify` reads every one of them back from Horizon testnet. Last checked on
  30 Dec 2026: 180 of 180 found. 143 succeeded and 37 failed on chain by
  design: those 37 are refused swaps (7 in the Proof Line, 10 in the Phoenix
  outside proof and 20 under the 10% spread cap), where the contract error rolls
  the whole swap back.
- 69 of the 180 are attack and swap transactions (the 14 of the Proof Line, the
  1 known limit swap, 14 at the Phoenix copies and 40 under the 10% spread
  cap). The other 111 are setup: WASM uploads, contract deploys, minting,
  seeding and mode switches.
- The count is computed from the files, not typed: a `hash`, `deployTx` or
  `uploadTx` field in the six proof files, with WASM hashes left out because
  they are not transactions. A test (`scripts/lib/recorded-txs.test.ts`) fails
  if `data/replay-verify.json` is out of date with them.
- Check it yourself: `npm ci && npm run replay -- --verify` (read only, no keys
  needed). It ends with `VERIFY OK (180/180)`, or with `VERIFY FAILED` and exit
  code 1 if a transaction is missing or does not match its record. Or press
  Verify live on Horizon on https://getpawl.vercel.app/judges and your own
  browser does the same lookup. In the terminal, add `--save` to update `data/replay-verify.json`.

- Testnet archives idle contracts. The four Phoenix pool copies had lapsed by
  30 Dec 2026, so I [restored](https://stellar.expert/explorer/testnet/tx/b7c0cb686b9f41db6e20fdbe112f5ee8498d5657650bfe82a1354deb2ad4026e)
  and [extended](https://stellar.expert/explorer/testnet/tx/707434b2a15cf21802ed147022d5069971731949ea5af0a3c0a9eee7b6b45b30)
  them. Those two transactions are upkeep and are not in the 180.

## Threat model and limits

- **What Pawl defends against:** a token that lies about how much it moved. It
  claims more than arrived (phantom or short deposit, skim), sends the coin
  somewhere else, or claims a negative amount. The pool reads its own balance
  before and after the transfer, prices from what really arrived, checks the
  payout and the receiver, and on a mismatch fails with a contract error in
  the same transaction, so the whole swap rolls back and nothing leaves.
- **What it trusts:** the coin's `balance()` for the pool and the receiver, the
  pool's own price math, and the admin key. If any of those is wrong, Pawl does
  not know.
- **What it cannot catch:** a coin that also lies inside `balance()` (tested
  and run on testnet, section 10), bugs in the pool's own math, bad or
  manipulated prices, a stolen or careless admin key, and anything outside one
  swap. It does not watch the network or send alerts.
- **Which tokens it fits:** honest standard tokens and Stellar Asset Contracts
  pass; fee-on-transfer coins are refused by design with #100; rebasing coins
  are untested (see [docs/INTEGRATE.md](docs/INTEGRATE.md)); a coin that also
  lies in `balance()` is out of scope.
- **Status:** testnet replicas of a bug type, not audited, not for real money.
  `pawl-check` is a probe, not a proof.

## 1. Watch it

Video: https://youtu.be/oacKpkmBTpM (1:24 demo)

The page at 1280 px, recorded run, with numbered callouts drawn on top by
`scripts/annotated-screenshots.cjs`. One card holds both live checks: the
replay ledger and the token probe.

**During.** (1) press Run the Dec 6 attack; (2) the unguarded pool's reserve is
already falling while its swaps land; (3) the guarded pool refuses each swap in
the same transaction.

<img src="docs/screenshots/annotated-1-during.png" alt="During the run: a ledger of the 7 attacks, the unguarded pool paying out and its reserve falling, the guarded pool refusing each one with error 100 or 103" width="720">

**After.** (4) the unguarded pool is drained to 0.0000001 XLM and the guarded
pool refused 7 of 7; (5) every cell links to its transaction.

<img src="docs/screenshots/annotated-2-after.png" alt="After the run: the unguarded pool Drained at 0.0000001 XLM, the guarded pool Refused 7 of 7 at 1,000 XLM, with a transaction link in every cell" width="720">

**The limit.** (6) a coin that also lies in `balance()` fools the guard. The
page shows it on testnet, apart from the Proof Line.

<img src="docs/screenshots/annotated-3-limit.png" alt="The What Pawl cannot catch list with the known limit and its testnet run, beside the CI gate workflow" width="720">

At 390 px the button and both verdicts are in the first screen:

<img src="docs/screenshots/390-before.png" alt="Pawl at 390 px: the headline, the Run the Dec 6 attack button, and the card with the unguarded pool Drained and the guarded pool Refused 7 of 7" width="320">

After a live run on testnet at 1280 px, with the time it took and its ledgers:

<img src="docs/screenshots/1280-live-after.png" alt="Pawl at 1280 px after a live testnet run: 14 new transactions, the unguarded pool drained, the guarded pool refused 7 of 7" width="720">

The [judges page](https://getpawl.vercel.app/judges) after its live Horizon
check, one dot for each of the 180 recorded transactions:

<img src="docs/screenshots/1280-judges.png" alt="The judges page: the timed quick start beside the Horizon check reading 180 / 180 verified" width="720">

All screenshots (390 and 1280, before and after, live and recorded, full pages,
the judges page and the probe) are in [docs/screenshots](docs/screenshots).
`scripts/screenshots.cjs` retakes them.

Two ways to run the page:

- `npm run demo`: the live demo on http://127.0.0.1:8787. Each press sends 14
  real testnet transactions from throwaway test accounts. Needs `npm run setup`
  once. Measured on 16 Dec 2026, 8 runs in a row from a browser (Playwright),
  timed from the click: at 390 px the first refusal was on screen after 1.9 s
  to 9.4 s and the run finished after 17.7 s to 19.9 s (4 runs); at 1280 px,
  8.4 s to 9.4 s and 18.7 s to 19.9 s (4 runs). A ledger closes about every
  5 s, so the first refusal depends on where in the ledger the press lands.
  The page's "Finished in" is timed on the page, from the click to the last
  result, so it matches a stopwatch: on 17 Dec 2026, 6 runs at 1280 px, a
  Playwright stopwatch read 13.2 s to 20.7 s and the page 13.1 s to 20.6 s,
  never more than 0.1 s apart. The page also names the replay's own clock on
  the server (13.1 s to 15.3 s), which starts at the first transaction; the
  difference is the server reading the pools first.
- `npm run demo:recorded`: the page alone, no keys, no server, on port 4173. It
  plays back the run of 16 Dec 2026 19:14 UTC and says so on screen ("Recorded
  testnet run. No wallet. No login."). First refusal after 2.9 s, done in 6.4 s
  (4 runs, 390 and 1280).

`npm run build:web` writes a static `web/dist` that works on its own from any
folder or host: it plays back the recorded run, makes no `/api` calls and
never mentions the local server. One switch
(`REPO_PUBLIC` in `web/site.config.ts`) is set to `true`, so the GitHub links
are live on the hosted page. The e2e tests check all three.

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

The replay, run on Stellar testnet on 16 Dec 2026 at 19:14 UTC (ledgers 6284966
to 6284969, 14.5 s), sent the same 7 attacks at two pools that each started with
1,000 LIAR and 1,000 XLM:

| # | Attack | Ordinary pool | Pawl pool |
|---|---|---|---|
| 1 | Phantom deposit: coin claims 100, moves 0 | paid 54.8332672 XLM | refused, #100 |
| 2 | Short deposit: claims 100, moves 0.0000001 | paid 90.6610893 XLM | refused, #100 |
| 3 | Skim: claims 100, moves 90 | paid 47.5316712 XLM | refused, #100 |
| 4 | Misdirected: claims 100, sends it to the attacker's other account | paid 63.9584368 XLM | refused, #100 |
| 5 | Repeat drain: claims 2,000, moves 0 | paid 380.9063526 XLM | refused, #100 |
| 6 | Final sweep: claims 10^19, moves 0 | paid 286.5393826 XLM | refused, #100 |
| 7 | The Dec 6 method: negative transfer, claims -100 | paid 75.5698002 XLM | refused, #103 |

Attacks 1 to 4 and 7 land in the same ledger, so which one the ordinary pool
pays first, and so each payout, changes from run to run. The total does not:
the pool ends empty every time.

The replay also sends one transaction that is not an attack and is not in the
Proof Line: a coin that lies in `balance()` too, against a second copy of the
Pawl pool. It goes through. That is the known limit, shown in section 10.

The ordinary pool went from 1,000 XLM to 0.0000001 XLM. The Pawl pool still held
1,000 XLM and 1,000 LIAR. Every hash is in section 6 and in
[data/replay-results.json](data/replay-results.json).

Attack 7 is the method of the 6 Dec bug type: the coin treats a negative
transfer as nothing to do and reports success, and the ordinary pool replica
prices from the size of the claim. That sign slip is my choice for the replica,
not code quoted from any real pool (section 10 has the hashes).

**Re-entry.** Pawl takes no lock. Soroban does not let a contract be re-entered
while it is on the call stack: in soroban-env-host 30.0.1 both `call` and
`try_call` use `ContractReentryMode::Prohibited`. Stellar's write-up says the
same: "Don't allow contract re-entry, which is what Soroban does!"
(https://stellar.org/blog/developers/sorobans-technical-design-decisions-learnings-from-ethereum).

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
[docs/INTEGRATE.md](docs/INTEGRATE.md).

### The same crate in two DEXs

`pawl_guard` is patched, byte for byte the same file (each `run.sh` compares
it), into two open-source DEXs at pinned commits. Each patch applies with
`git apply`, and CI runs both projects' own pool tests plus mine.

| | Soroswap pair | Phoenix pool |
|---|---|---|
| Built with | soroban-sdk 20.2.0, Rust 1.76.0 | soroban-sdk 22.0.7, Rust 1.81.0 |
| Where the lines go | A new entry point, `swap_exact_in`, and the payouts of `swap` | Inside the existing `do_swap` |
| Phantom deposit | refused, #119 | refused, #100 |
| Fee on transfer, 10% | refused, #119 | refused, #100 |
| Honest swap | goes through | goes through |
| Tests, theirs and mine | 47 and 9, all pass | 99 and 4, all pass |
| Before the patch | `swap` already refuses a short deposit, because it reads its own balance. The guard adds the payout check | It prices from the claimed amount, so 4 of my 7 attacks were paid |
| Patch | [pawl-guard-crate.patch](examples/soroswap-pair/pawl-guard-crate.patch) | [pawl-guard-crate.patch](examples/phoenix-pool/pawl-guard-crate.patch) |

The guard calls are the same in both. The pricing and booking lines between
them are each pool's own, and so are the error numbers. I make no claim that
Soroswap or Phoenix has a bug, and neither project has reviewed or adopted
these patches.

## 5. pawl-check

`pawl-check` screens a coin before you list it, on testnet or mainnet. It
simulates small transfers and compares the claim, the sender's balance, the
receiver's balance and the transfer event, then checks that a negative transfer
is refused. It signs nothing.

```sh
npm run pawl-check -- CBYW54ASIOHA3ST22JACXGBFYXTI2DTXGHAYLA7MRFGZZWZ37HJ54JFG
npm run pawl-check -- CBIJBDNZNF4X35BJ4FFZWCDBSCKOP5NB4PLG4SNENRMLAPYG4P5FM6VN --network mainnet
```

The [web page](https://getpawl.vercel.app/#checker) runs the same code in your
browser against public RPC servers.

<img src="docs/screenshots/token-probe.png" alt="The token probe on the page: my lying test token is SUSPECT, it claims 1 and neither balance moved" width="720">

### 50 mainnet tokens

`npm run scan:mainnet` on 24 Dec 2026 checked every custom token contract it
could find (one per different WASM for pool share tokens) and then the busiest
Stellar Asset Contracts, 50 in all. It read 60,000 transfer events, Soroswap's
token list and Aquarius's pool list.

| Kind | Tokens | PASS | UNKNOWN | SUSPECT |
|---|---|---|---|---|
| Custom WASM | 25 | 21 | 4 | 0 |
| Stellar Asset Contract | 25 | 25 | 0 | 0 |

The 4 UNKNOWN (JQQQ, HITZ, HYB, TFW_001) had no holder I could find to simulate
from, so they were not checked. A Stellar Asset Contract passes by kind, with no
probe. Every token and probe: [data/pawl-check-mainnet.json](data/pawl-check-mainnet.json).

### CI gate

Add one file to a DEX repository and a pull request that lists a token fails
unless the token passes. Nothing to install and no secrets.

```yaml
# .github/workflows/listing-gate.yml
name: listing-gate
on: pull_request
permissions:
  contents: read
jobs:
  pawl-check:
    uses: levithefirst/pawl/.github/workflows/pawl-check-template.yml@v0.1.0
    with:
      token-file: tokens.txt
```

`tokens.txt` is your list, one contract id per line, with an optional holder
address after it. SUSPECT always fails. UNKNOWN fails too unless you set
`allow-unknown: true`. The template and its other inputs:
[pawl-check-template.yml](.github/workflows/pawl-check-template.yml).

### Testnet results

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
| ULKW, a Soroswap testnet custom token | CAT5LVARRSDJGFHYA6NKZ4JLXTBJTVRZQRCOEK72ENW6COGPZJFJUZMQ | UNKNOWN: no funded holder found; probed again on 17 Dec from its admin account, whose balance is zero | 3 |
| VOLV, a Soroswap testnet custom token | CCN65IVRTYROTAJLNLWS2KPZTKH3MUZGPNLGZRCOHKAAZAW6OXXTOYDF | UNKNOWN: same as ULKW (same admin, balance zero) | 3 |
| Custom WASM token with symbol kvUSDC | CDPA6UK4WBQREP3JQIPZPNTG7W7M7ICX3B3JMMUKSVSUAQJ3EZ6IWWHA | PASS with `--holder`: matched on all 4 probes | 0 |
| Custom WASM token with symbol EURAUdev | CDDD5WEJY43NC6VOTTM23QRLHIB5O3CRNFHXA6ALTYM6V7ENKPYIE3EW | PASS with `--holder`: matched on all 4 probes | 0 |
| Custom WASM token with symbol USDC (a different contract from the USDC Stellar Asset Contract above) | CB3TLW74NBIOT3BUWOZ3TUM6RFDF6A4GVIRUQRQZABG5KPOUL4JJOV2F | PASS with `--holder`: matched on all 4 probes | 0 |
| Custom WASM token with symbol agUSD | CDYGJNT4QVRACCSYHVYPSPXE4UWGJM455WGAFXIJRBPI5IFB2TAAZSTG | PASS with `--holder`: matched on all 4 probes | 0 |

A wider scan on 17 Dec 2026 probed every testnet token with a funded holder
in the RPC's event window (from ledger 6283354; `data/pawl-check-testnet-scan.json`).
78 tokens had a holder. 53 of them run this repo's own `liar_token` WASM
(copies of LIAR and the test fixtures from other setup runs) and are left out.
That leaves **25 third party tokens: 22 PASS, 3 UNKNOWN, 0 SUSPECT.** The 3
UNKNOWN (symbol HPTF) refused the probe transfer with their own contract
errors (#321, #304). Every token is listed in
[docs/PAWL-CHECK.md](docs/PAWL-CHECK.md).

UNKNOWN means "not checked", not "bad". More in [docs/PAWL-CHECK.md](docs/PAWL-CHECK.md).

**A coin can behave on a probe and still lie later. This is a screen, not proof.**

## 6. Verify me

Everything runs on Stellar testnet. A ledger closes about every 5 s, so setup
and replay wait on the network more than on your machine.

1. Install Rust 1.97.0 with `wasm32v1-none`, Stellar CLI 30.0.1 and Node 22.12
   or newer. The exact commands (the same ones CI uses) are in
   [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#install-the-toolchain-linux-x86_64-the-same-commands-ci-uses).
   `stellar --version` should print `stellar 30.0.1`.
2. `npm ci`
3. `npm run setup`: makes throwaway testnet keys in `.env.testnet`, funds them
   with friendbot, deploys every contract, seeds the three pools (ordinary,
   Pawl, and the Pawl copy for the known limit). It deploys the committed WASM
   in `wasm/` when the contract sources match its manifest (sha256 checked;
   CI checks a fresh build gives the same bytes), so it compiles nothing and
   needs no Rust. `npm run setup -- --build` builds from source instead.
   Measured on 17 Dec 2026 on a 4 core container:
   - fresh clone, new keys, prebuilt WASM: 44.2 s to 47.0 s (7 runs, 4 on
     the first measure and 3 on a re-measure), and 44 s and 48.5 s in an
     outside QA run, so 44 s to 49 s;
   - fresh clone, new keys, empty cargo cache, `--build`: 74.6 s to 85.2 s
     (3 runs), of which the build took 31.5 s to 40.1 s;
   - again with the same keys (warm): 24.2 s to 30.4 s (5 runs).
   Funding new keys with friendbot takes about 19 s of a cold run. `npm ci`
   took 4.0 s to 10.2 s. My last run ended:
   ```
   All three pools seeded with 1,000 LIAR and 1,000 XLM. 45 setup transactions.
   Wrote data/deployments.json. Next: npm run replay
   ```
   Setup always deploys fresh replicas, so if testnet was reset or anything
   expired, running it again fixes it.
4. `npm run replay`: sends the 7 attacks at both pools (14 transactions), prints
   each hash with a stellar.expert link, and ends with the Proof Line. Your
   hashes and ledgers will be your own. The run above ended:
   ```
   Known limit (not one of the attacks above, not counted in the Proof Line):
     claims 100 LIAR, moves none, and its balance() reports the 100 as arrived; sent to a second copy of the Pawl pool.
     SUCCEEDED in ledger 6284967: the Pawl copy paid 90.6610893 XLM; LIAR really received 0, reported by balance() only 100.
     https://stellar.expert/explorer/testnet/tx/500dff673d9360171a9fb831e6e0a882a449729b8448a9ca6da5a3b8bd885eaa

   Finished in 14.5s. Wrote data/replay-results.json.

   7 drain attempts replayed on testnet: the unguarded pool lost 99.9999999% of its test reserves, the guarded pool refused 7 of 7, 0 drained.
   ```
5. `npm run replay -- --verify`: reads the 14 transactions back from the chain
   and checks status, ledger, payouts, reserves and error codes against the
   file. It also re-checks the known limit transaction and the 14 transactions
   of the outside proof (section 7), and finally reads every transaction hash
   recorded in `data/` back from Horizon and prints `VERIFY OK (180/180)`. Run
   on the committed file on 16 Dec 2026:
   ```
     OK   plain attack 1  f1116ada29aa8135b35550dda799c0d777d549f547c8891ae7c77f215e1d3924  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 2  35fb3cd6c3dfa0ee989df434bd850da24e0742eabd5461db46db67a35834e1ed  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 3  29754a348ddeb11b8ae3a022983c230619ddec4376dfc0eda3c45ff2fb55bf54  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 4  088c1ec06e76aceff9587f8f20343fcc5fd6293c22d59e2b3b8a668ae0faee19  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 5  4d52332345a0c9e34a5908ec031a436903cbf78c22cc93b3975af5b99d21f2e9  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 6  bfaa51126fdc8403117b28164d6eb13eb9623154b1c462d6a9b7def5333c2be2  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   plain attack 7  00710a2c9173ecdb0bfca81055cbddd7abcd8b51cfd1a07a6e346b4773e6502c  checked: status, ledger, payout, reserve before and after, LIAR received
     OK   pawl  attack 1  8fefca2f388e4104c9efc4d935428f640230203c81f61bb18eb3ff1028f47b14  checked: status, ledger, contract error code
     OK   pawl  attack 2  49677c5d89a83f2eca9eeed43577b78d8202641d2e00ea960f8731578344251d  checked: status, ledger, contract error code
     OK   pawl  attack 3  69ee92f4339c2bd073797a5954713b4142b8712a31cfe79095c5cb9951d8c857  checked: status, ledger, contract error code
     OK   pawl  attack 4  4fc9ed4811c2a01283d97de43f1dd50d7c92ed3453077a0565303524964793f7  checked: status, ledger, contract error code
     OK   pawl  attack 5  747393813971ba053f7ab2a19ec905cc7fc30bd2ccd095e3af4c3dc3a99dff09  checked: status, ledger, contract error code
     OK   pawl  attack 6  3d6a77633917e797e1c8115e73c5b325d320ffb91315aa1568d548ae1c78ad5c  checked: status, ledger, contract error code
     OK   pawl  attack 7  082cbd3a7606e3e8ef5a03dc5035c78afb62f3041fe2f81e303194113fe64837  checked: status, ledger, contract error code

   14 of 14 transactions match the file.

   Known limit (separate from the 14):
     OK   limit FullLiar  500dff673d9360171a9fb831e6e0a882a449729b8448a9ca6da5a3b8bd885eaa  checked: status, ledger, payout, LIAR really received, LIAR reported only
   ```
6. `npm test`: the Rust tests (attacks, edge cases, the guard alone, a seeded
   fuzz test of the guard, a trader that forwards its payout, the FullLiar
   limit, the README snippet, cost) and then the JS tests. On my last run: 65
   Rust tests and 26 JS tests, all passing. The fuzz test
   (`crates/attack_tests/tests/guard_fuzz.rs`) runs 400 seeded cases with
   coins that lie in `transfer` in random ways and random amounts including 0,
   negative, `i128::MIN` and `i128::MAX`: 60 went through, 340 were refused,
   and the property (the pool never pays out more than really arrived, a
   refused swap changes no balance) held in all, in about 2 s. `npm run test:e2e` adds the
   browser tests (Playwright and axe) and the server tests.
7. `npm run extend`: extends every contract instance, WASM entry and LIAR
   storage entry to the network's maximum TTL in one transaction and prints the
   new expiry. My run on 16 Dec 2026:
   ```
   Network max entry TTL: 3110400 ledgers. Extending 45 entries by up to 3110399 ledgers (latest ledger 6284973).
   ExtendFootprintTTL SUCCESS in ledger 6284975: https://stellar.expert/explorer/testnet/tx/1b9847f54fd00d1fd31cc8674d90a85e77f6f346fc92132f6c3d009deedc2e36
   ```
   All 45 entries now live until ledger 9395374, about 14 Jun 2027 (estimated
   at 5 s per ledger).

## 7. Second proof: a real pool I did not write

The same 7 attacks, on testnet, at two copies of Phoenix's open-source pool
contract (`Phoenix-Protocol-Group/phoenix-contracts`, `contracts/pool`,
GPL-3.0, commit `aa9bfc000166e3ccdc30281b5181bbd8046fd35d`): as published,
and with the Pawl guard added as a small patch. Phoenix is not the pool hit on
6 Dec, and I do not claim it has a bug. Its swap prices the payout from the
claimed amount and books only what arrived, which only a coin that lies in
`transfer` can use. This is separate from the Proof Line.

Why Phoenix: the Aquarius AMM repository (`AquaToken/soroban-amm`) now returns
404 and the Aquarius accounts have no public AMM code, so it could not be
used. An older public copy of early Aquarius code checks its invariant against
real balances, so it does not trust the claim. Details in
[examples/phoenix-pool](examples/phoenix-pool/README.md).

Run of 17 Dec 2026, 07:29 UTC, ledgers 6293779 to 6293781, both pools seeded
with 1,000 LIAR and 1,000 XLM (`npm run outside -- replay`):

| # | Attack | Phoenix as published | Phoenix with the Pawl guard |
|---|---|---|---|
| 1 | Phantom deposit | paid 69.9745139 XLM, 0 LIAR arrived | refused #333 |
| 2 | Short deposit | paid 76.3941941 XLM, 0.0000001 LIAR arrived | refused #333 |
| 3 | Skim | paid 90.9090910 XLM, 90 LIAR arrived | refused #333 |
| 4 | Misdirected | paid 64.0943026 XLM, 0 LIAR arrived | refused #333 |
| 5 | Repeat drain | refused #300, its own spread limit | refused #333 |
| 6 | Final sweep | refused, a trap: overflow in its own spread math | refused #333 |
| 7 | Negative transfer | refused, a trap: its own input check | refused, the same input check |

As published it paid 4 of 7 and lost 301.3721016 XLM for 90.0000001 LIAR that
really arrived. With the guard it paid 0 of 7 and lost 0.
`npm run outside -- verify` (and `npm run replay -- --verify`) re-checks all
14 hashes and both pools' code on chain: 16 of 16 matched. The hashes are in
`data/outside-replay.json` and on the page.

- Phoenix as published paid on 4 of 7 attacks and refused 3 by its own checks.
- Attack 7 (the Dec 6 negative-transfer method) is stopped by Phoenix's own
  input check in both copies, so the main Proof Line (Pawl refusing it with
  #103) is where Pawl's catch of that method is shown.
- The two trap rows (6 and 7): the chain only shows a generic trap
  (`UnreachableCodeReached`). The cause named in the table comes from the
  example's Rust tests, not from the chain.

**Under Phoenix's real 10% spread cap.** The copies above allow a 100% spread,
so one big lie fits through. A real Phoenix pool caps the spread at 10%, so I
deployed a second pair with `max_allowed_spread_bps` 1000 and sent 20 phantom
swaps at each (50 LIAR claimed every time, `max_spread_bps` 1000, the coin
moves nothing). Run of 17 Dec 2026, 09:13 UTC, ledgers 6295010 to 6295029
(`npm run outside -- replay-capped`):

| | Phoenix as published | Phoenix with the Pawl guard |
|---|---|---|
| Swaps paid | 20 of 20 (47.6190477 XLM for the first, 18.8444742 for the last) | 0 of 20, all refused #333 |
| XLM the pool paid out | 623.1105179 | 0 |
| LIAR claimed | 1,000 | 1,000 |
| LIAR that really arrived | 0 | 0 |

The spread cap only makes each lie smaller; it does not stop it. This is the
same result as the example's Rust test. All 40 hashes are in
`data/outside-capped-replay.json`, in
[examples/phoenix-pool](examples/phoenix-pool/README.md#under-the-real-10-spread-cap)
and on the page; verify re-checks them with both pools' code: 42 of 42 matched.

The patch changes one function, `do_swap`: +41/-27 (most of
them moved) plus 4 lines for error codes 333 and 334. Phoenix is fetched at the
pinned commit and patched, not copied into this repository. Phoenix's own 99
pool tests still pass. That is the check written inline, the copy I deployed for
this proof. A second patch does the same with the `pawl_guard` crate (section 4);
it is tested in Rust, not deployed. `examples/phoenix-pool/run.sh` rebuilds and
tests all three copies, and CI runs it as its own job.

## 8. What it costs to add Pawl

- **Code.** One dependency line. In `swap`, the 7 lines that move coins become
  the 5 in section 4 (one is a comment). One `From<PawlError>` mapping of 11
  lines so `?` works. Only `swap` changes: `measured_transfer_in` for the coin
  in, `checked_transfer_out_received` for the coin out.
- **In a pool I did not write.** Phoenix's pool, with the check written
  inline as deployed for section 7: one function changes, `do_swap`, +41/-27 plus 4 lines
  for error codes 333 and 334. Its own 99 tests still pass.
- **Per swap, measured on testnet.** Minimum resource fee +585 stroops (+3.2%,
  0.0000585 XLM). CPU +1,137,797 instructions (+70.1%). One more ledger entry
  read. Memory +231,557 bytes (+9.4%, on the host cost model).

The step by step guide, with what to do for each error code:
[docs/INTEGRATE.md](docs/INTEGRATE.md).

The measurement:

The same honest swap (10 LIAR for XLM) simulated on both pools on testnet at
ledger 6286508, with `npm run cost`:

| Resource | Ordinary pool | Pawl pool | Difference |
|---|---|---|---|
| CPU instructions | 1,623,457 | 2,761,254 | +1,137,797 (+70.1%) |
| Disk read bytes | 144 | 144 | +0 |
| Write bytes | 1,108 | 1,108 | +0 |
| Ledger entries read | 10 | 11 | +1 |
| Ledger entries written | 5 | 5 | +0 |
| Minimum resource fee (stroops) | 18,460 | 19,045 | +585 (+3.2%) |

585 stroops is 0.0000585 XLM per swap. The RPC does not report memory; on the
host cost model with the real WASM builds the guard adds 231,557 bytes (+9.4%).
The receiver check alone adds 103,245 CPU instructions and 19,033 bytes, so
`pool_pawl` keeps it. Sources and method: [docs/COST.md](docs/COST.md).

## 9. Real vs simplified

| Part | Real or simplified |
|---|---|
| Network | Every transaction is on Stellar testnet, Protocol 30, no real money. The probe reads mainnet and sends nothing there |
| Balance check | Real contract code, deployed and running on chain |
| Buggy coin (LIAR) | A replica of the bug type that can lie per sender. Not the Ultra or Aquarius contracts |
| Ordinary pool | A real deployed minimal constant product pool without the check. Not Aquarius's code |
| Attacks | Real transactions with real hashes, sized for testnet (pools of 1,000 XLM) |
| Refusals | Real failed transactions with the error code on chain |
| Payout coin | Real testnet XLM through the native asset contract. Only the incoming coin is a replica |
| Attack 5 | The repeated drain is batched: 20 repeats of attack 1 as one swap that claims 2,000 and moves 0, so the run stays at 14 transactions and under 20 s |
| Demo | Live mode sends real transactions. Recorded mode plays back a real run and says so on screen |
| Checker | A real RPC probe. It cannot prove a coin honest |

## 10. What I do not claim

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
- Contracts and transactions are testnet only. Not audited. Do not use it with real money.

## 11. How it compares

| | Pawl (this repo) | Emporia | use-assay/Assay |
|---|---|---|---|
| Where it runs | Inside the pool, same transaction as the swap | Off chain quant model decides, KeeperHub executes the exit on chain | Off chain scanner writes attestations to an on-chain registry; a contract reads the registry in the same transaction |
| What it stops | The swap that is lying right now | Moves a holder's funds out of a pool when its risk score crosses a threshold | Lets a contract refuse assets whose issuer can freeze or claw back balances |
| Needs someone to act | No, it cancels itself | No. It is autonomous: the model decides and KeeperHub executes | The integrating contract must call get_safety and act on the result |
| What it cannot do | Catch a coin that also lies in balance() | Cancel a swap inside the pool; it moves a holder's position out | Judge anything except issuer powers such as freeze and clawback (inferred from its stated scope) |

## 12. What's next

- Run the guard fuzz test (`guard_fuzz.rs`) much longer, and feed it the
  Soroswap pair as well as my test pool.
- More pawl-check probes: the `transfer_from` path and repeated transfers.
- Publish `pawl_guard` as a crate once someone other than me has reviewed it.
- An independent security review. Until then this is a testnet demo, not for
  real money.

## 13. Repo map

| Path | What it is |
|---|---|
| `crates/pawl_guard` | The guard: `measured_transfer_in`, `checked_transfer_out`, `checked_transfer_out_received` |
| `crates/pool_core`, `crates/pool_math` | Shared pool logic and constant product math |
| `contracts/liar_token` | The LIAR test coin, which can lie per sender |
| `contracts/pool_plain`, `contracts/pool_pawl` | The same pool without and with the guard |
| `contracts/pawl_probe` | Measures a transfer for pawl-check |
| `crates/attack_tests` | Rust tests: attacks, edge cases, the guard alone, the guard fuzz test, forwarding receivers, cost, the README snippet |
| `scripts/` | setup, replay, verify, reset, extend, cost, the outside proof (`outside.ts`), the mainnet scan, the CI listing gate, prebuilt WASM check |
| `wasm/` | The prebuilt contract WASM setup deploys, with its sha256 manifest |
| `cli/` | pawl-check. The web page uses the same `cli/src/probe.ts` |
| `web/` | The demo page, `/judges`, and the local run server |
| `data/` | Real outputs of testnet runs and the mainnet scan |
| `docs/` | COST, DEVELOPMENT, INTEGRATE, PAWL-CHECK, self-score, screenshots, and a patch for soroban-examples that has not been submitted (`upstream-pr/`) |
| `examples/` | `pawl_guard` patched into the Soroswap core pair (Rust 1.76.0) and the Phoenix pool (Rust 1.81.0), each with tests, `run.sh` and its own CI job |
| `JUDGES.md` | The two minute walk through and the evidence by criterion |

Every command is in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

| Environment variable | Default | Used by |
|---|---|---|
| `PAWL_RPC_URL` | `https://soroban-testnet.stellar.org` | scripts and the demo server |
| `PAWL_DEMO_PORT` | `8787` | demo server (binds 127.0.0.1 only) |
| `PAWL_ENV_FILE` | `.env.testnet` | path of the throwaway key file |

## 14. Pinned versions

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

The page uses Geist and JetBrains Mono, self hosted (SIL Open Font License).

## 15. Pre-existing work, and what was built during Full Orbit

**Before the event:** none of the code in this repository. These things existed
and are not mine:

| Pre-existing | Whose | How Pawl uses it |
|---|---|---|
| Comparing a balance before and after a transfer | A known pattern on other chains; Soroswap's pair already prices from its own balance | The starting idea for the guard |
| Phoenix pool contracts, commit `aa9bfc0` | Phoenix, GPL-3.0 | Cloned by `run.sh` and patched in `examples/phoenix-pool` |
| Soroswap core, commit `2adfed2` | Soroswap, Apache-2.0 | Cloned by `run.sh` and patched in `examples/soroswap-pair` |
| Stellar Router v0 on mainnet | Creit Tech | `pawl-check` simulates its mainnet probes through it |
| soroban-sdk, @stellar/stellar-sdk, Vite, Playwright, axe-core, Geist, JetBrains Mono | Their authors | Dependencies, test tools and fonts (section 14) |

**During Stellar Hacks: Full Orbit:** everything else. That is the `pawl_guard`
crate, the test coin and the two replica pools, the 7 attacks and their testnet
runs, `pawl-check` with the mainnet scan and the CI gate, both DEX patches with
their tests, the web page and these docs. The first commit is
`c881dc00fef096895e1caf9f9194b28dbe1433b5`, 16 Dec 2026 15:18:25 UTC
("Scaffold Cargo workspace and add checked constant product math crate").

## 16. License

Pawl is MIT licensed: see [LICENSE](LICENSE) (copyright 2026 levithefirst),
the same as `Cargo.toml` and `package.json`.

`examples/phoenix-pool` holds patches to Phoenix's contracts and tests that
run against them. Those patches change GPL-3.0 code and keep Phoenix's
license, GPL-3.0 (a copy is in `examples/phoenix-pool/LICENSE-phoenix-contracts`).
`examples/soroswap-pair` holds a patch to Soroswap core, which keeps its
Apache-2.0 license (`examples/soroswap-pair/LICENSE-soroswap-core`).
