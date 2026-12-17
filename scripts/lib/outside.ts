/**
 * The outside proof: the same 7 drain attempts, sent on testnet at two
 * copies of a real open-source Soroban pool (Phoenix's pool contract, pinned
 * commit, see examples/phoenix-pool): upstream as published, and upstream
 * with the Pawl guard patch. Kept separate from the main Proof Line.
 */
import fs from "node:fs";
import path from "node:path";
import {
  Address,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { DATA_DIR, ENV_FILE, NETWORK_PASSPHRASE, ROOT } from "./config.ts";
import { INCLUSION_FEE, SimulationRefused, parseContractErrorCode, sendAndPoll, server, type TxOutcome } from "./chain.ts";
import { rawKey, substituteBytes } from "./doomed.ts";
import { addr, i128 } from "./scval.ts";

export const OUTSIDE_DEPLOYMENTS_FILE = path.join(DATA_DIR, "outside-deployments.json");
export const OUTSIDE_RESULTS_FILE = path.join(DATA_DIR, "outside-replay.json");
/** The second pair of Phoenix copies, with a 10% spread cap (1,000 bps), and the 20 small phantom swaps. */
export const OUTSIDE_CAPPED_DEPLOYMENTS_FILE = path.join(DATA_DIR, "outside-capped-deployments.json");
export const OUTSIDE_CAPPED_RESULTS_FILE = path.join(DATA_DIR, "outside-capped-replay.json");
export const OUTSIDE_WASM_DIR = path.join(ROOT, "examples", "phoenix-pool", ".work", "wasm");
export const PHOENIX_REPO = "https://github.com/Phoenix-Protocol-Group/phoenix-contracts";
export const PHOENIX_COMMIT = "aa9bfc000166e3ccdc30281b5181bbd8046fd35d";

export type Copy = "upstream" | "pawl";
export const COPIES: readonly Copy[] = ["upstream", "pawl"];

/** Phoenix pool error codes seen in this replay (contracts/pool/src/error.rs). */
export const PHOENIX_ERRORS: Record<number, string> = {
  300: "SpreadExceedsLimit (Phoenix's own spread limit)",
  333: "PawlShortTransfer (Pawl guard: less arrived than claimed)",
  334: "PawlPayoutMismatch (Pawl guard: payout did not match)",
};

export interface OutsideAccounts {
  admin: Keypair;
  honest: Keypair;
  sink: Keypair;
  attackers: Record<Copy, Keypair[]>;
}

const keyNames = (): string[] => [
  "ADMIN",
  "HONEST",
  "SINK",
  ...COPIES.flatMap((c) => Array.from({ length: 7 }, (_, i) => `ATTACKER_${c.toUpperCase()}_${i + 1}`)),
];

/** Outside keys live in .env.testnet next to the main ones, as PAWL_OUTSIDE_*_SECRET. */
export function loadOrCreateOutsideAccounts(create: boolean): OutsideAccounts {
  const text = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
  const env = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && m[1] && m[2] !== undefined) env.set(m[1], m[2]);
  }
  const added: string[] = [];
  for (const n of keyNames()) {
    const k = `PAWL_OUTSIDE_${n}_SECRET`;
    if (!env.has(k)) {
      if (!create) throw new Error(`.env.testnet is missing ${k}. Run \`npm run outside -- setup\`.`);
      const s = Keypair.random().secret();
      env.set(k, s);
      added.push(`${k}=${s}`);
    }
  }
  if (added.length > 0) {
    const head = text === "" ? "# TESTNET ONLY. Throwaway keys. Worthless, never use on mainnet.\n" : "";
    const sep = text === "" || text.endsWith("\n") ? "" : "\n";
    fs.writeFileSync(ENV_FILE, `${head}${text}${sep}# Outside proof (Phoenix pool copies), testnet only.\n${added.join("\n")}\n`, {
      mode: 0o600,
    });
  }
  const kp = (n: string): Keypair => Keypair.fromSecret(env.get(`PAWL_OUTSIDE_${n}_SECRET`) as string);
  return {
    admin: kp("ADMIN"),
    honest: kp("HONEST"),
    sink: kp("SINK"),
    attackers: {
      upstream: Array.from({ length: 7 }, (_, i) => kp(`ATTACKER_UPSTREAM_${i + 1}`)),
      pawl: Array.from({ length: 7 }, (_, i) => kp(`ATTACKER_PAWL_${i + 1}`)),
    },
  };
}

