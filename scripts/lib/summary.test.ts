import { test } from "node:test";
import assert from "node:assert/strict";
import { formatCoins, percentLost, proofLine, tallyPawl } from "./summary.ts";

test("percentLost rounds down and never prints 100 unless end is 0", () => {
  const start = 1_000n * 10_000_000n;
  assert.equal(percentLost(start, 0n), "100");
  assert.equal(percentLost(start, 1n), "99.9999999");
  assert.equal(percentLost(start, start), "0");
  assert.equal(percentLost(start, start / 2n), "50");
  assert.equal(percentLost(3n, 2n), "33.3333333");
});

test("percentLost rejects impossible inputs", () => {
  assert.throws(() => percentLost(0n, 0n));
  assert.throws(() => percentLost(10n, 11n));
  assert.throws(() => percentLost(10n, -1n));
});

test("formatCoins uses 7 decimals", () => {
  assert.equal(formatCoins(10_000_000n), "1");
  assert.equal(formatCoins(1n), "0.0000001");
  assert.equal(formatCoins(12_345_678_900_000n), "1,234,567.89");
});

test("tallyPawl counts only guard refusals as refused", () => {
  const t = tallyPawl([
    { status: "FAILED", errorCode: 100 },
    { status: "FAILED", errorCode: 100 },
    { status: "FAILED", errorCode: 7 },
    { status: "FAILED" },
    { status: "SUCCEEDED" },
  ]);
  assert.deepEqual(t, { attempts: 5, refused: 2, drained: 1 });
});

test("proofLine matches the agreed wording", () => {
  // Made-up inputs, only to pin the wording. The real line comes from data/replay-results.json.
  assert.equal(
    proofLine(3, "12.5", { attempts: 3, refused: 3, drained: 0 }),
    "3 drain attempts replayed on testnet: the unguarded pool lost 12.5% of its test reserves, the guarded pool refused 3 of 3, 0 drained.",
  );
});

test("tallyPawl counts every guard code as a refusal, other failures as neither", () => {
  const t = tallyPawl([
    { status: "FAILED", errorCode: 100 },
    { status: "FAILED", errorCode: 103 },
    { status: "FAILED", errorCode: 104 },
    { status: "FAILED", errorCode: 6 },
    { status: "SUCCEEDED" },
  ]);
  assert.deepEqual(t, { attempts: 5, refused: 3, drained: 1 });
});
