/**
 * pawl-check <coin contract id> [--network testnet|mainnet] [--rpc <url>]
 *            [--holder <address>] [--probe <contract id>] [--json]
 *
 * Pre-listing screen for a coin on Stellar. Asks: when this coin is told to
 * move an amount, does that amount really move, on both sides, and does its
 * transfer event say the same? Everything is simulated, on both networks:
 * nothing is signed or submitted, and it costs nothing.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DISCLAIMER, decide } from "./verdict.ts";
import { probeLines, probeToken, type NetworkName, type TokenReport } from "./probe.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

interface Args {
  coin: string;
  network: NetworkName;
  rpcUrl?: string;
  holder?: string;
  probe?: string;
  json: boolean;
}

function usage(): never {
  console.error("Usage: pawl-check <coin contract id> [--network testnet|mainnet] [--rpc <url>] [--holder <address>] [--probe <contract id>] [--json]");
  process.exit(3);
}

function parseArgs(argv: string[]): Args {
  const rest = [...argv];
  let coin: string | undefined;
  const out: Omit<Args, "coin"> = { network: "testnet", json: false };
  while (rest.length) {
    const a = rest.shift() as string;
    if (a === "--rpc") out.rpcUrl = rest.shift() ?? usage();
    else if (a === "--network") {
      const n = rest.shift();
      if (n !== "testnet" && n !== "mainnet") usage();
      out.network = n;
    } else if (a === "--holder") out.holder = rest.shift() ?? usage();
    else if (a === "--probe") out.probe = rest.shift() ?? usage();
    else if (a === "--json") out.json = true;
    else if (a.startsWith("-")) usage();
    else if (!coin) coin = a;
    else usage();
  }
  if (!coin) usage();
  return { ...out, coin };
}

/** From this repo's own testnet deployment: the probe contract, and the holder of a checker test coin. */
function ownDeployment(coin: string): { probe?: string; holder?: string } {
  const f = path.join(ROOT, "data", "deployments.json");
  if (!fs.existsSync(f)) return {};
  const d = JSON.parse(fs.readFileSync(f, "utf8")) as { contracts?: { probe?: { id?: string } }; checkerFixtures?: Record<string, { id: string; holder: string }> };
  return { probe: d.contracts?.probe?.id, holder: Object.values(d.checkerFixtures ?? {}).find((x) => x.id === coin)?.holder };
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  const lines: string[] = [];
  const say = (s: string): void => {
    lines.push(s);
    if (!a.json) console.log(s);
  };
  say(`pawl-check on Stellar ${a.network}: ${a.coin}`);
  let r: TokenReport | undefined;
  let reason = "";
  const own = a.network === "testnet" ? ownDeployment(a.coin) : {};
  try {
    r = await probeToken({ ...a, probe: a.probe ?? own.probe, holder: a.holder ?? own.holder, say });
  } catch (e) {
    reason = e instanceof Error ? e.message : String(e);
  }
  const out = r?.outcome ?? decide({ kind: "unreachable", reason });
  if (r) for (const l of probeLines(r)) say(l);
  say(`Verdict: ${out.verdict} (${out.reason})`);
  for (const m of out.mismatches) say(`  ${m}`);
  say(DISCLAIMER);
  if (a.json) {
    const extra = r ? { network: r.network, kind: r.kind, wasmHash: r.wasmHash, surface: r.surface, symbol: r.symbol, decimals: r.decimals, holder: r.holder } : { network: a.network };
    console.log(JSON.stringify({ coin: a.coin, ...extra, ...out, lines }, null, 2));
  }
  process.exit(out.exitCode);
}

await main();
