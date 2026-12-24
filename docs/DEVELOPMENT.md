# Development

How to build, test and run everything in this repository. Stellar testnet only
for anything that sends a transaction; the checker also reads mainnet, and only
reads it.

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
| `npm run setup` | Fund keys with friendbot, deploy all contracts, seed the three pools (ordinary, Pawl, Pawl copy for the known limit). Writes `data/deployments.json`. Deploys the prebuilt WASM in `wasm/` when the sources match its manifest (no Rust needed); `-- --build` builds from source. Measured 17 Dec 2026 (4 core container): fresh clone with new keys 44 s to 49 s (prebuilt; includes an outside QA run of 48.5 s), 75 s to 85 s with `--build` and an empty cargo cache; with existing keys 24 s to 30 s |
| `npm run wasm:check` | Build the contracts and check the bytes equal `wasm/` (CI runs it) |
| `npm run wasm:pin` | Build the contracts and rewrite `wasm/` and its manifest. Run after changing any contract or crate source |
| `npm run replay` | Send the 7 attacks at both pools (14 transactions), print hashes and the Proof Line, plus one separate FullLiar transaction against the Pawl copy (the known limit, not in the Proof Line). Writes `data/replay-results.json`. A ledger closes about every 5 s, so a run takes 13 s to 18 s |
| `npm run replay -- --verify` | Re-read the 14 transactions, the known limit transaction and the outside proof (14 more, plus both Phoenix pools' code) and the 10% spread cap run (40 more, plus both pools' code) from the chain and check them. Writes `out/replay-verify.json` (gitignored), so the tree stays clean; add `--save` to update the committed `data/replay-verify.json`. Ends with `VERIFY OK (180/180)`, or `VERIFY FAILED` and exit code 1 on any missing transaction or mismatch |
| `npm run scan:mainnet` | Run pawl-check on 50 real mainnet tokens, read only (public RPC reads and simulations, no key). Writes `data/pawl-check-mainnet.json`. About 80 s |
| `scripts/listing-gate.sh` | Run pawl-check on a list of tokens (`TOKENS` or `TOKEN_FILE`) and fail unless all pass. `.github/workflows/pawl-check-template.yml` runs it for other repositories |
| `npm run extend` | Extend every contract instance, WASM and LIAR storage entry to the network's maximum TTL, print the new expiry |
| `npm run reset` | Re-seed all three pools to 1,000 LIAR and 1,000 XLM (clears the FullLiar phantom balance first) |
| `npm run pawl-check -- <contract id>` | Probe a token on testnet, or on mainnet with `--network mainnet` (read only). Exit 0 PASS, 2 SUSPECT, 3 UNKNOWN |
| `npm run check:fixtures` | Run pawl-check on the test tokens, LIAR and XLM. Writes `data/pawl-check-results.txt` |
| `npm run test:e2e` | Build the page, then browser tests (Playwright, axe) and server guard rail tests |
| `npm run demo` | One command live demo: builds the page and serves it with the run server on http://127.0.0.1:8787 |
| `npm run demo:recorded` | Static page only, plays back the recorded run (no keys, no server) on port 4173 |
| `npm run check:dashes` | Fail on any em or en dash in tracked files |
| `npm run build:web` | Static page in `web/dist`, works alone (recorded run, no `/api` calls) |
| `examples/phoenix-pool/run.sh` | Clone Phoenix's contracts at the pinned commit, run the 7 attacks against its pool as published, with the check inline and with the `pawl_guard` crate, plus its own tests (Rust 1.81.0, upstream's pin). Leaves each copy's WASM in `.work/wasm/` |
| `npm run outside -- setup` / `replay` / `verify` | The outside proof on testnet: deploy both Phoenix pool copies (needs `run.sh` first), send the 7 attacks at each, re-check the hashes. Writes `data/outside-deployments.json`, `data/outside-replay.json`. Separate from the Proof Line |
| `npm run outside -- setup-capped` / `replay-capped` | A second Phoenix pair with the real 10% spread cap (`max_allowed_spread_bps` 1000) and 20 phantom swaps of 50 LIAR at each. Writes `data/outside-capped-deployments.json`, `data/outside-capped-replay.json`; `verify` checks it too. A run takes about 100 s (one swap per ledger) |
| `node scripts/screenshots.cjs` | Retake the 12 plain pictures in `docs/screenshots` (390 and 1280, before and after, live and recorded, the full page and `/judges`). Serve `npm run demo` (live, real testnet transactions) and `npm run demo:recorded` first |
| `node scripts/annotated-screenshots.cjs` | Remake `docs/screenshots/annotated-*.png` from the recorded page (serve it with `npm run demo:recorded` first) |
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
