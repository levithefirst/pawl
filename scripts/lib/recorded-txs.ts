/**
 * Every transaction hash the repository records, and a check of all of them
 * against Stellar testnet Horizon (permanent history, unlike the RPC).
 *
 * npm run replay -- --verify runs this after the per run checks. The count it
 * prints and writes to data/replay-verify.json (allRecorded) is the number the
 * page and the README show, so nothing here is typed in by hand.
 */
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, HORIZON_URL } from "./config.ts";

/** The data files that hold transactions we sent. The scan file only holds WASM hashes. */
export const PROOF_FILES = [
  "deployments.json",
  "replay-results.json",
  "outside-deployments.json",
  "outside-replay.json",
  "outside-capped-deployments.json",
  "outside-capped-replay.json",
] as const;

const TX_FIELDS = new Set(["hash", "deployTx", "uploadTx"]);
const HEX64 = /^[0-9a-f]{64}$/;

export interface RecordedTxs {
  /** Unique transaction hashes, sorted. */
  hashes: string[];
  /** How many recorded results are marked FAILED: refused swaps, which fail on chain by design. */
  expectedFailed: number;
  /** Their hashes. */
  refused: string[];
}

/** Reads the proof files. A `hash` under a `wasm` key is a WASM hash, not a transaction. */
export function recordedTransactions(dataDir: string = DATA_DIR): RecordedTxs {
  const seen = new Set<string>();
  const failedResults = new Set<string>();
  const walk = (node: unknown, key: string | undefined, underWasm: boolean): void => {
    if (Array.isArray(node)) {
      for (const v of node) walk(v, key, underWasm);
    } else if (node && typeof node === "object") {
      const o = node as Record<string, unknown>;
      if (typeof o.hash === "string" && o.status === "FAILED" && !underWasm) failedResults.add(o.hash);
      for (const [k, v] of Object.entries(o)) walk(v, k, underWasm || k === "wasm");
    } else if (typeof node === "string" && key !== undefined && TX_FIELDS.has(key) && HEX64.test(node)) {
      if (!(key === "hash" && underWasm)) seen.add(node);
    }
  };
  for (const f of PROOF_FILES) walk(JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8")), undefined, false);
  return { hashes: [...seen].sort(), expectedFailed: failedResults.size, refused: [...failedResults].sort() };
}

export interface AllRecorded {
  total: number;
  /** Found on Horizon. */
  found: number;
  succeeded: number;
  /** Found, but failed on chain. These are the refused swaps, by design. */
  failedOnChain: number;
  /** Recorded results marked FAILED in the data files. Must equal failedOnChain. */
  expectedFailed: number;
  missing: string[];
  checkedAt: string;
}

async function horizonTx(hash: string): Promise<"missing" | "ok" | "failed"> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`${HORIZON_URL}/transactions/${hash}`);
    if (r.status === 404) return "missing";
    if (r.ok) {
      const tx = (await r.json()) as { hash?: string; successful?: boolean };
      if (tx.hash !== hash) throw new Error(`Horizon answered with a different transaction (${tx.hash}) for ${hash}`);
      return tx.successful ? "ok" : "failed";
    }
    await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
  }
  throw new Error(`Horizon did not answer for ${hash}`);
}

export async function verifyAllRecorded(dataDir: string = DATA_DIR, concurrency = 6): Promise<AllRecorded> {
  const { hashes, expectedFailed } = recordedTransactions(dataDir);
  const out: ("missing" | "ok" | "failed")[] = new Array(hashes.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (;;) {
        const i = next++;
        if (i >= hashes.length) return;
        out[i] = await horizonTx(hashes[i]!);
      }
    }),
  );
  const missing = hashes.filter((_, i) => out[i] === "missing");
  return {
    total: hashes.length,
    found: hashes.length - missing.length,
    succeeded: out.filter((s) => s === "ok").length,
    failedOnChain: out.filter((s) => s === "failed").length,
    expectedFailed,
    missing,
    checkedAt: new Date().toISOString(),
  };
}

/** True when every recorded transaction exists and exactly the refused ones failed. */
export const allRecordedOk = (a: AllRecorded): boolean => a.found === a.total && a.missing.length === 0 && a.failedOnChain === a.expectedFailed;

/** The last line `npm run replay -- --verify` prints. `otherProblems` counts per run checks that did not match the files. */
export function verdictLine(a: AllRecorded, otherProblems: number): { ok: boolean; line: string } {
  if (allRecordedOk(a) && otherProblems === 0) return { ok: true, line: `VERIFY OK (${a.found}/${a.total})` };
  const why = [
    a.missing.length > 0 && `${a.missing.length} missing on chain`,
    a.failedOnChain !== a.expectedFailed && `${a.failedOnChain} failed on chain but ${a.expectedFailed} are recorded as refused`,
    otherProblems > 0 && `${otherProblems} do not match the recorded result`,
  ].filter(Boolean);
  return { ok: false, line: `VERIFY FAILED (${a.found}/${a.total}): ${why.join("; ")}` };
}
