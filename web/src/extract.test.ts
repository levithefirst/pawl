import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { checkerSample, checkerVerdicts, extractSnippet } from "./extract.ts";

const root = new URL("../../", import.meta.url);

test("page snippet is the same 5 lines the Rust test checks", () => {
  const src = fs.readFileSync(new URL("contracts/pool_pawl/src/lib.rs", root), "utf8");
  const s = extractSnippet(src);
  assert.equal(s.split("\n").length, 5);
  assert.ok(s.startsWith("// Pawl guard"));
  assert.ok(s.includes("pawl_guard::measured_transfer_in"));
});

test("checker verdicts are read from the recorded run", () => {
  const text = fs.readFileSync(new URL("data/pawl-check-results.txt", root), "utf8");
  const v = checkerVerdicts(text);
  assert.ok(v.length >= 4);
  for (const row of v) assert.match(row.verdict, /^(PASS|SUSPECT|UNKNOWN)$/);
  assert.ok(checkerSample(text, "PhantomTransfer").includes("Verdict: SUSPECT"));
});
