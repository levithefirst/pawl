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

## Commands

| Command | What it does |
|---|---|
| `npm ci` | Install JS deps |
| `npm run build:contracts` | `stellar contract build` (WASM to `target/wasm32v1-none/release`) |
| `npm test` | Rust tests (`cargo test --workspace`) then JS tests |
| `npm run typecheck` | `tsc` for scripts, CLI and page |
| `npm run setup` | Fund keys with friendbot, deploy all contracts, seed pools. Writes `data/deployments.json` |
| `npm run replay` | Send the 6 attacks at both pools (12 transactions), print hashes and the Proof Line. Writes `data/replay-results.json` |
| `npm run replay -- --verify` | Re-read the 12 transactions from the chain and check them. Writes `data/replay-verify.json` |
| `npm run reset` | Re-seed both pools to 1,000 XLM |
| `npm run pawl-check -- <contract id>` | Probe a token. Exit 0 PASS, 2 SUSPECT, 3 UNKNOWN |
| `npm run demo` | One command live demo: builds the page and serves it with the run server on http://127.0.0.1:8787 |
| `npm run demo:recorded` | Static page only, plays back the recorded run (no keys, no server) on port 4173 |
| `npm run check:dashes` | Fail on any em or en dash in tracked files |

The live demo needs `npm run setup` to have been run once (it reads `.env.testnet` and `data/deployments.json`).

## Environment variables

| Name | Default | Used by |
|---|---|---|
| `PAWL_RPC_URL` | `https://soroban-testnet.stellar.org` | scripts and the demo server |
| `PAWL_DEMO_PORT` | `8787` | demo server (binds 127.0.0.1 only) |

`pawl-check` also takes `--rpc <url>`.

## Layout

- `crates/pawl_guard`: the guard (`measured_transfer_in`, `checked_transfer_out`).
- `crates/pool_core`, `crates/pool_math`: shared pool logic and constant product math.
- `contracts/liar_token`: test coin that can lie per sender (Phantom, Short, Skim, Misdirected, FullLiar).
- `contracts/pool_plain`, `contracts/pool_pawl`: the same pool without and with the guard.
- `contracts/pawl_probe`: measures a transfer for `pawl-check`.
- `crates/attack_tests`: Rust tests for attacks, edge cases and the README snippet.
- `scripts/`: setup, replay, reset, verify. `cli/`: `pawl-check`. `web/`: the demo page and its local server.
- `data/`: real outputs from testnet runs. `docs/THEME.md`: the page design spec. `docs/NOTES.md`: log of decisions and gate outputs.

## Known limit

A coin in FullLiar mode also lies in `balance()`, so the guard's balance check cannot catch it. This is tested (`full_liar_fools_balance_check`) and must stay stated on the page and in docs.
