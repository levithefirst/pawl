/**
 * npm run replay            run the seven attacks against both pools on testnet
 * npm run replay -- --verify re-check every recorded hash against the chain
 *                               (add --save to update data/replay-verify.json).
 *                               It also re-reads every transaction hash recorded in data/
 *                               from Horizon and prints the total.
 */
import fs from "node:fs";
import path from "node:path";
import { ATTACKS } from "./lib/plan.ts";
import { EXPLORER_CONTRACT, RESULTS_FILE, ROOT, VERIFY_FILE, VERIFY_SCRATCH_FILE } from "./lib/config.ts";
import { NeedsReset, runReplay, type AttackResult, type ReplayResults } from "./lib/replay-core.ts";
import { resetPools } from "./lib/pools.ts";
import { loadDeployments } from "./lib/deployments.ts";
import { loadAccounts } from "./lib/keys.ts";
import { formatCoins } from "./lib/summary.ts";
import { verifyKnownLimit, verifyResults } from "./lib/verify.ts";
import { verifyOutside } from "./outside.ts";
import { verdictLine, verifyAllRecorded } from "./lib/recorded-txs.ts";
import { OUTSIDE_CAPPED_RESULTS_FILE, OUTSIDE_RESULTS_FILE, type OutsideReplay } from "./lib/outside.ts";

const POOL_LABEL = { plain: "Ordinary pool", pawl: "Pawl pool    " } as const;

function line(r: AttackResult): string {
  const result =
    r.status === "SUCCEEDED"
      ? `SUCCEEDED  paid ${formatCoins(BigInt(r.payout ?? "0"))} XLM`
      : `FAILED     #${r.errorCode ?? "?"} ${r.errorName ?? ""}`;
  const reserve =
    /^\d+$/.test(r.reserveXlmBefore) && /^\d+$/.test(r.reserveXlmAfter)
      ? `XLM reserve ${formatCoins(BigInt(r.reserveXlmBefore))} to ${formatCoins(BigInt(r.reserveXlmAfter))}`
      : `XLM reserve ${r.reserveXlmBefore} to ${r.reserveXlmAfter}`;
  return [
    `  ${r.n}. ${r.name.padEnd(Math.max(...ATTACKS.map((a) => a.name.length)))} ${POOL_LABEL[r.pool]}  ${result}`,
    `     ${reserve}`,
    `     ${r.link}`,
  ].join("\n");
}

async function replay(): Promise<void> {
  console.log("Pawl replay on Stellar TESTNET. Replicas of a bug type, not the real Ultra or Aquarius contracts.\n");
  let results: ReplayResults;
  const t0 = Date.now();
  const progress = (e: Parameters<Parameters<typeof runReplay>[0] & object>[0]): void => {
    const s = ((Date.now() - t0) / 1000).toFixed(1).padStart(5);
    if (e.type === "stage") console.log(`[${s}s] ${e.message}`);
    if (e.type === "sent") console.log(`[${s}s]   sent ${e.pool} attack ${e.n}: ${e.hash}`);
    if (e.type === "result")
      console.log(
        `[${s}s]   ${e.result.pool} attack ${e.result.n} landed in ledger ${e.result.ledger}: ${e.result.status}${e.result.errorCode !== undefined ? ` #${e.result.errorCode}` : ""}`,
      );
  };
  try {
    results = await runReplay(progress);
  } catch (e) {
    if (!(e instanceof NeedsReset)) throw e;
    console.log("Pools are not at their starting reserves (an earlier run). Re-seeding first, as `npm run reset` does:");
    await resetPools(loadDeployments(), loadAccounts(), (s) => console.log(s));
    results = await runReplay(progress);
  }

  fs.writeFileSync(RESULTS_FILE, JSON.stringify(results, null, 2) + "\n");

  console.log(`\n${results.attacks.length} transactions (${ATTACKS.length} per pool), each on stellar.expert:\n`);
  for (const r of results.attacks) console.log(line(r) + "\n");
  const p = results.pools;
  console.log("Pools (real XLM held, read from chain):");
  console.log(
    `  Ordinary pool ${formatCoins(BigInt(p.plain.before.realXlm))} XLM at ledger ${p.plain.before.ledger} to ${formatCoins(BigInt(p.plain.after.realXlm))} XLM at ledger ${p.plain.after.ledger}   ${EXPLORER_CONTRACT}${results.contracts.plain.id}`,
  );
  console.log(
    `  Pawl pool     ${formatCoins(BigInt(p.pawl.before.realXlm))} XLM at ledger ${p.pawl.before.ledger} to ${formatCoins(BigInt(p.pawl.after.realXlm))} XLM at ledger ${p.pawl.after.ledger}   ${EXPLORER_CONTRACT}${results.contracts.pawl.id}`,
  );
  const k = results.knownLimit;
  if (k) {
    console.log("\nKnown limit (not one of the attacks above, not counted in the Proof Line):");
    console.log(`  ${k.description}.`);
    console.log(
      `  ${k.status} in ledger ${k.ledger}: the Pawl copy paid ${k.payout ? formatCoins(BigInt(k.payout)) : "nothing"} XLM; LIAR really received ${formatCoins(BigInt(k.liarReallyReceived ?? "0"))}, reported by balance() only ${formatCoins(BigInt(k.liarReportedOnly ?? "0"))}.`,
    );
    console.log(`  ${k.link}`);
  }
  console.log(`\nFinished in ${(results.durationMs / 1000).toFixed(1)}s. Wrote data/replay-results.json.\n`);
  console.log(results.summary.proofLine);
}

