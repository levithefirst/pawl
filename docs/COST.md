# What the Pawl guard costs

The same honest swap (10 LIAR in honest mode, for XLM) on the pool without the
guard (`pool_plain`) and with it (`pool_pawl`). Both pools held their starting
reserves of 1,000 LIAR and 1,000 XLM. Nothing was sent: the swap was simulated.

## On testnet (`npm run cost`)

Simulated on Stellar testnet at ledger 6283799, 16 Dec 2026, after `npm run reset`.
These are the numbers the network reports for the transaction.

| Resource | pool_plain | pool_pawl | Difference |
|---|---|---|---|
| CPU instructions | 1,619,876 | 2,733,408 | +1,113,532 (+68.7%) |
| Disk read bytes | 144 | 144 | +0 |
| Write bytes | 1,108 | 1,108 | +0 |
| Ledger entries read | 10 | 11 | +1 |
| Ledger entries written | 5 | 5 | +0 |
| Minimum resource fee (stroops) | 18,458 | 19,037 | +579 (+3.1%) |

579 stroops is 0.0000579 XLM per swap. The extra entry read is most likely the
LIAR coin's own per-sender mode key, which its `balance()` reads when the guard
asks for the pool's balance; I did not confirm which key it is.

The RPC does not report memory, so memory comes from the host model below.

## On the host cost model (`cargo test -p attack_tests --test cost -- --nocapture`)

The same swap in the Soroban test host, with the real WASM builds of both pools
and the LIAR coin registered (run `npm run build:contracts` first; the test skips
itself if the WASM files are missing). The test host counts a little differently
from the network (no transaction envelope, a fresh ledger), so read the
difference, not the absolute numbers.

| Resource | pool_plain | pool_pawl | Difference |
|---|---|---|---|
| CPU instructions | 1,305,830 | 2,399,268 | +1,093,438 |
| Memory bytes | 2,467,918 | 2,696,979 | +229,061 (+9.3%) |

The CPU difference agrees with testnet to within 2%.

## The receiver check alone

`checked_transfer_out_received` reads the receiver's balance before and after
the payout. On the host cost model, measured by the test
`receiver_check_cost` in `crates/attack_tests/tests/negative_transfer.rs`
(native test contracts, so VM costs are not included):

| | CPU instructions | Memory bytes |
|---|---|---|
| `checked_transfer_out` | 344,609 | 118,495 |
| `checked_transfer_out_received` | 447,854 | 137,528 |
| Receiver check adds | +103,245 | +19,033 |

That is under a tenth of the guard's total CPU cost, so `pool_pawl` uses it
(`USES_RECEIVER_CHECK = true`), and the testnet table above includes it.
