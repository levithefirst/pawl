/**
 * npm run scan:mainnet: runs pawl-check on 50 real Stellar MAINNET tokens and
 * writes data/pawl-check-mainnet.json (shown on the page). READ ONLY: public
 * RPC reads and simulations, no key, nothing signed or sent.
 *
 * How the 50 are picked, so nobody chooses the results:
 *  1. Read mainnet transfer events in evenly spaced samples across the RPC's
 *     whole event window (about 7 days) and count them per contract.
 *  2. Add every contract on Soroswap's public mainnet token list, and every
 *     token and pool share token on Aquarius's public pool list.
 *  3. Read each contract's executable: Stellar Asset Contract or custom WASM.
 *  4. Take every custom WASM contract that exports transfer and balance, one
 *     per different WASM for pool share tokens (they are copies of the same
 *     code), then the busiest Stellar Asset Contracts, up to 50 in all.
 *  5. Probe each from a recent receiver, or else from an Aquarius pool that
 *     lists it and holds some.
 * Verdicts are never a reason to add or drop a token.
 */
import fs from "node:fs";
import path from "node:path";
import { xdr } from "@stellar/stellar-sdk";
import { DATA_DIR } from "./lib/config.ts";
import { NETWORKS, Prober, eventRecipient, explain, probeLines, probeToken, type TokenReport } from "../cli/src/probe.ts";

const TOTAL = 50;
const SAMPLES = 60;
const TOKEN_LIST = "https://raw.githubusercontent.com/soroswap/token-list/main/tokenList.json";
const POOL_LIST = "https://amm-api.aqua.network/pools/";
const RPCS = NETWORKS.mainnet.rpcUrls;

async function pool<T, R>(items: T[], size: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}

async function retry<T>(fn: (attempt: number) => Promise<T>): Promise<T> {
  for (let a = 0; ; a++) {
    try {
      return await fn(a);
    } catch (e) {
      if (a >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1000 * (a + 1)));
    }
  }
}

const probers = RPCS.map((u) => new Prober("mainnet", u));
const main = probers[0]!;
const health = await main.server.getHealth();
const transfer = xdr.ScVal.scvSymbol("transfer").toXDR("base64");
const seen = new Map<string, { events: number; recipients: Map<string, number> }>();
let events = 0;
const from = health.oldestLedger + 200;
const step = Math.floor((health.latestLedger - 200 - from) / (SAMPLES - 1));
await pool([...Array(SAMPLES).keys()], 6, async (i) => {
  const res = await retry((a) =>
    probers[(i + a) % probers.length]!.server.getEvents({
      startLedger: from + i * step,
      endLedger: from + i * step + 40, // a short range keeps the query inside the RPC's limit
      filters: [{ type: "contract", topics: [[transfer, "*", "*"], [transfer, "*", "*", "*"]] }],
      limit: 1000,
    }),
  );
  for (const ev of res.events) {
    events++;
    const id = String(ev.contractId);
    const s = seen.get(id) ?? { events: 0, recipients: new Map<string, number>() };
    s.events++;
    const to = eventRecipient(ev.topic);
    if (to) s.recipients.set(to, (s.recipients.get(to) ?? 0) + 1);
    seen.set(id, s);
  }
});
console.log(`Read ${events} transfer events in ${SAMPLES} samples, ledgers ${from} to ${from + (SAMPLES - 1) * step}: ${seen.size} contracts`);

const list = ((await (await fetch(TOKEN_LIST)).json()) as { assets: { contract: string; code: string }[] }).assets;
for (const a of list) if (!seen.has(a.contract)) seen.set(a.contract, { events: 0, recipients: new Map() });
const listed = new Set(list.map((a) => a.contract));
interface PoolPage {
  total: number;
  items: { address: string; share_token_address: string; tokens_addresses: string[] }[];
}
const pools: PoolPage["items"] = [];
for (let page = 1; ; page++) {
  const p = (await retry(async () => (await fetch(`${POOL_LIST}?size=100&page=${page}`)).json())) as PoolPage;
  pools.push(...p.items);
  if (p.items.length === 0 || pools.length >= p.total) break;
}
const pooled = new Set(pools.flatMap((p) => p.tokens_addresses));
const shares = new Set(pools.map((p) => p.share_token_address).filter(Boolean));
for (const id of [...pooled, ...shares]) if (!seen.has(id)) seen.set(id, { events: 0, recipients: new Map() });
console.log(`${list.length} contracts on the token list; ${pools.length} pools with ${pooled.size} tokens and ${shares.size} share tokens`);

