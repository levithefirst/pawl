# pawl-check

```sh
npm run pawl-check -- <coin contract id> [--network testnet|mainnet] [--holder <address>] [--rpc <url>] [--json]
```

pawl-check simulates transfers of a coin on Stellar testnet or mainnet. It signs
and sends nothing. The [web page](https://getpawl.vercel.app/#checker) runs the
same code (`cli/src/probe.ts`) in the browser.

For a custom (WASM) coin it finds an account that holds the coin (or uses
`--holder`), then simulates that account moving 1 unit, the smallest unit, and
100 units, as far as its balance allows. For each it compares four numbers: the
amount claimed, how much the sender's balance fell, how much the receiver's
balance rose, and the amount in the coin's transfer event. Last it simulates a
transfer of minus the smallest unit, which a correct coin must refuse. A Stellar
Asset Contract (XLM or a classic asset) is built into the protocol, so it passes
by kind without a probe.

How the balances are read before and after inside one simulation:

- **Testnet:** through my own small contract, `contracts/pawl_probe`.
- **Mainnet:** I deployed nothing there. The simulation goes through a public
  router contract,
  `CBZV3HBP672BV7FF3ZILVT4CNPW3N5V2WTJ2LAGOAYW5R7L2D5SLUDFZ`, that runs a list
  of calls in one go: balances, transfer, balances. If a coin refuses a fresh
  receiver, the probe uses an address that has received it before.

| Verdict | Exit code | Meaning |
|---|---|---|
| PASS | 0 | Every probe matched (or it is a Stellar Asset Contract) |
| SUSPECT | 2 | At least one probe did not match, or a negative transfer reported success |
| UNKNOWN | 3 | It could not probe: no funded holder found, the coin is unreachable, or a call failed |

**A coin can behave on a probe and still lie later. This is a screen, not proof.**
For example a coin can lie only for some senders, only above some amount, or
only after some date, and a FullLiar coin lies in `balance()` too.

## 50 mainnet tokens (`npm run scan:mainnet`, 24 Dec 2026)

Full output: `data/pawl-check-mainnet.json`. Candidates came from 60,000 transfer
events (60 samples over ledgers 66043956 to 66164493), Soroswap's mainnet token
list and Aquarius's pool list. All custom contracts that export `transfer` and
`balance` were taken, with one per different WASM for pool share tokens, then the
busiest Stellar Asset Contracts up to 50.

| Kind | Tokens | PASS | UNKNOWN | SUSPECT |
|---|---|---|---|---|
| Custom WASM | 25 | 21 | 4 | 0 |
| Stellar Asset Contract | 25 | 25 | 0 | 0 |

The 4 UNKNOWN (JQQQ, HITZ, HYB, TFW_001) had no holder I could find. A symbol is
only what the contract returns, and two different contracts can use the same one.
0 SUSPECT is not a clean bill for mainnet: a coin listed in a pool today is
usually one that behaves today.

## The test coins (`npm run check:fixtures`, 16 Dec 2026)

Full output: `data/pawl-check-results.txt`.

| Coin | Verdict | Exit | What the probes saw |
|---|---|---|---|
| Honest fixture | PASS | 0 | matched on all 4 probes |
| PhantomTransfer fixture | SUSPECT | 2 | mismatch on 3 of 4: nothing left the sender, nothing arrived |
| ShortTransfer fixture | SUSPECT | 2 | mismatch on 2 of 4: only the smallest unit moved |
| FullLiar fixture | SUSPECT | 2 | mismatch on 3 of 4: the receiver's balance rose but the sender's did not fall |
| LIAR (honest account) | PASS | 0 | matched on all 4 probes |
| LIAR from the NegativeTransfer account | SUSPECT | 2 | accepted a transfer of -0.0000001 LIAR and reported success (1 of 1 probes; the account holds no LIAR, so only the negative probe ran) |
| XLM | PASS | 0 | Stellar Asset Contract |

The FullLiar fixture is the coin the guard cannot catch (it lies in `balance()`
too). pawl-check flags it from the sender's side: the receiver's balance rises
but the sender's does not fall. Its negative probe was refused correctly.

LIAR is PASS from the honest account and SUSPECT from the NegativeTransfer
account. That is the point of the per sender lie: a probe only sees what the
coin does for the holder it probes from.

## Third party testnet tokens (16 Dec 2026)

Full output: `data/pawl-check-real-tokens.txt`.

| Coin | Contract | Verdict | Exit |
|---|---|---|---|
| USDC, issuer GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 | CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA | PASS (Stellar Asset Contract) | 0 |
| EURC, issuer GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO | CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ | PASS (Stellar Asset Contract) | 0 |
| XLM | CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC | PASS (Stellar Asset Contract) | 0 |
| ULKW, a Soroswap testnet custom token | CAT5LVARRSDJGFHYA6NKZ4JLXTBJTVRZQRCOEK72ENW6COGPZJFJUZMQ | UNKNOWN: found no funded account holding this coin | 3 |
| VOLV, a Soroswap testnet custom token | CCN65IVRTYROTAJLNLWS2KPZTKH3MUZGPNLGZRCOHKAAZAW6OXXTOYDF | UNKNOWN: found no funded account holding this coin | 3 |
| Custom WASM token with symbol kvUSDC | CDPA6UK4WBQREP3JQIPZPNTG7W7M7ICX3B3JMMUKSVSUAQJ3EZ6IWWHA | PASS: matched on all 4 probes, holder GDPXV5G6AVDLCJ72AXQWOX56EPCY7XNEU64UM72N22PIR66TYOVIIDZE | 0 |
| Custom WASM token with symbol EURAUdev | CDDD5WEJY43NC6VOTTM23QRLHIB5O3CRNFHXA6ALTYM6V7ENKPYIE3EW | PASS: matched on all 4 probes, holder GBEL32SQBCLL5HFILS5MVXQUILVBEJRVFH5E2WNJZYHHKBWEGOIXGAS7 | 0 |
| Custom WASM token with symbol USDC (a different contract from the USDC Stellar Asset Contract above) | CB3TLW74NBIOT3BUWOZ3TUM6RFDF6A4GVIRUQRQZABG5KPOUL4JJOV2F | PASS: matched on all 4 probes, holder GAY2UVW3IZZ2H53ENP5XMTHBYXF4IHXTLBWI4OSERK3UK7X66DKSN7GT | 0 |
| Custom WASM token with symbol agUSD | CDYGJNT4QVRACCSYHVYPSPXE4UWGJM455WGAFXIJRBPI5IFB2TAAZSTG | PASS: matched on all 4 probes, holder GBPAHWVECC6ULUBJEPBZ5E2XF7ZLLCU4EGR62NZBHM2XJ4V45XLWAF4H | 0 |

The two custom tokens come from `public/random_tokens.json` in Soroswap core at
commit 2adfed2e30cdc37a9d783509be3f89c84b7a1186. Both are live WASM contracts,
but pawl-check looks for holders among recent transfer recipients the RPC still
has, and found none. With `--holder <G address of a holder>` it would probe them.
UNKNOWN means "not checked", not "bad".

The four custom WASM tokens with `--holder` were found by reading every
`transfer` and `mint` event the testnet RPC still had (ledgers 6175100 to
6285100), keeping contracts whose executable is WASM and that this repo did not
deploy, and taking a G address recipient whose `balance()` was above 0. Their
symbols are what each contract's `symbol()` returned; I do not know who deployed
them, and a symbol says nothing about the issuer. Each was probed from one holder
only, so a coin that lies for some senders only would not show here. PASS on a
probe is a screen, not proof.

## Scan of every third party token with a holder (17 Dec 2026)

Full data: `data/pawl-check-testnet-scan.json` (every probe line, holder and
WASM hash).

Method: read every `transfer` and `mint` event the testnet RPC served from
ledger 6283354 (61 pages of up to 1,000 events, the scan cap), keep contracts
whose executable is WASM and that this repo's setup did not deploy, take the
first G address recipient whose `balance()` was above 0, then run
`pawl-check --holder`. 78 tokens had such a holder.

53 of the 78 run Pawl's own `liar_token` WASM (current build
`96f98c5e...` and two earlier builds whose code carries Pawl's mode names
FullLiar, Misdirected and Phantom): copies of LIAR and the test fixtures that
other runs of `npm run setup` and `npm run check:fixtures` deployed. They
are not third party and are not counted below. Their verdicts match what each
fixture is built to do (23 PASS, 30 SUSPECT, all FX2, FX3 and FX4).

