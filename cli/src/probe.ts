/**
 * The pawl-check measurement, shared by the CLI and the web page. No Node
 * imports, so it runs in a browser too. READ ONLY on both networks: every
 * call is an RPC read or a simulation. Nothing is signed or submitted.
 *
 * One simulated call has to read both balances, transfer, and read them again.
 *  - testnet: this repo's own `pawl_probe` contract does it (`measure`).
 *  - mainnet: Pawl deploys nothing there, so the same five calls go through a
 *    public, immutable multicall contract that is already on mainnet, the
 *    Stellar Router v0 (https://github.com/Creit-Tech/Stellar-Router-Contract).
 */
import { Account, Address, Contract, Keypair, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { decide, type CheckInput, type CheckOutcome, type ProbeResult } from "./verdict.ts";

export type NetworkName = "testnet" | "mainnet";

export interface NetworkConfig {
  passphrase: string;
  /** Public RPC endpoints that need no key and allow browser requests. The first is the default. */
  rpcUrls: string[];
  explorer: string;
  /** Mainnet only: the multicall contract the probe is simulated through. */
  router?: string;
}

export const NETWORKS: Record<NetworkName, NetworkConfig> = {
  testnet: {
    passphrase: "Test SDF Network ; September 2015",
    rpcUrls: ["https://soroban-testnet.stellar.org"],
    explorer: "https://stellar.expert/explorer/testnet/contract/",
  },
  mainnet: {
    passphrase: "Public Global Stellar Network ; September 2015",
    rpcUrls: ["https://mainnet.sorobanrpc.com", "https://rpc.lightsail.network", "https://soroban-rpc.mainnet.stellar.gateway.fm"],
    explorer: "https://stellar.expert/explorer/public/contract/",
    router: "CBZV3HBP672BV7FF3ZILVT4CNPW3N5V2WTJ2LAGOAYW5R7L2D5SLUDFZ",
  },
};

export interface ProbeOptions {
  network: NetworkName;
  coin: string;
  rpcUrl?: string;
  /** Probe from this address instead of looking one up. */
  holder?: string;
  /** An address the coin can move to, tried when a fresh random receiver is refused. */
  receiver?: string;
  /** Testnet: the deployed `pawl_probe` contract id. */
  probe?: string;
  say?: (line: string) => void;
}

export interface TokenReport {
  network: NetworkName;
  coin: string;
  kind: "sac" | "wasm" | "none";
  wasmHash?: string;
  /** Functions the contract exports. A Stellar Asset Contract has the standard set built in. */
  surface: { transfer: boolean; balance: boolean; exports: number | undefined };
  symbol: string;
  decimals: number;
  holder?: string;
  /** Set when the coin refused a fresh receiver and this one was used. */
  receiver?: string;
  input: CheckInput;
  outcome: CheckOutcome;
}

/** The network ran the call and it failed (as opposed to a network or RPC fault). */
export class SimulationFailed extends Error {}

/** Only named as the source of simulated calls that need no holder. No key for it is used. */
const SIM_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const addr = (a: string): xdr.ScVal => new Address(a).toScVal();
const i128 = (n: bigint): xdr.ScVal => nativeToScVal(n, { type: "i128" });
/** The RPC client can throw a plain { code, message } object. */
const msg = (e: unknown): string =>
  e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);

export const fmtUnits =
  (decimals: number, symbol: string) =>
  (n: bigint): string => {
    const neg = n < 0n;
    const v = neg ? -n : n;
    const base = 10n ** BigInt(decimals);
    const frac = decimals ? (v % base).toString().padStart(decimals, "0").replace(/0+$/, "") : "";
    return `${neg ? "-" : ""}${v / base}${frac ? `.${frac}` : ""}${symbol ? ` ${symbol}` : ""}`;
  };

export type Executable = { kind: "sac" } | { kind: "wasm"; wasmHash: string };

export class Prober {
  readonly server: rpc.Server;
  readonly net: NetworkConfig;

  constructor(
    readonly network: NetworkName,
    readonly rpcUrl: string = NETWORKS[network].rpcUrls[0]!,
  ) {
    this.net = NETWORKS[network];
    this.server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://localhost") });
  }