async function verify(): Promise<void> {
  if (!fs.existsSync(RESULTS_FILE)) throw new Error("data/replay-results.json not found. Run `npm run replay` first.");
  const file = JSON.parse(fs.readFileSync(RESULTS_FILE, "utf8")) as ReplayResults;
  console.log(`Verifying ${file.attacks.length} transactions from the run at ${file.runAt} against ${file.rpcUrl} ...\n`);
  const lines = await verifyResults(file);
  for (const l of lines) {
    console.log(`  ${l.ok ? "OK  " : "FAIL"} ${l.pool.padEnd(5)} attack ${l.n}  ${l.hash}  checked: ${l.checked.join(", ")}`);
    for (const p of l.problems) console.log(`         ${p}`);
  }
  const bad = lines.filter((l) => !l.ok).length;
  console.log(`\n${lines.length - bad} of ${lines.length} transactions match the file.`);
  const limitLine = file.knownLimit ? await verifyKnownLimit(file.knownLimit, file) : undefined;
  if (limitLine) {
    console.log(`\nKnown limit (separate from the ${lines.length}):`);
    console.log(`  ${limitLine.ok ? "OK  " : "FAIL"} limit FullLiar  ${limitLine.hash}  checked: ${limitLine.checked.join(", ")}`);
    for (const p of limitLine.problems) console.log(`         ${p}`);
  }
  // The outside proof (Phoenix pool copies), separate from the 14 and the Proof Line,
  // and the second pair under a 10% spread cap (20 phantom swaps each).
  type OutsideCheck = { matched: number; total: number; lines: Awaited<ReturnType<typeof verifyOutside>> };
  const checkOutside = async (name: string, title: string, unit: string): Promise<OutsideCheck | undefined> => {
    if (!fs.existsSync(name)) return undefined;
    const o = JSON.parse(fs.readFileSync(name, "utf8")) as OutsideReplay;
    const ol = await verifyOutside(o);
    console.log(`\n${title}:`);
    for (const l of ol) {
      console.log(`  ${l.ok ? "OK  " : "FAIL"} ${l.copy.padEnd(8)} ${l.n === 0 ? "pool    " : `${unit} ${l.n}`}  ${l.hash}  checked: ${l.checked.join(", ")}`);
      for (const p of l.problems) console.log(`         ${p}`);
    }
    const obad = ol.filter((l) => !l.ok).length;
    console.log(`${ol.length - obad} of ${ol.length} outside checks match ${path.relative(ROOT, name)}.`);
    return { matched: ol.length - obad, total: ol.length, lines: ol };
  };
  const outside = await checkOutside(OUTSIDE_RESULTS_FILE, `Outside proof (Phoenix pool copies, separate from the ${lines.length})`, "attack");
  const outsideCapped = await checkOutside(OUTSIDE_CAPPED_RESULTS_FILE, "Outside proof under a 10% spread cap (20 phantom swaps at each Phoenix copy)", "swap");
  // Every transaction hash in the proof files, one by one against Horizon.
  const allRecorded = await verifyAllRecorded();
  console.log(`\nAll recorded transactions (every hash in the proof files in data/, read from Horizon testnet):`);
  console.log(
    `${allRecorded.found} of ${allRecorded.total} found; ${allRecorded.succeeded} succeeded, ${allRecorded.failedOnChain} failed on chain by design (${allRecorded.expectedFailed} refused swaps are recorded as FAILED).`,
  );
  for (const h of allRecorded.missing) console.log(`  FAIL not found on Horizon: ${h}`);
  // The committed record changes only with --save; otherwise write to out/ (gitignored).
  const target = process.argv.includes("--save") ? VERIFY_FILE : VERIFY_SCRATCH_FILE;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(
    target,
    JSON.stringify(
      {
        resultsRunAt: file.runAt,
        verifiedAt: new Date().toISOString(),
        rpcUrl: file.rpcUrl,
        matched: lines.length - bad,
        total: lines.length,
        lines,
        ...(limitLine ? { knownLimit: limitLine } : {}),
        ...(outside ? { outside } : {}),
        ...(outsideCapped ? { outsideCapped } : {}),
        allRecorded,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`Wrote ${path.relative(ROOT, target)}.${target === VERIFY_FILE ? "" : " (Add --save to update the committed data/replay-verify.json.)"}`);
  const mismatches = bad + (limitLine && !limitLine.ok ? 1 : 0) + (outside ? outside.total - outside.matched : 0) + (outsideCapped ? outsideCapped.total - outsideCapped.matched : 0);
  const verdict = verdictLine(allRecorded, mismatches);
  console.log(`\n${verdict.line}`);
  if (!verdict.ok) process.exit(1);
}

const main = process.argv.includes("--verify") ? verify : replay;
main().catch((e: unknown) => {
  console.error(`\n${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
