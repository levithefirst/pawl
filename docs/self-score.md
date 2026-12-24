# Self score

My own marks against the four judging criteria, on 24 Dec 2026. They are an
opinion. Under each one is what I would mark down, and commands that check the
rest.

| Criterion | Weight | My mark | Weighted |
|---|---|---|---|
| Working Product | 30% | 9.5 | 2.85 |
| Innovation | 25% | 8.5 | 2.13 |
| Market Fit | 25% | 8.0 | 2.00 |
| Code Quality | 20% | 9.0 | 1.80 |
| **Total** | | | **8.8** |

## Working Product, 9.5

**For:** the attack, the refusal and the limit are real testnet transactions, 180
in all, and anyone can re-read them from the page with one press. The token probe
runs on mainnet from the browser.

**Against:** the hosted page plays back a recorded run. A live run needs the
repository and a setup of under a minute. The probe depends on public RPC
servers, which are sometimes slow.

```sh
npm ci
npm run replay -- --verify          # ends with VERIFY OK (180/180)
npm run demo:recorded               # the page, on port 4173
npm run setup && npm run demo       # a live run on testnet
```

## Innovation, 8.5

**For:** the check sits inside the swap, so there is nothing to watch or react
to. It also checks the payout and the receiver, and refuses the negative transfer
that the 6 Dec method used. The mainnet probe needs no contract of mine deployed.

**Against:** comparing a balance before and after a transfer is an old idea on
other chains, and Soroswap's pair already prices from its own balance. My part is
the packaged Soroban crate, the extra checks and the probe.

```sh
cargo test -p attack_tests
npm run pawl-check -- CBYW54ASIOHA3ST22JACXGBFYXTI2DTXGHAYLA7MRFGZZWZ37HJ54JFG   # SUSPECT, exit 2
```

## Market Fit, 8.0

**For:** the loss was real, about $119,600 on 6 Dec 2026. The same crate file
works in two DEXs I did not write, on three SDK versions counting my own pool.
Listing teams get a CI gate in one file.

**Against:** nobody has adopted it. No pool team has reviewed the patches. It is
not audited, so nobody should use it with real money yet, and the crate is not on
crates.io. My mainnet scan found no lying token.

```sh
examples/soroswap-pair/run.sh       # 56 passed: 47 of theirs, 9 of mine
examples/phoenix-pool/run.sh        # 103 passed in each of 3 copies
npm run scan:mainnet                # 50 mainnet tokens, about 80 s
```

## Code Quality, 9.0

**For:** the guard is one file of 138 lines. Tests cover each attack, edge
amounts, 400 seeded lying tokens, and both pages in a real browser with
accessibility checks. CI rebuilds the contracts and compares the bytes.

**Against:** one author and no outside review. A token that also lies in
`balance()` still wins, and no code here can fix that. CPU per swap goes up 70.1%,
though the fee goes up only 3.2%.

```sh
npm test                            # Rust and JS
npm run lint:rust && npm run typecheck
npm run test:e2e                    # browser and server
npm run check:dashes
```