  async simulate(source: string, contract: string, method: string, args: xdr.ScVal[]): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
    // A simulation does not check the sequence number, so the account is not fetched.
    const account = new Account(source.startsWith("G") ? source : SIM_SOURCE, "0");
    const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: this.net.passphrase })
      .addOperation(new Contract(contract).call(method, ...args))
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new SimulationFailed(sim.error.split("\n")[0]);
    return sim as rpc.Api.SimulateTransactionSuccessResponse;
  }

  /** What each contract runs: the built in asset contract, or uploaded WASM. Missing from the map: no such contract. */
  async executables(coins: string[]): Promise<Map<string, Executable>> {
    const keys = coins.map((c) =>
      xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({ contract: new Address(c).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent }),
      ),
    );
    const out = new Map<string, Executable>();
    // The RPC takes at most 200 keys per request.
    for (let i = 0; i < keys.length; i += 200) {
      for (const { val } of (await this.server.getLedgerEntries(...keys.slice(i, i + 200))).entries) {
        if (val.type !== "contractData" || val.contractData.val.type !== "scvContractInstance") continue;
        const id = Address.fromScAddress(val.contractData.contract).toString();
        const exec = val.contractData.val.instance.executable;
        if (exec.type === "contractExecutableStellarAsset") out.set(id, { kind: "sac" });
        else if (exec.type === "contractExecutableWasm") out.set(id, { kind: "wasm", wasmHash: hex(exec.wasmHash) });
      }
    }
    return out;
  }

  /** Names of the functions a WASM contract exports, read from its code on the ledger. */
  async exportsOf(wasmHash: string): Promise<string[]> {
    const code = await this.server.getContractWasmByHash(wasmHash, "hex");
    const module = await WebAssembly.compile(new Uint8Array(code));
    return WebAssembly.Module.exports(module)
      .filter((e) => e.kind === "function" && e.name !== "_")
      .map((e) => e.name);
  }

  /** Addresses that received this coin recently (mint or transfer events), newest window first. */
  async recentRecipients(coin: string): Promise<string[]> {
    const h = await this.server.getHealth();
    const found = new Set<string>();
    const read = async (from: number): Promise<void> => {
      try {
        const res = await this.server.getEvents({
          startLedger: Math.max(h.oldestLedger + 20, from),
          filters: [{ type: "contract", contractIds: [coin] }],
          limit: 200,
        });
        for (const ev of res.events) {
          const to = eventRecipient(ev.topic);
          if (to && to !== coin) found.add(to);
        }
      } catch {
        // Start ledger outside the RPC retention window: the other windows still count.
      }
    };
    // One request reads at most 10,000 ledgers, so older history is read as parallel windows.
    // All start at once; the older ones are only waited for if the newest are empty.
    const all = (w: number[]): Promise<void[]> => Promise.all(w.map((back) => read(h.latestLedger - back)));
    const newest = all([1_000, 10_000]);
    const older = all([20_000, 30_000, 45_000, 60_000, 75_000, 90_000, 105_000, 120_000]);
    await newest;
    if (found.size === 0) await older;
    return [...found];
  }

  /** One simulated call: both balances, transfer, both balances again. */
  async measure(coin: string, from: string, to: string, amount: bigint, probe: string | undefined): Promise<ProbeResult> {
    if (this.net.router) {
      const call = (method: string, ...args: xdr.ScVal[]): xdr.ScVal => xdr.ScVal.scvVec([addr(coin), xdr.ScVal.scvSymbol(method), xdr.ScVal.scvVec(args)]);
      const sim = await this.simulate(from, this.net.router, "exec", [
        addr(from),
        xdr.ScVal.scvVec([
          call("balance", addr(from)),
          call("balance", addr(to)),
          call("transfer", addr(from), addr(to), i128(amount)),
          call("balance", addr(from)),
          call("balance", addr(to)),
        ]),
      ]);
      const r = scValToNative(sim.result!.retval) as unknown[];
      const n = (i: number): bigint => BigInt(r[i] as bigint);
      return { claimed: amount, fromDelta: n(0) - n(3), toDelta: n(4) - n(1), eventAmount: transferEventAmount(sim, coin) };
    }
    if (!probe) throw new Error("no probe contract: pass --probe or run npm run setup");
    const sim = await this.simulate(from, probe, "measure", [addr(coin), addr(from), addr(to), i128(amount)]);
    const m = scValToNative(sim.result!.retval) as Record<string, bigint>;
    return {
      claimed: amount,
      fromDelta: BigInt(m.from_before!) - BigInt(m.from_after!),
      toDelta: BigInt(m.to_after!) - BigInt(m.to_before!),
      eventAmount: transferEventAmount(sim, coin),
    };
  }
}

