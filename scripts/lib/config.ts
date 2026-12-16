/**
 * Network constants. TESTNET ONLY: every entry point calls assertTestnet()
 * before signing anything, and refuses to run against another network.
 */
import { fileURLToPath } from "node:url";
import path from "node:path";

export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
export const RPC_URL = process.env.PAWL_RPC_URL ?? "https://soroban-testnet.stellar.org";
export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const EXPLORER_TX = "https://stellar.expert/explorer/testnet/tx/";
export const EXPLORER_CONTRACT = "https://stellar.expert/explorer/testnet/contract/";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
/** Throwaway testnet keys. PAWL_ENV_FILE overrides the path (used by the server tests). */
export const ENV_FILE = process.env.PAWL_ENV_FILE ?? path.join(ROOT, ".env.testnet");
export const DATA_DIR = path.join(ROOT, "data");
export const DEPLOYMENTS_FILE = path.join(DATA_DIR, "deployments.json");
export const RESULTS_FILE = path.join(DATA_DIR, "replay-results.json");
export const VERIFY_FILE = path.join(DATA_DIR, "replay-verify.json");
/** Where a plain `--verify` writes its result (gitignored), so verifying leaves the tree clean. */
export const VERIFY_SCRATCH_FILE = path.join(ROOT, "out", "replay-verify.json");
export const WASM_DIR = path.join(ROOT, "target", "wasm32v1-none", "release");

/** 7 decimals, like XLM. */
export const DECIMALS = 7;
export const ONE = 10_000_000n;
/** Each pool starts with this much of each coin. */
export const SEED = 1_000n * ONE;
export const FEE_BPS = 30;
