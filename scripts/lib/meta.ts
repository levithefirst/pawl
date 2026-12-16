/**
 * Reads a pool's booked reserves straight out of a transaction's ledger
 * entry changes, so each swap reports its own before and after values even
 * when several land in the same ledger.
 */
import { Address, scValToNative, type xdr } from "@stellar/stellar-sdk";

export interface Reserves {
  a: bigint;
  b: bigint;
}

function reservesInInstance(entry: xdr.LedgerEntry, poolId: string): Reserves | undefined {
  if (entry.data.type !== "contractData") return undefined;
  const cd = entry.data.contractData;
  if (Address.fromScAddress(cd.contract).toString() !== poolId) return undefined;
  if (cd.key.type !== "scvLedgerKeyContractInstance" || cd.val.type !== "scvContractInstance") return undefined;
  for (const kv of cd.val.instance.storage ?? []) {
    const key = scValToNative(kv.key) as unknown;
    if (Array.isArray(key) && key[0] === "Reserves") {
      const r = scValToNative(kv.val) as { a: bigint; b: bigint };
      return { a: BigInt(r.a), b: BigInt(r.b) };
    }
  }
  return undefined;
}

/** Reserves of `poolId` just before and just after this transaction, if it changed them. */
export function poolReservesFromMeta(
  meta: xdr.TransactionMeta,
  poolId: string,
): { before: Reserves; after: Reserves } | undefined {
  if (meta.type !== "v4" && meta.type !== "v3") return undefined;
  const ops = meta.type === "v4" ? meta.v4.operations : meta.v3.operations;
  let before: Reserves | undefined;
  let after: Reserves | undefined;
  for (const op of ops) {
    for (const ch of op.changes) {
      if (ch.type === "ledgerEntryState") before ??= reservesInInstance(ch.state, poolId);
      if (ch.type === "ledgerEntryUpdated") after = reservesInInstance(ch.updated, poolId) ?? after;
    }
  }
  return before && after ? { before, after } : undefined;
}

/**
 * How much `holder`'s balance entry in `tokenId` changed in this transaction
 * (liar_token stores balances under the key ["Balance", holder]). No change
 * means 0. Used to show what really reached the pool.
 */
export function tokenBalanceDeltaFromMeta(meta: xdr.TransactionMeta, tokenId: string, holder: string): bigint {
  return keyedDeltaFromMeta(meta, tokenId, holder, "Balance");
}

/**
 * How much the LIAR coin's FullLiar inflation for `holder` (its `Phantom`
 * storage key, which `balance()` adds to the real balance) changed in this
 * transaction. This is LIAR that `balance()` reports but that never arrived.
 */
export function phantomDeltaFromMeta(meta: xdr.TransactionMeta, tokenId: string, holder: string): bigint {
  return keyedDeltaFromMeta(meta, tokenId, holder, "Phantom");
}

function keyedDeltaFromMeta(meta: xdr.TransactionMeta, tokenId: string, holder: string, keyName: string): bigint {
  if (meta.type !== "v4" && meta.type !== "v3") return 0n;
  const ops = meta.type === "v4" ? meta.v4.operations : meta.v3.operations;
  const match = (e: xdr.LedgerEntry): bigint | undefined => {
    if (e.data.type !== "contractData") return undefined;
    const cd = e.data.contractData;
    if (Address.fromScAddress(cd.contract).toString() !== tokenId) return undefined;
    const key = scValToNative(cd.key) as unknown;
    if (!Array.isArray(key) || key[0] !== keyName || String(key[1]) !== holder) return undefined;
    return BigInt(scValToNative(cd.val) as bigint);
  };
  let before: bigint | undefined;
  let after: bigint | undefined;
  for (const op of ops) {
    for (const ch of op.changes) {
      if (ch.type === "ledgerEntryState") before ??= match(ch.state);
      if (ch.type === "ledgerEntryUpdated") after = match(ch.updated) ?? after;
      if (ch.type === "ledgerEntryCreated") {
        const v = match(ch.created);
        if (v !== undefined) {
          before ??= 0n;
          after = v;
        }
      }
    }
  }
  return after === undefined ? 0n : after - (before ?? 0n);
}
