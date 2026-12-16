# pawl-check

```sh
npm run pawl-check -- <coin contract id> [--holder <G address>] [--rpc <url>] [--json]
```

pawl-check simulates transfers of a coin on Stellar testnet. It signs and sends
nothing. For a custom (WASM) coin it finds an account that holds the coin (or
uses `--holder`), then simulates the probe contract `pawl_probe` moving 1 unit,
the smallest unit, and 100 units from that account. For each it compares four
numbers: the amount claimed, how much the sender's balance fell, how much the
probe's balance rose, and the amount in the coin's transfer event. Last it
simulates a transfer of minus the smallest unit, which a correct coin must
refuse. A Stellar Asset Contract (XLM or a classic asset) is built into the
protocol, so it passes by kind without a probe.

| Verdict | Exit code | Meaning |
|---|---|---|
| PASS | 0 | Every probe matched (or it is a Stellar Asset Contract) |
| SUSPECT | 2 | At least one probe did not match, or a negative transfer reported success |
| UNKNOWN | 3 | It could not probe: no funded holder found, the coin is unreachable, or a call failed |

**A coin can behave on a probe and still lie later. This is a screen, not proof.**
For example a coin can lie only for some senders, only above some amount, or
only after some date, and a FullLiar coin lies in `balance()` too.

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
