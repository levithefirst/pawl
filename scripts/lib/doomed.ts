/**
 * Submitting a swap the Pawl pool will refuse, so the refusal has an on
 * chain transaction hash.
 *
 * Simulation of a refused call fails, so the RPC returns no footprint, no
 * resource numbers and no auth entry, and the SDK will not assemble the
 * transaction. We build those ourselves from two simulations that do succeed:
 *
 *  A. The SAME attacker, SAME arguments, against the plain pool. It succeeds
 *     (the plain pool trusts the claim) and touches every ledger entry the
 *     lie itself touches (mode, balances, the Misdirected sink). Its auth
 *     entry is the right shape: pool.swap calling liar.transfer.
 *  B. An honest swap by the honest account against the Pawl pool. It touches
 *     every entry the guard reads (the pool's own balances).
 *
 * Both are rewritten with plain 32 byte substitutions: plain pool id to Pawl
 * pool id, plain WASM hash to Pawl WASM hash (in A), honest account key to
 * attacker key (in B). The union of both footprints is declared, with spare
 * resources, and the transaction is signed and sent as is. The network then
 * runs it for real and it fails inside the contract with the guard's error.
 *
 * Nothing about the transaction is faked: the network executes the Pawl
 * pool's code and records the failure. We only supply the footprint the
 * simulator would not.
 */
import {
  Address,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE } from "./config.ts";
import { INCLUSION_FEE, SimulationRefused, parseContractErrorCode, sendAndPoll, server, type TxOutcome } from "./chain.ts";

export interface Substitution {
  from: Uint8Array;
  to: Uint8Array;
}

export const rawKey = (strkey: string): Uint8Array => Address.fromString(strkey).toBuffer();
export const rawHex = (hex: string): Uint8Array => Buffer.from(hex, "hex");

/** Replaces every occurrence of each 32 byte `from` with `to` in `bytes`. */
export function substituteBytes(bytes: Uint8Array, subs: Substitution[]): Uint8Array {
  const out = Buffer.from(bytes);
  for (const { from, to } of subs) {
    if (from.length !== 32 || to.length !== 32) throw new Error("substitutions must be 32 bytes");
    const needle = Buffer.from(from);
    let i = out.indexOf(needle);
    while (i !== -1) {
      Buffer.from(to).copy(out, i);
      i = out.indexOf(needle, i + 32);
    }
  }
  return out;
}

function rewrite<T extends { toXDR(format: "raw"): Uint8Array }>(
  value: T,
  decode: (raw: Uint8Array) => T,
  subs: Substitution[],
): T {
  return decode(substituteBytes(value.toXDR("raw"), subs));
}

async function simulateCall(
  source: string,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const account = await server.getAccount(source);
  const tx = new TransactionBuilder(account, { fee: INCLUSION_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new SimulationRefused(sim.error, parseContractErrorCode(sim.error), sim.latestLedger);
  }
  if (rpc.Api.isSimulationRestore(sim)) throw new Error("ledger entries need restoring; run npm run reset");
  return sim;
}

const keyId = (k: xdr.LedgerKey): string => Buffer.from(k.toXDR("raw")).toString("base64");

/** Union of footprints: an entry written by either side is read write. */
function unionFootprint(parts: xdr.SorobanTransactionData[]): { ro: xdr.LedgerKey[]; rw: xdr.LedgerKey[] } {
  const rw = new Map<string, xdr.LedgerKey>();
  const ro = new Map<string, xdr.LedgerKey>();
  for (const p of parts) for (const k of p.resources.footprint.readWrite) rw.set(keyId(k), k);
  for (const p of parts) {
    for (const k of p.resources.footprint.readOnly) if (!rw.has(keyId(k))) ro.set(keyId(k), k);
  }
  return { ro: [...ro.values()], rw: [...rw.values()] };
}

export interface DoomedPlan {
  /** Host function and auth entry for the Pawl swap. */
  op: xdr.Operation;
  sorobanData: xdr.SorobanTransactionData;
}

export interface DoomedInputs {
  attacker: Keypair;
  honest: string;
  liarId: string;
  plainId: string;
  pawlId: string;
  plainWasmHash: string;
  pawlWasmHash: string;
  /** Arguments of swap(user, coin_in, amount_in, min_out), attacker as user. */
  args: xdr.ScVal[];
  /** Same call shape, for the honest template (honest as user, an amount it holds). */
  honestArgs: xdr.ScVal[];
}

/** Prepares the footprint, resources and auth of a Pawl swap that simulation refuses. */
export async function planDoomedSwap(i: DoomedInputs): Promise<DoomedPlan> {
  const attackerPk = i.attacker.publicKey();
  const [simA, simB] = await Promise.all([
    simulateCall(attackerPk, i.plainId, "swap", i.args),
    simulateCall(i.honest, i.pawlId, "swap", i.honestArgs),
  ]);

  const toPawl: Substitution[] = [
    { from: rawKey(i.plainId), to: rawKey(i.pawlId) },
    { from: rawHex(i.plainWasmHash), to: rawHex(i.pawlWasmHash) },
  ];
  const toAttacker: Substitution[] = [{ from: rawKey(i.honest), to: rawKey(attackerPk) }];

  const dataA = rewrite(simA.transactionData.build(), (b) => xdr.SorobanTransactionData.fromXDR(b), toPawl);
  const dataB = rewrite(simB.transactionData.build(), (b) => xdr.SorobanTransactionData.fromXDR(b), toAttacker);
  const auth = (simA.result?.auth ?? []).map((e) =>
    rewrite(e, (b) => xdr.SorobanAuthorizationEntry.fromXDR(b), toPawl),
  );

  const { ro, rw } = unionFootprint([dataA, dataB]);
  const rA = dataA.resources;
  const rB = dataB.resources;
  // Spare room: the refused path runs less code than an honest swap, but we
  // would rather overpay a little testnet XLM than fail for lack of budget.
  const instructions = Math.ceil(Math.max(rA.instructions, rB.instructions) * 1.5);
  const diskReadBytes = rA.diskReadBytes + rB.diskReadBytes + 2_000;
  const writeBytes = rA.writeBytes + rB.writeBytes + 2_000;
  const resourceFee = (BigInt(simA.minResourceFee) + BigInt(simB.minResourceFee)) * 2n;

  const sorobanData = new SorobanDataBuilder()
    .setFootprint(ro, rw)
    .setResources(instructions, diskReadBytes, writeBytes)
    .setResourceFee(resourceFee)
    .build();

  const op = Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(i.pawlId).toScAddress(),
        functionName: "swap",
        args: i.args,
      }),
    ),
    auth,
  });
  return { op, sorobanData };
}

/** Signs and sends a planned doomed swap. Returns the on chain outcome. */
export async function submitDoomed(
  source: Keypair,
  plan: DoomedPlan,
  onSent?: (hash: string) => void,
): Promise<TxOutcome> {
  const account = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(account, { fee: INCLUSION_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(plan.op)
    .setSorobanData(plan.sorobanData)
    .setTimeout(120)
    .build();
  tx.sign(source);
  return sendAndPoll(tx, onSent);
}