That leaves **25 third party tokens: 22 PASS, 3 UNKNOWN, 0 SUSPECT.**

| Symbol | Contract | Verdict | Exit | What the probes saw |
|---|---|---|---|---|
| EURAUdev | `CDDD5WEJY43NC6VOTTM23QRLHIB5O3CRNFHXA6ALTYM6V7ENKPYIE3EW` | PASS | 0 | matched on all 4 probes |
| GOLD | `CBMSF5QHOORSTRJPBNLCGMD3KWLAYFZR3GFRDBPSLYZUGZYYEMFAN6LW` | PASS | 0 | matched on all 4 probes |
| DEMO | `CCUX7JEJBAUCTFWXY5LQ4FOVIXF2ZWBTPXXZQN5CTGMJ7A2LUHYU22MY` | PASS | 0 | matched on all 4 probes |
| uUNQRWA-1 | `CB5FHC5LO3PVL6O5YRG7JNH3R7SLEXWTSTC7FDYQIBXDXA5ZUQOHBZXW` | PASS | 0 | matched on all 3 probes |
| kvUSDC | `CDPA6UK4WBQREP3JQIPZPNTG7W7M7ICX3B3JMMUKSVSUAQJ3EZ6IWWHA` | PASS | 0 | matched on all 4 probes |
| USDC | `CB3TLW74NBIOT3BUWOZ3TUM6RFDF6A4GVIRUQRQZABG5KPOUL4JJOV2F` | PASS | 0 | matched on all 4 probes |
| STT | `CBCB2XI7VP2BMPT5AFPVZTWXGAAJN5AAAVZPAROPPCECBQNW4FUSTKB4` | PASS | 0 | matched on all 4 probes |
| SXF | `CAP552KCTA6PBHLESSV6IQQASKTQW552KJ4IP74DB7RI2HIM5VU4NKQF` | PASS | 0 | matched on all 4 probes |
| GOLD | `CAWAFVV3URQ5NMV4VLOT3EOZE7OPLLKAC4OS5COINL6GWTYDNPGGMQMK` | PASS | 0 | matched on all 4 probes |
| tUSD | `CCMD63MVNIEZ6ORQ7OLGLJHGKZ73PREKUSWK7MI5UZ2QPPK75DQ7I34R` | PASS | 0 | matched on all 4 probes |
| XTAR | `CCZGLAUBDKJSQK72QOZHVU7CUWKW45OZWYWCLL27AEK74U2OIBK6LXF2` | PASS | 0 | matched on all 2 probes |
| uUNQRWA-1 | `CCF43O6HROSPZB7IMYFTF65O3LPTRJLN2W43PB7X7OO5N7SX5ZQ7MKKI` | PASS | 0 | matched on all 3 probes |
| LWPHX | `CBQP4F36A7N4QAOEM6MAWBWU52WN6RBN2CIS5EO7H542CX2AFXP5VL4Y` | PASS | 0 | matched on all 2 probes |
| LWTKN | `CDRNNF3OGJ3O3JH3BDGFZGXBZWMNQJYFWKVRLQVKSZ7ORHDZHVCUDO5C` | PASS | 0 | matched on all 4 probes |
| STABLE | `CDS3FBMY3W4PWIMXG2SIF4BLZ7ZUZSTQCX4CTSVBSBKDBIJAME3NPMJM` | PASS | 0 | matched on all 4 probes |
| XLM | `CCW4TSDZGDFIIXPYEQOIOFNF7JTRDF3NBSIE47TG2LVAK4NS64K3QBAB` | PASS | 0 | matched on all 4 probes |
| WETH | `CAQIYP3KI73CPEGHXSU5TH6Q2BDHAORHUU5WDVST4TATCW47R7OZSS5L` | PASS | 0 | matched on all 4 probes |
| mUSDC | `CCRP7ZYRIK3JFRMDECIDDWVVAU2G2MH6RIVHE2N3ILJMASLL7NDA2HKY` | PASS | 0 | matched on all 4 probes |
| TT | `CCPXNENTJOZ7IQIKCNMTTORQEYBDMGM35ZOPQ3DZXZZSU5CNGFESQQS4` | PASS | 0 | matched on all 2 probes |
| PILOT | `CDG2OT5S2RLDKXXW54TK4F4YQRXSQB2NZH77A74XUMCC2BPDKZG6KIT4` | PASS | 0 | matched on all 3 probes |
| HPTF | `CDUEG7IFMPP25VUTUY4L7MAZ6Y2PE6K5HU6ZHB3T3BGXUBNMRTIRKDID` | UNKNOWN | 3 | could not probe: probe of 10000000: HostError: Error(Contract, #321); probe of 1: HostError: Error(Contract, #321) |
| mUSDC | `CC4WET5LRCOGPCRXA6TQFKTMTZB67BYA73ARMZFTBPZ63RORWQJY2G4P` | PASS | 0 | matched on all 4 probes |
| HPTF | `CDKPUFFD7VT6IGGR7RW6XU4ELNB76SEQO2ASLEIKTMTKEAWD4YC3AIS4` | UNKNOWN | 3 | could not probe: probe of 10000000: HostError: Error(Contract, #304); probe of 1: HostError: Error(Contract, #304) |
| HPTF | `CDJNZNVE5URVFVHEXAEUCKPDWF72Z5MNU6YEWSR2BAILTYUF3RX4MRZ5` | UNKNOWN | 3 | could not probe: probe of 10000000: HostError: Error(Contract, #321); probe of 1: HostError: Error(Contract, #321) |
| uUNQRWA-1 | `CBDYSEMEGYSALKV7NU5QZKFBOQ2YYT7JK46JPGS5LNIO7DHFOIXWEQP5` | PASS | 0 | matched on all 3 probes |

Notes:

- A symbol is whatever the contract's `symbol()` returns. The one called XLM
  here is a custom WASM contract, not the native XLM asset contract. I do not
  know who deployed these tokens.
- "matched on all 2 (or 3) probes": the holder held too little for the 100
  unit probe, so fewer probes ran; every probe that ran matched.
- The three HPTF tokens refused the probe's transfer with their own contract
  errors (#321, #304), so nothing could be measured. UNKNOWN means "not
  checked", not "bad".
- No third party token failed a probe, so there is no finding to report.
- Each token was probed from one holder only. PASS is a screen, not proof.

## ULKW and VOLV (17 Dec 2026)

No transfer or mint event for either is in the RPC window. Both contracts store
the same admin, `GCPJFNZAARY3Z2AM7RVXDZDLPOEBT4QHTQXFOFKMZHLV7PPDKE2M67Q6`.
Probed with `--holder` set to that admin, both answered UNKNOWN ("holder
balance is zero") after refusing the negative probe correctly. I found no
funded holder, so they stay unprobed. Output in
`data/pawl-check-real-tokens.txt`.
