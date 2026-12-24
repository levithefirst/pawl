import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Address, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { DATA_DIR } from "../../scripts/lib/config.ts";
import { eventRecipient, explain, fmtUnits, probeLines, probeToken, type TokenReport } from "./probe.ts";
import { decide, type CheckInput } from "./verdict.ts";

const G1 = Keypair.random().publicKey();
const G2 = Keypair.random().publicKey();
const topic = (name: string, ...who: string[]): xdr.ScVal[] => [xdr.ScVal.scvSymbol(name), ...who.map((a) => new Address(a).toScVal())];

function report(input: CheckInput, kind: TokenReport["kind"] = "wasm"): TokenReport {
  return { network: "mainnet", coin: "C", kind, surface: { transfer: true, balance: true, exports: 9 }, symbol: "ABC", decimals: 2, input, outcome: decide(input) };
}

test("amounts are printed with the token's own decimals", () => {
  assert.equal(fmtUnits(7, "XLM")(10_000_001n), "1.0000001 XLM");
  assert.equal(fmtUnits(7, "XLM")(-1n), "-0.0000001 XLM");
  assert.equal(fmtUnits(0, "")(5n), "5");
});

test("the receiver is read from transfer and mint events, and nothing else", () => {
  assert.equal(eventRecipient(topic("transfer", G1, G2)), G2);
  assert.equal(eventRecipient(topic("mint", G1, G2)), G2);
  assert.equal(eventRecipient(topic("mint", G2)), G2);
  assert.equal(eventRecipient(topic("transfer", G1)), undefined);
  assert.equal(eventRecipient(topic("burn", G1)), undefined);
});

test("the plain words match the verdict", () => {
  const good = { claimed: 100n, fromDelta: 100n, toDelta: 100n, eventAmount: 100n };
  const pass = report({ kind: "custom", probes: [good], errors: [], negative: { amount: -1n, outcome: "refused" } });
  assert.equal(pass.outcome.verdict, "PASS");
  assert.match(explain(pass), /a screen, not proof/);
  assert.deepEqual(probeLines(pass).map((l) => l.trim()), ["probe: claimed 1 ABC, sender down 1 ABC, receiver up 1 ABC, event 1 ABC", "probe: claimed -0.01 ABC, the coin refused it (correct)"]);
  const lie = report({ kind: "custom", probes: [{ ...good, fromDelta: 0n, toDelta: 0n }], errors: [], negative: undefined });
  assert.equal(lie.outcome.verdict, "SUSPECT");
  assert.match(explain(lie), /did not match/);
  assert.match(explain(report({ kind: "unreachable", reason: "found no funded account" })), /Unknown means not checked, not bad/);
  assert.match(explain(report({ kind: "stellar-asset" }, "sac")), /freeze or claw back/);
});

test("a malformed id is UNKNOWN without any network call", async () => {
  const r = await probeToken({ network: "mainnet", coin: "not-a-contract", rpcUrl: "https://invalid.invalid" });
  assert.equal(r.outcome.verdict, "UNKNOWN");
  assert.match(r.outcome.reason, /not a contract id/);
});

test("the committed mainnet scan is 50 different real ids and its summary is their count", () => {
  const scan = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "pawl-check-mainnet.json"), "utf8")) as {
    summary: { tokens: number; sac: Record<string, number>; wasm: Record<string, number> };
    tokens: { contract: string; kind: "sac" | "wasm"; verdict: string; probes: string[] }[];
  };
  assert.equal(scan.tokens.length, 50);
  assert.equal(new Set(scan.tokens.map((t) => t.contract)).size, 50);
  for (const t of scan.tokens) assert.ok(StrKey.isValidContract(t.contract));
  assert.equal(scan.summary.tokens, 50);
  for (const kind of ["sac", "wasm"] as const)
    for (const v of ["PASS", "UNKNOWN", "SUSPECT"]) assert.equal(scan.summary[kind][v], scan.tokens.filter((t) => t.kind === kind && t.verdict === v).length, `${kind} ${v}`);
  // A custom token is only PASS with probes behind it.
  for (const t of scan.tokens) if (t.kind === "wasm" && t.verdict === "PASS") assert.ok(t.probes.length >= 2, t.contract);
});
