import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DATA_DIR } from "./config.ts";
import { PROOF_FILES, allRecordedOk, recordedTransactions, verdictLine } from "./recorded-txs.ts";

test("the recorded transaction list is unique, hex, and matches the committed verify file", () => {
  const { hashes, expectedFailed } = recordedTransactions();
  assert.equal(new Set(hashes).size, hashes.length);
  for (const h of hashes) assert.match(h, /^[0-9a-f]{64}$/);
  const verify = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "replay-verify.json"), "utf8")) as { allRecorded: { total: number; found: number; succeeded: number; failedOnChain: number; expectedFailed: number; missing: string[] } };
  const a = verify.allRecorded;
  assert.equal(a.total, hashes.length, "data/replay-verify.json allRecorded.total is stale: run npm run replay -- --verify --save");
  assert.equal(a.expectedFailed, expectedFailed);
  assert.equal(a.found, a.total);
  assert.equal(a.succeeded + a.failedOnChain, a.total);
  assert.equal(a.failedOnChain, a.expectedFailed);
  assert.deepEqual(a.missing, []);
});

test("WASM hashes are not counted as transactions", () => {
  const d = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "deployments.json"), "utf8")) as { wasm: Record<string, { hash: string; uploadTx: string }> };
  const { hashes } = recordedTransactions();
  for (const w of Object.values(d.wasm)) {
    assert.ok(!hashes.includes(w.hash), "a WASM hash was counted");
    assert.ok(hashes.includes(w.uploadTx), "an upload transaction was not counted");
  }
  assert.equal(PROOF_FILES.includes("replay-verify.json" as never), false);
});

test("allRecordedOk needs every hash found and exactly the refused swaps failed", () => {
  const base = { total: 3, found: 3, succeeded: 2, failedOnChain: 1, expectedFailed: 1, missing: [], checkedAt: "x" };
  assert.equal(allRecordedOk(base), true);
  assert.equal(allRecordedOk({ ...base, found: 2, missing: ["a"] }), false);
  assert.equal(allRecordedOk({ ...base, failedOnChain: 2, succeeded: 1 }), false);
});

test("the final verify line says OK only when every transaction is found and matches", () => {
  const good = { total: 3, found: 3, succeeded: 2, failedOnChain: 1, expectedFailed: 1, missing: [], checkedAt: "" };
  assert.deepEqual(verdictLine(good, 0), { ok: true, line: "VERIFY OK (3/3)" });
  assert.deepEqual(verdictLine({ ...good, found: 2, missing: ["ab"] }, 0), { ok: false, line: "VERIFY FAILED (2/3): 1 missing on chain" });
  assert.equal(verdictLine(good, 1).line, "VERIFY FAILED (3/3): 1 do not match the recorded result");
  assert.equal(verdictLine({ ...good, failedOnChain: 0 }, 0).ok, false);
});
