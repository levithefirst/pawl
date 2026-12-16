# AGENTS.md

Notes for anyone (person or coding agent) working in this repo.

## Hard rules

- Stellar TESTNET only. Network passphrase `Test SDF Network ; September 2015`. Never mainnet, never a mainnet key.
- The only secrets are throwaway testnet keys in `.env.testnet` (gitignored, mode 0600). `npm run setup` creates them.
- No em dashes or en dashes in any file. `npm run check:dashes` (also in CI) fails on any.
- Never invent a hash, contract id, number or test result. Every number shown must come from a real run (`data/*.json`).
- The pools and coin are replicas of a bug TYPE. Do not call them the real contracts, and do not call the checker a guarantee.
- Contract code does not use the real names of the affected projects.
- Do not add wallet connect, login, payments, a token, a database or a hosted deployment.

## Pinned versions

| Tool | Version |
|---|---|
| Stellar CLI | 30.0.1 |
| soroban-sdk | =30.0.0 |
| Rust | 1.97.0, target `wasm32v1-none` |
| Node | 22.12 or newer (ESM, TypeScript strict) |
| @stellar/stellar-sdk | 17.4.0 exact |
| Vite | 8.4.4 (vanilla TS, no framework) |

## Install the toolchain (Linux x86_64, the same commands CI uses)

```sh
# Rust 1.97.0 with the wasm32v1-none target (needs rustup: https://rustup.rs)
rustup toolchain install 1.97.0 --profile minimal --target wasm32v1-none
rustup default 1.97.0

# Stellar CLI 30.0.1, pinned by sha256
curl -sSfL -o stellar.tgz https://github.com/stellar/stellar-cli/releases/download/v30.0.1/stellar-cli-30.0.1-x86_64-unknown-linux-gnu.tar.gz
echo "48c70074020e09af0a3ebbd2bf62d53c9aec47935e49a112d3cd90fb4e37658f  stellar.tgz" | sha256sum -c -
tar xzf stellar.tgz stellar
sudo install stellar /usr/local/bin/stellar
stellar --version   # stellar 30.0.1

# Node 22.12 or newer, then
npm ci
```

On macOS or Windows, install Stellar CLI 30.0.1 from the same release page
for your platform.

## Commands

| Command | What it does |
|---|---|
| `npm ci` | Install JS deps |
| `npm run build:contracts` | `stellar contract build` (WASM to `target/wasm32v1-none/release`) |
| `npm test` | Rust tests (`cargo test --workspace`) then JS tests |
| `npm run typecheck` | `tsc` for scripts, CLI and page |
| `npm run setup` | Fund keys with friendbot, deploy all contracts, seed the three pools (ordinary, Pawl, Pawl copy for the known limit). Writes `data/deployments.json`. Took 30 s to 62 s in my 8 runs (judges measured 27 s to 82 s); fresh keys and the first build on a fresh clone are the slow end |
| `npm run replay` | Send the 7 attacks at both pools (14 transactions), print hashes and the Proof Line, plus one separate FullLiar transaction against the Pawl copy (the known limit, not in the Proof Line). Writes `data/replay-results.json`. A ledger closes about every 5 s, so a run takes 13 s to 18 s |
| `npm run replay -- --verify` | Re-read the 14 transactions and the known limit transaction from the chain and check them. Writes `out/replay-verify.json` (gitignored), so the tree stays clean; add `--save` to update the committed `data/replay-verify.json` |
| `npm run extend` | Extend every contract instance, WASM and LIAR storage entry to the network's maximum TTL, print the new expiry |
| `npm run reset` | Re-seed all three pools to 1,000 LIAR and 1,000 XLM (clears the FullLiar phantom balance first) |
| `npm run pawl-check -- <contract id>` | Probe a token. Exit 0 PASS, 2 SUSPECT, 3 UNKNOWN |
| `npm run check:fixtures` | Run pawl-check on the test tokens, LIAR and XLM. Writes `data/pawl-check-results.txt` |
| `npm run test:e2e` | Build the page, then browser tests (Playwright, axe) and server guard rail tests |
| `npm run demo` | One command live demo: builds the page and serves it with the run server on http://127.0.0.1:8787 |
| `npm run demo:recorded` | Static page only, plays back the recorded run (no keys, no server) on port 4173 |
| `npm run check:dashes` | Fail on any em or en dash in tracked files |
| `npm run build:web` | Static page in `web/dist`, works alone (recorded run, no `/api` calls) |
| `examples/soroswap-pair/run.sh` | Clone Soroswap core at the pinned commit, apply the patch, build and run the pair tests (Rust 1.76.0, pinned in that folder) |

The live demo needs `npm run setup` to have been run once (it reads `.env.testnet` and `data/deployments.json`). If the keys in `.env.testnet` do not match `data/deployments.json` (for example a fresh clone with the committed deployment), the server says so and the page offers the recorded run; `npm run setup` fixes it.

If anything has expired (testnet entries archive after their TTL, and SDF resets testnet from time to time), `npm run setup` redeploys fresh replicas.

## Environment variables

| Name | Default | Used by |
|---|---|---|
| `PAWL_RPC_URL` | `https://soroban-testnet.stellar.org` | scripts and the demo server |
| `PAWL_DEMO_PORT` | `8787` | demo server (binds 127.0.0.1 only) |
| `PAWL_ENV_FILE` | `.env.testnet` | path of the throwaway key file (the server tests use a temporary one) |

`pawl-check` also takes `--rpc <url>`.

## Layout

- `crates/pawl_guard`: the guard (`measured_transfer_in`, `checked_transfer_out`, `checked_transfer_out_received`).
- `crates/pool_core`, `crates/pool_math`: shared pool logic and constant product math.
- `contracts/liar_token`: test coin that can lie per sender (Phantom, Short, Skim, Misdirected, FullLiar, NegativeTransfer, BurnOnReceive).
- `contracts/pool_plain`, `contracts/pool_pawl`: the same pool without and with the guard.
- `contracts/pawl_probe`: measures a transfer for `pawl-check`.
- `crates/attack_tests`: Rust tests for attacks, edge cases and the README snippet.
- `scripts/`: setup, replay, reset, verify. `cli/`: `pawl-check`. `web/`: the demo page and its local server.
- `examples/soroswap-pair`: the payout check patch for the Soroswap core pair, with `run.sh` and its own CI job.
- `data/`: real outputs from testnet runs. `docs/THEME.md`: the page design spec. `docs/NOTES.md`: log of decisions and gate outputs.

## Known limit

A coin in FullLiar mode also lies in `balance()`, so the guard's balance check cannot catch it. This is tested (`full_liar_fools_balance_check`) and must stay stated on the page and in docs. The replay shows it on testnet against the Pawl copy pool. An outgoing coin that lies in `balance()` fools the receiver check the same way.