const execs = await retry((a) => probers[a % probers.length]!.executables([...seen.keys()]));
const kinds = [...execs].map(([id, exec]) => ({ id, exec }));
const byEvents = (a: string, b: string): number => seen.get(b)!.events - seen.get(a)!.events || (a < b ? -1 : 1);
const wasmIds = kinds.filter((k) => k.exec.kind === "wasm").map((k) => k.id).sort(byEvents);
const sacIds = kinds.filter((k) => k.exec.kind === "sac").map((k) => k.id).sort(byEvents);
console.log(`${wasmIds.length} custom WASM contracts and ${sacIds.length} Stellar Asset Contracts`);

const hashes = new Map(kinds.map((k) => [k.id, k.exec.kind === "wasm" ? k.exec.wasmHash : ""]));
const surfaces = new Map<string, boolean>();
await pool([...new Set(wasmIds.map((id) => hashes.get(id)!))], 6, async (h, i) => {
  const names = await retry((a) => probers[(i + a) % probers.length]!.exportsOf(h));
  surfaces.set(h, names.includes("transfer") && names.includes("balance"));
});
const wasmTokens = wasmIds.filter((id) => surfaces.get(hashes.get(id)!));
const firstOfHash = wasmTokens.filter((id, i) => wasmTokens.findIndex((x) => hashes.get(x) === hashes.get(id)) === i);
const picked = wasmTokens.filter((id) => !shares.has(id) || firstOfHash.includes(id)).slice(0, TOTAL);
picked.push(...sacIds.slice(0, TOTAL - picked.length));

const check = async (coin: string, i: number): Promise<TokenReport> => {
  const go = (holder?: string): Promise<TokenReport> => retry((a) => probeToken({ network: "mainnet", coin, holder, rpcUrl: RPCS[(i + a) % RPCS.length] }));
  const first = await go();
  if (first.holder || first.kind !== "wasm") return first;
  // The lookup found no balance. Try the receivers seen in the wider sample, then the pools that list it.
  const others = [...seen.get(coin)!.recipients].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([h]) => h);
  others.push(...pools.filter((p) => p.tokens_addresses.includes(coin)).map((p) => p.address).slice(0, 5));
  for (const h of others) {
    const r = await go(h);
    if (r.input.kind === "custom" && r.input.probes.length > 0) return r;
  }
  return first;
};
const reports = await pool(picked, 6, check);
const tokens = reports.map((r) => ({
  contract: r.coin,
  symbol: r.symbol,
  decimals: r.decimals,
  kind: r.kind,
  ...(r.wasmHash ? { wasmHash: r.wasmHash } : {}),
  exports: r.surface.exports ?? null,
  sampledTransfers: seen.get(r.coin)!.events,
  foundOn: [seen.get(r.coin)!.events > 0 && "transfer events", listed.has(r.coin) && "Soroswap token list", pooled.has(r.coin) && "Aquarius pool", shares.has(r.coin) && "Aquarius pool share"].filter(Boolean),
  ...(r.holder ? { holder: r.holder } : {}),
  ...(r.receiver ? { receiver: r.receiver } : {}),
  verdict: r.outcome.verdict,
  reason: r.outcome.reason,
  mismatches: r.outcome.mismatches,
  probes: probeLines(r).map((l) => l.trim()),
  explanation: explain(r),
}));
const count = (kind: string): Record<string, number> => {
  const c: Record<string, number> = { PASS: 0, UNKNOWN: 0, SUSPECT: 0 };
  for (const t of tokens) if (t.kind === kind) c[t.verdict]!++;
  return c;
};
const out = {
  kind: "pawl-check mainnet scan",
  network: "mainnet",
  scannedAt: new Date().toISOString(),
  readOnly: "RPC reads and simulations only. Nothing was signed or sent on mainnet.",
  method: `Transfer events in ${SAMPLES} samples of up to 1,000 events, evenly spaced over ledgers ${from} to ${from + (SAMPLES - 1) * step}, plus every contract on the Soroswap mainnet token list and every token and share token on the Aquarius pool list. Every custom WASM contract that exports transfer and balance (one per different WASM for pool share tokens), then the busiest Stellar Asset Contracts, ${TOTAL} in all. Each checked with pawl-check through the public router ${NETWORKS.mainnet.router}.`,
  sources: { rpc: RPCS, tokenList: TOKEN_LIST, poolList: POOL_LIST },
  sampled: { events, contracts: seen.size, wasmTokens: wasmTokens.length, differentWasm: firstOfHash.length, stellarAssetContracts: sacIds.length },
  summary: { tokens: tokens.length, sac: count("sac"), wasm: count("wasm") },
  tokens,
};
fs.writeFileSync(path.join(DATA_DIR, "pawl-check-mainnet.json"), JSON.stringify(out, null, 2) + "\n");
for (const t of tokens) console.log(`${t.verdict.padEnd(8)} ${t.kind} ${t.contract} ${t.symbol.padEnd(14)} ${t.sampledTransfers} ${t.reason.slice(0, 110)}`);
console.log(JSON.stringify(out.summary));