function hex(v: unknown): string {
  const bytes = v instanceof Uint8Array ? v : new Uint8Array((v as { toXDR: (f: "raw") => Uint8Array }).toXDR("raw"));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The receiver named by a transfer or mint event. */
export function eventRecipient(topic: xdr.ScVal[]): string | undefined {
  const name = topic[0] ? scValToNative(topic[0]) : undefined;
  if (name !== "mint" && name !== "transfer") return undefined;
  const people = topic.slice(1).filter((t) => t.type === "scvAddress");
  // transfer: from, to. mint: to, or admin, to in older tokens. The receiver is the last address.
  if (name === "transfer" && people.length < 2) return undefined;
  const to = people[people.length - 1];
  return to && to.type === "scvAddress" ? Address.fromScAddress(to.address).toString() : undefined;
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

export async function probeToken(o: ProbeOptions): Promise<TokenReport> {
  const say = o.say ?? ((): void => undefined);
  const p = new Prober(o.network, o.rpcUrl);
  const report: Omit<TokenReport, "input" | "outcome"> = {
    network: o.network,
    coin: o.coin,
    kind: "none",
    surface: { transfer: false, balance: false, exports: undefined },
    symbol: "",
    decimals: 7,
  };
  const end = (input: CheckInput): TokenReport => ({ ...report, input, outcome: decide(input, fmtUnits(report.decimals, report.symbol)) });
  const unknown = (reason: string): TokenReport => end({ kind: "unreachable", reason });

  if (!StrKey.isValidContract(o.coin)) return unknown(`not a contract id: ${o.coin}`);
  // Everything that needs no earlier answer starts now, so a probe is about three round trips.
  const meta = (async (): Promise<void> => {
    try {
      const [d, s] = await Promise.all([p.simulate(SIM_SOURCE, o.coin, "decimals", []), p.simulate(SIM_SOURCE, o.coin, "symbol", [])]);
      report.decimals = Number(scValToNative(d.result!.retval));
      report.symbol = String(scValToNative(s.result!.retval));
    } catch {
      // metadata is optional for the probe
    }
  })();
  const balanceOf = async (h: string): Promise<{ h: string; b: bigint } | undefined> => {
    try {
      return { h, b: BigInt(scValToNative((await p.simulate(SIM_SOURCE, o.coin, "balance", [addr(h)])).result!.retval) as bigint) };
    } catch {
      return undefined;
    }
  };
  const named = o.holder ? balanceOf(o.holder) : undefined;
  const [net, execs] = await Promise.all([p.server.getNetwork(), p.executables([o.coin])]);
  if (net.passphrase !== p.net.passphrase) return unknown(`refusing: ${p.rpcUrl} is not Stellar ${o.network}`);

  const exec = execs.get(o.coin);
  // 1. Stellar Asset Contract or custom WASM? Read the instance from the ledger.
  if (!exec) return unknown(`no contract with this id on ${o.network}`);
  report.kind = exec.kind;
  say(`Kind:   ${exec.kind === "sac" ? "Stellar Asset Contract" : "custom WASM contract"}`);
  if (exec.kind === "sac") {
    report.surface = { transfer: true, balance: true, exports: undefined };
    await meta;
    return end({ kind: "stellar-asset" });
  }

  // 2. Custom coin: its exported functions, a holder, and a way to measure.
  report.wasmHash = exec.wasmHash;
  const surface = p.exportsOf(exec.wasmHash).then(
    (names) => {
      report.surface = { transfer: names.includes("transfer"), balance: names.includes("balance"), exports: names.length };
      return true;
    },
    () => false,
  );
  const recipients = o.holder ? Promise.resolve([o.holder]) : p.recentRecipients(o.coin);
  const read = await surface;
  if (read && !(report.surface.transfer && report.surface.balance)) {
    await Promise.all([meta, recipients.catch(() => [])]);
    return unknown(`not a token: it does not export ${report.surface.transfer ? "balance" : report.surface.balance ? "transfer" : "transfer or balance"}`);
  }
  if (read) say(`Surface: exports transfer and balance (${report.surface.exports} functions)`);
  if (!p.net.router && !o.probe) return unknown("no probe contract: pass --probe or run npm run setup");

  const found = await recipients;
  // Accounts first, then contracts that hold the coin (common for LP and vault shares).
  const candidates = [...found.filter((h) => h.startsWith("G")).slice(0, 10), ...found.filter((h) => h.startsWith("C")).slice(0, 5)];
  const held = named ? [await named] : await Promise.all(candidates.map(balanceOf));
  await meta;
  const ok = held.filter((x): x is { h: string; b: bigint } => x !== undefined);
  // The biggest account balance; a contract holder only if no account holds any.
  // A holder named with --holder is used even with a zero balance: the negative
  // probe needs no balance.
  const best = (list: typeof ok): (typeof ok)[number] | undefined => list.reduce<(typeof ok)[number] | undefined>((a, x) => (x.b > (a?.b ?? 0n) ? x : a), undefined);
  const chosen = best(ok.filter((x) => x.h.startsWith("G"))) ?? best(ok) ?? (o.holder ? ok[0] : undefined);
  if (!chosen) return unknown("found no funded account holding this coin; pass --holder <address>");
  const holder = chosen.h;
  report.holder = holder;
  say(`Holder: ${holder} (used only in simulation, nothing is signed)`);
  say(p.net.router ? `Probe:  simulated through the public router ${p.net.router}` : `Probe:  ${o.probe}`);

  // 3. Probes: 1 whole unit, the smallest unit, and 100 units if held. The
  // receiver is a fresh random address. A coin that only moves between approved
  // holders refuses that, so then an address that already received it is tried.
  const unit = 10n ** BigInt(report.decimals);
  const amounts = [...new Set([unit, 1n, 100n * unit])].filter((x) => x <= chosen.b);
  const known = o.receiver ?? found.find((h) => h !== holder);
  const tryAmount = async (amount: bigint): Promise<ProbeResult | string> => {
    try {
      return await p.measure(o.coin, holder, Keypair.random().publicKey(), amount, o.probe);
    } catch (e) {
      if (known && e instanceof SimulationFailed) {
        try {
          const r = await p.measure(o.coin, holder, known, amount, o.probe);
          report.receiver = known;
          return r;
        } catch {
          // report the first error
        }
      }
      return `probe of ${amount}: ${msg(e)}`;
    }
  };
  // 4. Negative probe: an honest coin must refuse a transfer of -1 smallest
  // unit. A coin that reports success is the 6 Dec bug type.
  const tryNegative = async (): Promise<{ amount: bigint; outcome: "refused" | "accepted" } | string> => {
    try {
      await p.measure(o.coin, holder, Keypair.random().publicKey(), -1n, o.probe);
      return { amount: -1n, outcome: "accepted" };
    } catch (e) {
      return e instanceof SimulationFailed ? { amount: -1n, outcome: "refused" } : `negative probe: ${msg(e)}`;
    }
  };
  const [results, neg] = await Promise.all([Promise.all(amounts.map(tryAmount)), tryNegative()]);
  const errors = results.filter((r): r is string => typeof r === "string");
  if (amounts.length === 0) errors.push("holder balance is zero");
  if (typeof neg === "string") errors.push(neg);
  return end({
    kind: "custom",
    probes: results.filter((r): r is ProbeResult => typeof r !== "string"),
    errors,
    negative: typeof neg === "string" ? undefined : neg,
  });
}

/** The probe lines the CLI and the page print. */
export function probeLines(r: TokenReport): string[] {
  if (r.input.kind !== "custom") return [];
  const fmt = fmtUnits(r.decimals, r.symbol);
  const lines = r.input.probes.map(
    (p) => `  probe: claimed ${fmt(p.claimed)}, sender down ${fmt(p.fromDelta)}, receiver up ${fmt(p.toDelta)}, event ${p.eventAmount === undefined ? "none" : fmt(p.eventAmount)}`,
  );
  const neg = r.input.negative;
  if (neg) lines.push(`  probe: claimed ${fmt(neg.amount)}, ${neg.outcome === "refused" ? "the coin refused it (correct)" : "the coin reported success"}`);
  return lines;
}

/** One or two plain sentences on what the verdict means. */
export function explain(r: TokenReport): string {
  const v = r.outcome.verdict;
  if (r.kind === "sac")
    return "This is a Stellar Asset Contract: the transfer code is built into the network, so it moves exactly what it says. The issuer may still be able to freeze or claw back balances, which this check does not look at.";
  if (v === "PASS")
    return "This is custom code. In every simulated transfer the sender lost, and the receiver gained, exactly the amount claimed, and a negative transfer was refused. That is what it did today, from one holder. It is a screen, not proof.";
  if (v === "SUSPECT") return "This is custom code, and in at least one simulated transfer the balances did not match what the token claimed. Do not price a swap from this token's word.";
  if (r.kind === "none") return "There is nothing to check at this address on this network.";
  if (/not a token/.test(r.outcome.reason)) return "This contract is not a token: it is missing a function every token must have.";
  return "The check could not measure a transfer, so it makes no claim. Unknown means not checked, not bad.";
}