export interface OutsideDeployments {
  network: "testnet";
  createdAt: string;
  source: { repo: string; commit: string; license: string; example: string };
  wasm: Record<string, { sha256: string; uploadTx: string }>;
  contracts: {
    liar: { id: string; deployTx: string };
    xlm: { id: string };
    upstream: { id: string; deployTx: string; wasm: string };
    pawl: { id: string; deployTx: string; wasm: string };
  };
  pool: Record<string, number | string>;
  accounts: { admin: string; honest: string; sink: string; attackers: Record<Copy, string[]> };
  setupTxs: { label: string; hash: string }[];
}

export interface OutsideResult {
  copy: Copy;
  n: number;
  name: string;
  claim: string;
  hash: string;
  ledger: number;
  status: "SUCCEEDED" | "FAILED";
  /** Contract error code, if the pool refused with one. */
  errorCode?: number;
  errorName?: string;
  /** For a refusal without a contract code: the host's trap message (a panic in the pool's code). */
  trap?: string;
  /** XLM the swap returned (stroops), on success. */
  payout?: string;
  /** Change of the pool's real XLM balance in this transaction (stroops, negative = paid out). */
  poolXlmDelta: string;
  /** Change of the pool's real LIAR balance in this transaction (stroops). */
  poolLiarDelta: string;
  link: string;
}

export interface OutsideReplay {
  runAt: string;
  durationMs: number;
  rpcUrl: string;
  source: OutsideDeployments["source"];
  contracts: OutsideDeployments["contracts"];
  results: OutsideResult[];
  pools: Record<Copy, { xlmBefore: string; xlmAfter: string; liarBefore: string; liarAfter: string }>;
  summary: Record<Copy, { paid: number; refused: number; xlmLost: string; liarReceived: string }>;
  /** Set for the capped run: the pools' max_allowed_spread_bps and each swap's max_spread_bps. */
  spreadCapBps?: number;
}

export function saveJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

