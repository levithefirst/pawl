import { test } from "node:test";
import assert from "node:assert/strict";
import { DISCLAIMER, decide, type ProbeResult } from "./verdict.ts";

const ok = (n: bigint): ProbeResult => ({ claimed: n, fromDelta: n, toDelta: n, eventAmount: n });

test("stellar asset contracts pass", () => {
  assert.equal(decide({ kind: "stellar-asset" }).verdict, "PASS");
});

test("all probes matching is PASS with exit 0", () => {
  const r = decide({ kind: "custom", probes: [ok(1n), ok(10_000_000n)], errors: [] });
  assert.deepEqual([r.verdict, r.exitCode], ["PASS", 0]);
});

test("phantom shape (nothing moved, event claims all) is SUSPECT with exit 2", () => {
  const r = decide({
    kind: "custom",
    probes: [{ claimed: 10n, fromDelta: 0n, toDelta: 0n, eventAmount: 10n }],
    errors: [],
  });
  assert.deepEqual([r.verdict, r.exitCode], ["SUSPECT", 2]);
  assert.equal(r.mismatches.length, 2);
});

test("a lie that fakes both balances and the event passes (the known limit)", () => {
  const r = decide({ kind: "custom", probes: [ok(10n)], errors: [] });
  assert.equal(r.verdict, "PASS");
});

test("missing transfer event is SUSPECT", () => {
  const r = decide({ kind: "custom", probes: [{ claimed: 5n, fromDelta: 5n, toDelta: 5n, eventAmount: undefined }], errors: [] });
  assert.equal(r.verdict, "SUSPECT");
});

test("errors without any mismatch are UNKNOWN with exit 3", () => {
  const r = decide({ kind: "custom", probes: [ok(1n)], errors: ["simulation failed"] });
  assert.deepEqual([r.verdict, r.exitCode], ["UNKNOWN", 3]);
  assert.equal(decide({ kind: "custom", probes: [], errors: [] }).verdict, "UNKNOWN");
  assert.equal(decide({ kind: "unreachable", reason: "not testnet" }).exitCode, 3);
});

test("a measured mismatch wins over an error", () => {
  const r = decide({ kind: "custom", probes: [{ ...ok(3n), toDelta: 1n }], errors: ["second probe failed"] });
  assert.equal(r.verdict, "SUSPECT");
});

test("disclaimer text is fixed", () => {
  assert.equal(DISCLAIMER, "A coin can behave on a probe and still lie later. This is a screen, not proof.");
});

test("a coin that accepts a negative transfer is SUSPECT, one that refuses it can PASS", () => {
  const ok = { claimed: 10n, fromDelta: 10n, toDelta: 10n, eventAmount: 10n };
  const accepted = decide({ kind: "custom", probes: [ok], errors: [], negative: { amount: -1n, outcome: "accepted" } });
  assert.equal(accepted.verdict, "SUSPECT");
  assert.equal(accepted.reason, "mismatch on 1 of 2 probes");
  assert.match(accepted.mismatches[0]!, /negative amount must be refused/);
  const refused = decide({ kind: "custom", probes: [ok], errors: [], negative: { amount: -1n, outcome: "refused" } });
  assert.equal(refused.verdict, "PASS");
  assert.equal(refused.reason, "matched on all 2 probes");
});
