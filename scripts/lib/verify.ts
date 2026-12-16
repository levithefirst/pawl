/**
 * npm run replay -- --verify
 * Re-reads every transaction in data/replay-results.json and checks the
 * on chain facts against the file.
 */
import { scValToNative } from "@stellar/stellar-sdk";
import { HORIZON_URL } from "./config.ts";
import { contractErrorFromFailed, server } from "./chain.ts";
import { poolReservesFromMeta, tokenBalanceDeltaFromMeta } from "./meta.ts";
import type { AttackResult, ReplayResults } from "./replay-core.ts";

export interface VerifyLine {
  n: number;
  pool: string;
  hash: string;
  ok: boolean;
  checked: string[];
  problems: string[];
}

async function verifyOne(r: AttackResult, file: ReplayResults): Promise<VerifyLine> {
  const checked: string[] = [];
  const problems: string[] = [];
  const res = await server.getTransaction(r.hash);
  if (res.status === "NOT_FOUND") {
    // Testnet RPC keeps about 7 days of history. Fall back to Horizon for the
    // success flag and ledger; error codes and meta cannot be re-checked.
    const h = await fetch(`${HORIZON_URL}/transactions/${r.hash}`);
    if (!h.ok) {
      problems.push("not found on RPC or Horizon");
    } else {
      const j = (await h.json()) as { successful: boolean; ledger: number };
      checked.push("status via Horizon (outside RPC history window)", "ledger");
      if (j.successful !== (r.status === "SUCCEEDED")) problems.push(`status: chain ${j.successful ? "SUCCEEDED" : "FAILED"}`);
      if (j.ledger !== r.ledger) problems.push(`ledger: chain ${j.ledger}, file ${r.ledger}`);
    }
    return { n: r.n, pool: r.pool, hash: r.hash, ok: problems.length === 0, checked, problems };
  }
  const chainStatus = res.status === "SUCCESS" ? "SUCCEEDED" : "FAILED";
  checked.push("status");
  if (chainStatus !== r.status) problems.push(`status: chain ${chainStatus}, file ${r.status}`);
  checked.push("ledger");
  if (res.ledger !== r.ledger) problems.push(`ledger: chain ${res.ledger}, file ${r.ledger}`);
  if (res.status === "FAILED") {
    const code = contractErrorFromFailed(res);
    checked.push("contract error code");
    if (code !== r.errorCode) problems.push(`error code: chain ${String(code)}, file ${String(r.errorCode)}`);
  }
  if (res.status === "SUCCESS") {
    const ret = res.returnValue ? scValToNative(res.returnValue) : undefined;
    checked.push("payout");
    if (String(ret) !== r.payout) problems.push(`payout: chain ${String(ret)}, file ${String(r.payout)}`);
    const poolId = r.pool === "plain" ? file.contracts.plain.id : file.contracts.pawl.id;
    const m = poolReservesFromMeta(res.resultMetaXdr, poolId);
    if (m) {
      checked.push("reserve before and after");
      if (m.before.b.toString() !== r.reserveXlmBefore || m.after.b.toString() !== r.reserveXlmAfter) {
        problems.push(`reserves: chain ${m.before.b} to ${m.after.b}, file ${r.reserveXlmBefore} to ${r.reserveXlmAfter}`);
      }
    }
    if (r.liarReceived !== undefined) {
      const got = tokenBalanceDeltaFromMeta(res.resultMetaXdr, file.contracts.liar.id, poolId);
      checked.push("LIAR received");
      if (got.toString() !== r.liarReceived) problems.push(`LIAR received: chain ${got}, file ${r.liarReceived}`);
    }
  }
  return { n: r.n, pool: r.pool, hash: r.hash, ok: problems.length === 0, checked, problems };
}

export async function verifyResults(file: ReplayResults): Promise<VerifyLine[]> {
  return Promise.all(file.attacks.map((r) => verifyOne(r, file)));
}
