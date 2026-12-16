/**
 * Thin helpers over @stellar/stellar-sdk for testnet: simulate, sign
 * (including auth entries for a second signer), submit, poll, deploy.
 */
import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  hash,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import { FRIENDBOT_URL, NETWORK_PASSPHRASE, RPC_URL } from "./config.ts";

export const server = new rpc.Server(RPC_URL);

/** Refuses to continue unless the RPC reports the testnet passphrase. */
export async function assertTestnet(): Promise<void> {
  const net = await server.getNetwork();
  if (net.passphrase !== NETWORK_PASSPHRASE) {
    throw new Error(
      `Refusing to run: RPC ${RPC_URL} reports network "${net.passphrase}", not Stellar testnet.`,
    );
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Contract id of native XLM's Stellar Asset Contract on testnet. */
export function nativeAssetContractId(): string {
  return Asset.native().contractId(NETWORK_PASSPHRASE);
}

export interface TxOutcome {
  hash: string;
  status: "SUCCESS" | "FAILED";
  ledger: number;
  /** Decoded return value on success. */
  returnValue?: unknown;
  /** Contract error code if the failure was a contract error, e.g. 100. */
  contractErrorCode?: number;
  feeCharged?: string;
  envelopeXdr: string;
}

/** A transaction that simulation refused. Nothing was submitted, there is no hash. */
export class SimulationRefused extends Error {
  constructor(
    readonly simError: string,
    readonly contractErrorCode: number | undefined,
    readonly latestLedger: number,
  ) {
    super(`simulation refused: ${simError.split("\n")[0]}`);
  }
}

/** Extracts N from "Error(Contract, #N)" in an RPC error string or event dump. */
export function parseContractErrorCode(text: string): number | undefined {
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  return m && m[1] ? Number(m[1]) : undefined;
}

export async function friendbot(publicKey: string): Promise<"funded" | "already"> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(`${FRIENDBOT_URL}/?addr=${encodeURIComponent(publicKey)}`);
    if (res.ok) return "funded";
    const body = await res.text();
    if (body.includes("createAccountAlreadyExist") || body.includes("already funded")) return "already";
    if (attempt === 4) throw new Error(`Friendbot failed for ${publicKey}: ${res.status} ${body.slice(0, 200)}`);
    await sleep(1500 * attempt);
  }
  return "funded";
}

export async function accountExists(publicKey: string): Promise<boolean> {
  try {
    await server.getAccount(publicKey);
    return true;
  } catch {
    return false;
  }
}

/** Build a one operation transaction from `source`. */
async function buildTx(source: Keypair, op: xdr.Operation, fee = BASE_FEE): Promise<Transaction> {
  const account = await server.getAccount(source.publicKey());
  return new TransactionBuilder(account, { fee, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(op)
    .setTimeout(120)
    .build();
}

/**
 * Signs every address credentialed auth entry in a simulation with the
 * matching keypair from `signers`. Entries for the source account itself use
 * source account credentials and need no separate signature.
 */
async function signAuthEntries(
  entries: xdr.SorobanAuthorizationEntry[],
  signers: Keypair[],
): Promise<xdr.SorobanAuthorizationEntry[]> {
  const { sequence } = await server.getLatestLedger();
  const validUntil = sequence + 100;
  return Promise.all(
    entries.map(async (entry) => {
      const scAddress = addressOfCredentials(entry.credentials);
      if (!scAddress) return entry;
      const addr = Address.fromScAddress(scAddress).toString();
      const kp = signers.find((k) => k.publicKey() === addr);
      if (!kp) throw new Error(`No signer available for auth entry of ${addr}`);
      return authorizeEntry(entry, kp, validUntil, NETWORK_PASSPHRASE);
    }),
  );
}

/** The address that must sign an auth entry, or undefined for source account credentials. */
function addressOfCredentials(c: xdr.SorobanCredentials): xdr.ScAddress | undefined {
  switch (c.type) {
    case "sorobanCredentialsAddress":
      return c.address.address;
    case "sorobanCredentialsAddressV2":
      return c.addressV2.address;
    case "sorobanCredentialsAddressWithDelegates":
      throw new Error("delegated auth entries are not used by this demo");
    default:
      return undefined;
  }
}

export interface SubmitOptions {
  /** Extra keypairs that must authorize the call (other than the source). */
  signers?: Keypair[];
}

/**
 * Simulates, signs and submits a single host function operation. Throws
 * SimulationRefused if simulation fails (nothing is sent in that case).
 */
export async function submitOp(source: Keypair, op: xdr.Operation, opts: SubmitOptions = {}): Promise<TxOutcome> {
  let tx = await buildTx(source, op);
  let sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new SimulationRefused(sim.error, parseContractErrorCode(sim.error), sim.latestLedger);
  }
  const auth = sim.result?.auth ?? [];
  const needsSigning = auth.some((e) => addressOfCredentials(e.credentials) !== undefined);
  if (needsSigning) {
    const signed = await signAuthEntries(auth, opts.signers ?? []);
    if (op.body.type !== "invokeHostFunction") throw new Error("auth signing needs an invokeHostFunction op");
    const signedOp = Operation.invokeHostFunction({ func: op.body.invokeHostFunctionOp.hostFunction, auth: signed });
    tx = await buildTx(source, signedOp);
    sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new SimulationRefused(sim.error, parseContractErrorCode(sim.error), sim.latestLedger);
    }
  }
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(source);
  return sendAndPoll(prepared);
}

