/**
 * pawl-check <coin contract id> [--rpc <url>] [--holder <address>] [--probe <contract id>] [--json]
 *
 * Pre-listing screen for a coin on Stellar TESTNET. Asks: when this coin is
 * told to move an amount, does that amount really move, on both sides, and
 * does its transfer event say the same? Everything is simulated: nothing is
 * signed or submitted, and it costs nothing.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Contract,
  Keypair,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { DISCLAIMER, decide, type CheckInput, type ProbeResult } from "./verdict.ts";

const TESTNET = "Test SDF Network ; September 2015";
const DEFAULT_RPC = "https://soroban-testnet.stellar.org";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

interface Args {
  coin: string;
  rpcUrl: string;
  holder?: string;
  probe?: string;
  json: boolean;
}

function usage(): never {
  console.error("Usage: pawl-check <coin contract id> [--rpc <url>] [--holder <address>] [--probe <contract id>] [--json]");
  process.exit(3);
}

function parseArgs(argv: string[]): Args {
  const rest = [...argv];
  let coin: string | undefined;
  const out: Partial<Args> = { rpcUrl: DEFAULT_RPC, json: false };
  while (rest.length) {
    const a = rest.shift() as string;
    if (a === "--rpc") out.rpcUrl = rest.shift() ?? usage();
    else if (a === "--holder") out.holder = rest.shift() ?? usage();
    else if (a === "--probe") out.probe = rest.shift() ?? usage();
    else if (a === "--json") out.json = true;
    else if (a === "-h" || a === "--help") usage();
    else if (!coin) coin = a;
    else usage();
  }
  if (!coin) usage();
  return { ...(out as Args), coin };
}

function defaultProbe(): string | undefined {
  const f = path.join(ROOT, "data", "deployments.json");
  if (!fs.existsSync(f)) return undefined;
  const d = JSON.parse(fs.readFileSync(f, "utf8")) as { contracts?: { probe?: { id?: string } } };
  return d.contracts?.probe?.id;
}

/** The network ran the call and it failed (as opposed to a network or RPC fault). */
class SimulationFailed extends Error {}

async function simulate(
  server: rpc.Server,
  source: string,
  contract: string,
  method: string,
  args: xdr.ScVal[],
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const account = await server.getAccount(source);
  const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: TESTNET })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new SimulationFailed(sim.error.split("\n")[0]);
  return sim as rpc.Api.SimulateTransactionSuccessResponse;
}

const addr = (a: string): xdr.ScVal => new Address(a).toScVal();

/** Addresses that received this coin recently (mint or transfer events). */
async function recentRecipients(server: rpc.Server, coin: string): Promise<string[]> {
  const latest = (await server.getLatestLedger()).sequence;
  const found = new Set<string>();
  for (const back of [2_000, 20_000, 100_000]) {
    try {
      const res = await server.getEvents({
        startLedger: Math.max(1, latest - back),
        filters: [{ type: "contract", contractIds: [coin] }],
        limit: 200,
      });
      for (const ev of res.events) {
        const name = ev.topic[0] ? scValToNative(ev.topic[0]) : undefined;
        const to = name === "mint" ? ev.topic[1] : name === "transfer" ? ev.topic[2] : undefined;
        if (to && to.type === "scvAddress") found.add(Address.fromScAddress(to.address).toString());
      }
    } catch {
      // Start ledger outside the RPC retention window: try a shorter range.
    }
    if (found.size > 0) break;
  }
  return [...found];
}

function transferEventAmount(sim: rpc.Api.SimulateTransactionSuccessResponse, coin: string): bigint | undefined {
  for (const d of sim.events ?? []) {
    const ev = d.event;
    if (!ev.contractId || ev.body.type !== "v0") continue;
    if (StrKey.encodeContract(ev.contractId.toXDR("raw")) !== coin) continue;
    const topics = ev.body.v0.topics;
    if (!topics[0] || scValToNative(topics[0]) !== "transfer") continue;
    const data = scValToNative(ev.body.v0.data) as unknown;
    if (typeof data === "bigint") return data;
    if (data && typeof data === "object" && "amount" in data) return BigInt((data as { amount: bigint }).amount);
  }
  return undefined;
}