export function loadJson<T>(file: string, hint: string): T {
  if (!fs.existsSync(file)) throw new Error(`${path.relative(ROOT, file)} not found. ${hint}`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

// ---- ScVal helpers for Phoenix's types ------------------------------------

const sym = (s: string): xdr.ScVal => xdr.ScVal.scvSymbol(s);
export const i64 = (n: number): xdr.ScVal => nativeToScVal(n, { type: "i64" });
export const none = (): xdr.ScVal => xdr.ScVal.scvVoid();

/** A #[contracttype] struct: a map with symbol keys in sorted order. */
export function struct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  const keys = Object.keys(fields).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return xdr.ScVal.scvMap(keys.map((k) => new xdr.ScMapEntry({ key: sym(k), val: fields[k] as xdr.ScVal })));
}

/** Phoenix's swap(sender, offer_asset, offer_amount, ask_asset_min_amount, max_spread_bps, deadline, max_allowed_fee_bps). */
export function swapArgs(sender: string, offer: string, amount: bigint, maxSpreadBps = 10_000): xdr.ScVal[] {
  return [addr(sender), addr(offer), i128(amount), none(), i64(maxSpreadBps), none(), none()];
}

/** Contract ids compare as their 32 raw bytes (both are contract addresses). */
export function contractOrder(a: string, b: string): [string, string] {
  return Buffer.compare(Buffer.from(rawKey(a)), Buffer.from(rawKey(b))) < 0 ? [a, b] : [b, a];
}

// ---- Reading balances from transaction meta --------------------------------

/**
 * Change of `holder`'s balance entry in `tokenId` in this transaction. Works
 * for the LIAR coin (value is an i128) and for a Stellar Asset Contract
 * holding of a contract address (value is a map with `amount`).
 */
export function balanceDeltaFromMeta(meta: xdr.TransactionMeta, tokenId: string, holder: string): bigint {
  if (meta.type !== "v4" && meta.type !== "v3") return 0n;
  const ops = meta.type === "v4" ? meta.v4.operations : meta.v3.operations;
  const amount = (e: xdr.LedgerEntry): bigint | undefined => {
    if (e.data.type !== "contractData") return undefined;
    const cd = e.data.contractData;
    if (Address.fromScAddress(cd.contract).toString() !== tokenId) return undefined;
    const key = scValToNative(cd.key) as unknown;
    if (!Array.isArray(key) || key[0] !== "Balance" || String(key[1]) !== holder) return undefined;
    const v = scValToNative(cd.val) as unknown;
    if (typeof v === "bigint" || typeof v === "number") return BigInt(v);
    if (v && typeof v === "object" && "amount" in v) return BigInt((v as { amount: bigint }).amount);
    return undefined;
  };
  let before: bigint | undefined;
  let after: bigint | undefined;
  for (const op of ops) {
    for (const ch of op.changes) {
      if (ch.type === "ledgerEntryState") before ??= amount(ch.state);
      if (ch.type === "ledgerEntryUpdated") after = amount(ch.updated) ?? after;
      if (ch.type === "ledgerEntryCreated") {
        const v = amount(ch.created);
        if (v !== undefined) {
          before ??= 0n;
          after = v;
        }
      }
    }
  }
  return after === undefined ? 0n : after - (before ?? 0n);
}

// ---- Sending a swap the pool will refuse -------------------------------------

/**
 * Simulation of a refused call returns no footprint, so (as in doomed.ts)
 * the footprint comes from a swap that does succeed: an honest swap by the
 * honest account against the same pool, with the honest key replaced by the
 * attacker key. Extra keys the lie touches (the Misdirected sink) are added.
 * The auth entry is built directly, with source account credentials (the
 * attacker sends its own transaction): swap, and inside it the coin transfer.
 * The network then runs the real pool code, which refuses.
 */
export async function sendRefusedSwap(i: {
  attacker: Keypair;
  honest: string;
  poolId: string;
  liarId: string;
  sink: string;
  claim: bigint;
  honestAmount: bigint;
  maxSpreadBps?: number;
}): Promise<TxOutcome> {
  const attackerPk = i.attacker.publicKey();
  const honestAcct = await server.getAccount(i.honest);
  const tmpl = new TransactionBuilder(honestAcct, { fee: INCLUSION_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(i.poolId).call("swap", ...swapArgs(i.honest, i.liarId, i.honestAmount, i.maxSpreadBps)))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tmpl);
  if (rpc.Api.isSimulationError(sim)) {
    throw new SimulationRefused(sim.error, parseContractErrorCode(sim.error), sim.latestLedger);
  }
  const data = xdr.SorobanTransactionData.fromXDR(
    substituteBytes(sim.transactionData.build().toXDR("raw"), [{ from: rawKey(i.honest), to: rawKey(attackerPk) }]),
  );
  const keyId = (k: xdr.LedgerKey): string => k.toXDR("base64");
  const rw = new Map(data.resources.footprint.readWrite.map((k) => [keyId(k), k]));
  const sinkBalance = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(i.liarId).toScAddress(),
      key: xdr.ScVal.scvVec([sym("Balance"), addr(i.sink)]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  rw.set(keyId(sinkBalance), sinkBalance);
  const ro = data.resources.footprint.readOnly.filter((k) => !rw.has(keyId(k)));
  const r = data.resources;
  const sorobanData = new SorobanDataBuilder()
    .setFootprint(ro, [...rw.values()])
    .setResources(Math.ceil(r.instructions * 1.5), r.diskReadBytes + 2_000, r.writeBytes + 2_000)
    .setResourceFee(BigInt(sim.minResourceFee) * 3n)
    .build();

  const args = swapArgs(attackerPk, i.liarId, i.claim, i.maxSpreadBps);
  const fn = (contract: string, name: string, a: xdr.ScVal[]): xdr.SorobanAuthorizedFunction =>
    xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: name, args: a }),
    );
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: fn(i.poolId, "swap", args),
      subInvocations: [
        new xdr.SorobanAuthorizedInvocation({
          function: fn(i.liarId, "transfer", [addr(attackerPk), addr(i.poolId), i128(i.claim)]),
          subInvocations: [],
        }),
      ],
    }),
  });
  const op = Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(i.poolId).toScAddress(), functionName: "swap", args }),
    ),
    auth: [auth],
  });
  const account = await server.getAccount(attackerPk);
  const tx = new TransactionBuilder(account, { fee: INCLUSION_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(op)
    .setSorobanData(sorobanData)
    .setTimeout(120)
    .build();
  tx.sign(i.attacker);
  return sendAndPoll(tx);
}

/** The "VM call trapped: ..." message of a failed transaction, from its diagnostic events. */
export function trapFromFailed(res: rpc.Api.GetFailedTransactionResponse): string | undefined {
  for (const ev of res.diagnosticEventsXdr ?? []) {
    const body = ev.event.body;
    if (body.type !== "v0") continue;
    try {
      const data = scValToNative(body.v0.data) as unknown;
      if (Array.isArray(data) && typeof data[0] === "string" && data[0].startsWith("VM call trapped:")) return data[0];
    } catch {
      // not a value we can read
    }
  }
  return undefined;
}