export async function invoke(
  source: Keypair,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  opts: SubmitOptions = {},
): Promise<TxOutcome> {
  return submitOp(source, new Contract(contractId).call(method, ...args), opts);
}

/** Read only call through simulation. Nothing is submitted. */
export async function read(contractId: string, method: string, args: xdr.ScVal[], source: string): Promise<unknown> {
  const account = await server.getAccount(source);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new SimulationRefused(sim.error, parseContractErrorCode(sim.error), sim.latestLedger);
  }
  const retval = sim.result?.retval;
  return retval ? scValToNative(retval) : undefined;
}

/** Sends a signed transaction and polls until it is in a ledger. */
export async function sendAndPoll(tx: Transaction): Promise<TxOutcome> {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
    const detail = sent.errorResult ? sent.errorResult.result.type : sent.status;
    throw new Error(`sendTransaction rejected ${sent.hash}: ${detail}`);
  }
  return pollOutcome(sent.hash, tx.toXDR());
}

export async function pollOutcome(txHash: string, envelopeXdr: string): Promise<TxOutcome> {
  const res = await server.pollTransaction(txHash, {
    attempts: 60,
    sleepStrategy: () => 1000,
  });
  if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
    return {
      hash: txHash,
      status: "SUCCESS",
      ledger: res.ledger,
      returnValue: res.returnValue ? scValToNative(res.returnValue) : undefined,
      feeCharged: res.resultXdr.feeCharged.toString(),
      envelopeXdr,
    };
  }
  if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
    return {
      hash: txHash,
      status: "FAILED",
      ledger: res.ledger,
      contractErrorCode: contractErrorFromFailed(res),
      feeCharged: res.resultXdr.feeCharged.toString(),
      envelopeXdr,
    };
  }
  throw new Error(`Transaction ${txHash} not found after polling (status ${res.status})`);
}

/**
 * Finds the contract error code of a failed transaction in its diagnostic
 * events, when the RPC returns them.
 */
export function contractErrorFromFailed(res: rpc.Api.GetFailedTransactionResponse): number | undefined {
  const events = res.diagnosticEventsXdr ?? [];
  for (const ev of events) {
    const code = contractErrorFromEvent(ev);
    if (code !== undefined) return code;
  }
  return undefined;
}

function contractErrorFromEvent(ev: xdr.DiagnosticEvent): number | undefined {
  const body = ev.event.body;
  if (body.type !== "v0") return undefined;
  for (const t of body.v0.topics) {
    const code = contractErrorFromScVal(t);
    if (code !== undefined) return code;
  }
  return contractErrorFromScVal(body.v0.data);
}

function contractErrorFromScVal(v: xdr.ScVal): number | undefined {
  if (v.type === "scvError" && v.error.type === "sceContract") return v.error.contractCode;
  if (v.type === "scvVec") {
    for (const inner of v.vec ?? []) {
      const c = contractErrorFromScVal(inner);
      if (c !== undefined) return c;
    }
  }
  return undefined;
}

/** Uploads WASM bytes. Returns the WASM hash (hex). */
export async function uploadWasm(source: Keypair, wasm: Buffer): Promise<{ wasmHash: string; outcome: TxOutcome }> {
  const op = Operation.uploadContractWasm({ wasm });
  const outcome = await submitOp(source, op);
  const wasmHash = Buffer.from(hash(wasm)).toString("hex");
  return { wasmHash, outcome };
}

/** Deploys a contract from an uploaded WASM hash, running its constructor. */
export async function deployContract(
  source: Keypair,
  wasmHash: string,
  constructorArgs: xdr.ScVal[],
): Promise<{ contractId: string; outcome: TxOutcome }> {
  const op = Operation.createCustomContract({
    address: Address.fromString(source.publicKey()),
    wasmHash: Buffer.from(wasmHash, "hex"),
    salt: Buffer.from(Keypair.random().rawPublicKey()),
    constructorArgs,
  });
  const outcome = await submitOp(source, op);
  const id = outcome.returnValue;
  if (typeof id !== "string") throw new Error(`Deploy returned no contract id (tx ${outcome.hash})`);
  return { contractId: id, outcome };
}

/** Ensures the native XLM asset contract exists on testnet (it normally does). */
export async function ensureNativeAssetContract(source: Keypair): Promise<string> {
  const id = nativeAssetContractId();
  try {
    await server.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance());
    return id;
  } catch {
    await submitOp(source, Operation.createStellarAssetContract({ asset: Asset.native() }));
    return id;
  }
}