async function check(a: Args, say: (s: string) => void): Promise<{ input: CheckInput; decimals: number; symbol: string }> {
  const server = new rpc.Server(a.rpcUrl, { allowHttp: a.rpcUrl.startsWith("http://localhost") });
  const net = await server.getNetwork();
  if (net.passphrase !== TESTNET) {
    return { input: { kind: "unreachable", reason: `refusing: ${a.rpcUrl} is not Stellar testnet` }, decimals: 7, symbol: "" };
  }
  if (!StrKey.isValidContract(a.coin)) {
    return { input: { kind: "unreachable", reason: `not a contract id: ${a.coin}` }, decimals: 7, symbol: "" };
  }

  // 1. Stellar Asset Contract or custom WASM? Read the instance from the ledger.
  let exec: string;
  try {
    const inst = await server.getContractData(a.coin, xdr.ScVal.scvLedgerKeyContractInstance());
    const val = inst.val;
    if (val.type !== "contractData" || val.contractData.val.type !== "scvContractInstance") throw new Error("not an instance");
    exec = val.contractData.val.instance.executable.type;
  } catch {
    return { input: { kind: "unreachable", reason: "no contract with this id on testnet" }, decimals: 7, symbol: "" };
  }
  say(`Kind:   ${exec === "contractExecutableStellarAsset" ? "Stellar Asset Contract" : "custom WASM contract"}`);
  if (exec === "contractExecutableStellarAsset") return { input: { kind: "stellar-asset" }, decimals: 7, symbol: "" };

  // 2. Custom coin: find a holder and the probe contract.
  const probe = a.probe ?? defaultProbe();
  if (!probe) {
    return {
      input: { kind: "unreachable", reason: "no probe contract: pass --probe or run npm run setup" },
      decimals: 7,
      symbol: "",
    };
  }
  const holders = a.holder ? [a.holder] : await recentRecipients(server, a.coin);
  const gHolders = holders.filter((h) => h.startsWith("G"));
  let holder: string | undefined;
  let holderBalance = 0n;
  let decimals = 7;
  let symbol = "";
  for (const h of gHolders.slice(0, 10)) {
    try {
      const b = BigInt(scValToNative((await simulate(server, h, a.coin, "balance", [addr(h)])).result!.retval) as bigint);
      // A holder named with --holder is used even with a zero balance: the
      // negative probe needs no balance.
      if (b > holderBalance || (a.holder && !holder)) {
        holder = h;
        holderBalance = b;
      }
    } catch {
      // account missing or call failed: try the next one
    }
  }
  if (!holder) {
    return {
      input: { kind: "unreachable", reason: "found no funded account holding this coin; pass --holder <G address>" },
      decimals,
      symbol,
    };
  }
  try {
    decimals = Number(scValToNative((await simulate(server, holder, a.coin, "decimals", [])).result!.retval));
    symbol = String(scValToNative((await simulate(server, holder, a.coin, "symbol", [])).result!.retval));
  } catch {
    // metadata is optional for the probe
  }
  say(`Holder: ${holder} (used only in simulation, nothing is signed)`);
  say(`Probe:  ${probe}`);

  // 3. Probes: 1 whole unit, the smallest unit, and 100 units if held.
  const unit = 10n ** BigInt(decimals);
  const amounts = [unit, 1n, 100n * unit].filter((x) => x <= holderBalance);
  const probes: ProbeResult[] = [];
  const errors: string[] = [];
  for (const amount of amounts) {
    const to = Keypair.random().publicKey(); // a fresh second probe account
    try {
      const sim = await simulate(server, holder, probe, "measure", [
        addr(a.coin),
        addr(holder),
        addr(to),
        nativeToScVal(amount, { type: "i128" }),
      ]);
      const m = scValToNative(sim.result!.retval) as Record<string, bigint>;
      probes.push({
        claimed: amount,
        fromDelta: BigInt(m.from_before!) - BigInt(m.from_after!),
        toDelta: BigInt(m.to_after!) - BigInt(m.to_before!),
        eventAmount: transferEventAmount(sim, a.coin),
      });
    } catch (e) {
      errors.push(`probe of ${amount}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (amounts.length === 0) errors.push("holder balance is zero");

  // 4. Negative probe: an honest coin must refuse a transfer of -1 smallest
  // unit. A coin that reports success is the 6 Dec bug type.
  let negative: { amount: bigint; outcome: "refused" | "accepted" } | undefined;
  try {
    await simulate(server, holder, probe, "measure", [
      addr(a.coin),
      addr(holder),
      addr(Keypair.random().publicKey()),
      nativeToScVal(-1n, { type: "i128" }),
    ]);
    negative = { amount: -1n, outcome: "accepted" };
  } catch (e) {
    negative = e instanceof SimulationFailed ? { amount: -1n, outcome: "refused" } : undefined;
    if (!negative) errors.push(`negative probe: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { input: { kind: "custom", probes, errors, negative }, decimals, symbol };
}

const fmtUnits = (decimals: number, symbol: string) => (n: bigint): string => {
  const neg = n < 0n;
  const v = neg ? -n : n;
  const base = 10n ** BigInt(decimals);
  const frac = decimals ? (v % base).toString().padStart(decimals, "0").replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${v / base}${frac ? `.${frac}` : ""}${symbol ? ` ${symbol}` : ""}`;
};

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  const lines: string[] = [];
  const say = (s: string): void => {
    lines.push(s);
    if (!a.json) console.log(s);
  };
  say(`pawl-check on Stellar testnet: ${a.coin}`);
  let result: Awaited<ReturnType<typeof check>>;
  try {
    result = await check(a, say);
  } catch (e) {
    result = { input: { kind: "unreachable", reason: e instanceof Error ? e.message : String(e) }, decimals: 7, symbol: "" };
  }
  const fmt = fmtUnits(result.decimals, result.symbol);
  if (result.input.kind === "custom") {
    const neg = result.input.negative;
    for (const p of result.input.probes) {
      say(
        `  probe: claimed ${fmt(p.claimed)}, sender down ${fmt(p.fromDelta)}, receiver up ${fmt(p.toDelta)}, event ${p.eventAmount === undefined ? "none" : fmt(p.eventAmount)}`,
      );
    }
    if (neg) {
      say(
        `  probe: claimed ${fmt(neg.amount)}, ${neg.outcome === "refused" ? "the coin refused it (correct)" : "the coin reported success"}`,
      );
    }
  }
  const out = decide(result.input, fmt);
  say(`Verdict: ${out.verdict} (${out.reason})`);
  for (const m of out.mismatches) say(`  ${m}`);
  say(DISCLAIMER);
  if (a.json) console.log(JSON.stringify({ coin: a.coin, ...out, lines }, null, 2));
  process.exit(out.exitCode);
}

await main();
