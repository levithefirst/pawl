/**
 * The replay: the seven attacks against both pools, as real testnet
 * transactions. Used by `npm run replay` and by the live demo server.
 *
 * Plain pool: attacks 1 to 4 and 7 are sent together, then 5, then 6 (the
 * sweep is sized to take what is left, so it must land last).
 * Pawl pool: all seven are sent at once. Simulation refuses them, so each is
 * submitted with a footprint built by doomed.ts and fails ON CHAIN with the
 * guard's error, which gives every refusal a transaction hash.
 *
 * Known limit, separate from the seven attacks and the Proof Line: at the
 * same time, a LIAR holder in FullLiar mode (its balance() lies too) swaps
 * against a second copy of the Pawl pool. It gets through, as documented.
 */
import type { Keypair } from "@stellar/stellar-sdk";
import { EXPLORER_TX, NETWORK_PASSPHRASE, ONE, RPC_URL } from "./config.ts";
import { SimulationRefused, assertTestnet, invoke, server, type TxOutcome } from "./chain.ts";
import { loadDeployments, type Deployments } from "./deployments.ts";
import { loadAccounts, type Accounts, type PoolKind } from "./keys.ts";
import { ATTACKS, type Attack } from "./plan.ts";
import { addr, i128 } from "./scval.ts";
import { planDoomedSwap, submitDoomed, type DoomedPlan } from "./doomed.ts";
import { atSeed, readPool, type PoolState } from "./pools.ts";
import { phantomDeltaFromMeta, poolReservesFromMeta, tokenBalanceDeltaFromMeta } from "./meta.ts";
import { ERROR_NAMES, percentLost, proofLine, tallyPawl } from "./summary.ts";

export interface AttackResult {
  n: number;
  name: string;
  description: string;
  mode: string;
  pool: PoolKind;
  account: string;
  claimed: string;
  hash: string;
  link: string;
  ledger: number;
  status: "SUCCEEDED" | "FAILED";
  errorCode?: number;
  errorName?: string;
  /** XLM paid to the attacker, in stroops. */
  payout?: string;
  /** LIAR that really reached the pool, from the tx's ledger changes (plain pool rows only). */
  liarReceived?: string;
  /** Booked XLM reserve of this pool just before and after this transaction, in stroops. */
  reserveXlmBefore: string;
  reserveXlmAfter: string;
  /** Where the reserve numbers come from. */
  reserveSource: "tx-meta" | "reads-before-and-after-run";
  feeCharged?: string;
}

/**
 * The known limit run: a coin whose balance() lies in step with its
 * transfer() against a copy of the Pawl pool. Not one of the seven attacks,
 * and not counted in the Proof Line.
 */
export interface KnownLimitResult {
  name: string;
  description: string;
  mode: "FullLiar";
  /** The second copy of pool_pawl, used only for this run. */
  poolId: string;
  account: string;
  claimed: string;
  hash: string;
  link: string;
  ledger: number;
  status: "SUCCEEDED" | "FAILED";
  errorCode?: number;
  /** XLM the fooled Pawl copy paid out, in stroops. */
  payout?: string;
  /** LIAR that really reached the pool (its real balance), from the tx's ledger changes. */
  liarReallyReceived?: string;
  /** LIAR that balance() now reports for the pool but that never arrived, from the tx's ledger changes. */
  liarReportedOnly?: string;
}

export interface PoolSnapshotJson {
  reserveLiar: string;
  reserveXlm: string;
  realLiar: string;
  realXlm: string;
  ledger: number;
}

export interface ReplayResults {
  kind: "pawl-replay";
  version: 1;
  network: "testnet";
  networkPassphrase: string;
  rpcUrl: string;
  runAt: string;
  durationMs: number;
  contracts: Deployments["contracts"];
  pools: Record<PoolKind, { before: PoolSnapshotJson; after: PoolSnapshotJson }>;
  attacks: AttackResult[];
  /** The known limit run (absent in runs recorded before it existed). */
  knownLimit?: KnownLimitResult;
  summary: {
    plainXlmStart: string;
    plainXlmEnd: string;
    plainPercentLost: string;
    pawlRefused: number;
    pawlDrained: number;
    pawlAttempts: number;
    proofLine: string;
  };
}

export type ProgressEvent =
  | { type: "stage"; message: string }
  | { type: "sent"; pool: PoolKind; n: number; hash: string }
  | { type: "result"; result: AttackResult }
  | { type: "limit"; result: KnownLimitResult }
  | { type: "done"; results: ReplayResults };

export class NeedsReset extends Error {
  constructor() {
    super("Pools are not at their starting reserves. Run `npm run reset` first.");
  }
}

const snap = (s: PoolState): PoolSnapshotJson => ({
  reserveLiar: s.reserveLiar.toString(),
  reserveXlm: s.reserveXlm.toString(),
  realLiar: s.realLiar.toString(),
  realXlm: s.realXlm.toString(),
  ledger: s.ledger,
});

function swapArgs(d: Deployments, user: string, claim: bigint) {
  return [addr(user), addr(d.contracts.liar.id), i128(claim), i128(0n)];
}

function base(a: Attack, pool: PoolKind, kp: Keypair, o: TxOutcome) {
  return {
    n: a.n,
    name: a.name,
    description: a.description,
    mode: a.mode,
    pool,
    account: kp.publicKey(),
    claimed: a.claim.toString(),
    hash: o.hash,
    link: `${EXPLORER_TX}${o.hash}`,
    ledger: o.ledger,
    status: o.status === "SUCCESS" ? ("SUCCEEDED" as const) : ("FAILED" as const),
    ...(o.contractErrorCode !== undefined
      ? { errorCode: o.contractErrorCode, errorName: ERROR_NAMES[o.contractErrorCode] ?? "unknown" }
      : {}),
    ...(o.feeCharged ? { feeCharged: o.feeCharged } : {}),
  };
}

/**
 * Reads, from this transaction's own ledger changes, the pool's booked XLM
 * reserve before and after, and how much LIAR really reached the pool.
 */
async function effectsOf(
  hash: string,
  poolId: string,
  liarId: string,
): Promise<{ before: bigint; after: bigint; liarReceived: bigint } | undefined> {
  const res = await server.getTransaction(hash);
  if (res.status !== "SUCCESS") return undefined;
  const r = poolReservesFromMeta(res.resultMetaXdr, poolId);
  if (!r) return undefined;
  return { before: r.before.b, after: r.after.b, liarReceived: tokenBalanceDeltaFromMeta(res.resultMetaXdr, liarId, poolId) };
}

export async function runReplay(
  emit: (e: ProgressEvent) => void = () => {},
  ctx: { d?: Deployments; a?: Accounts } = {},
): Promise<ReplayResults> {
  const started = Date.now();
  await assertTestnet();
  const d = ctx.d ?? loadDeployments();
  const a = ctx.a ?? loadAccounts();
  if (a.admin.publicKey() !== d.accounts.admin) {
    throw new Error("Keys in .env.testnet do not match data/deployments.json. Run `npm run setup`.");
  }

  emit({ type: "stage", message: "Reading both pools" });
  const [plainBefore, pawlBefore, limitBefore] = await Promise.all([
    readPool(d, d.contracts.plain.id),
    readPool(d, d.contracts.pawl.id),
    readPool(d, d.contracts.pawlLimit.id),
  ]);
  if (!atSeed(plainBefore) || !atSeed(pawlBefore) || !atSeed(limitBefore)) throw new NeedsReset();

  // Build the Pawl transactions first, while the plain pool is still at
  // its starting reserves (the templates simulate against it).
  emit({ type: "stage", message: `Preparing the ${ATTACKS.length} transactions for the Pawl pool` });
  const plans: DoomedPlan[] = await Promise.all(
    ATTACKS.map((atk, i) => {
      const kp = a.attackers.pawl[i] as Keypair;
      return planDoomedSwap({
        attacker: kp,
        honest: a.honest.publicKey(),
        liarId: d.contracts.liar.id,
        plainId: d.contracts.plain.id,
        pawlId: d.contracts.pawl.id,
        plainWasmHash: d.wasm.pool_plain.hash,
        pawlWasmHash: d.wasm.pool_pawl.hash,
        args: swapArgs(d, kp.publicKey(), atk.claim),
        honestArgs: swapArgs(d, a.honest.publicKey(), 100n * ONE),
      });
    }),
  );

  emit({ type: "stage", message: "Sending attacks" });
  const results: AttackResult[] = [];
  const pawlRaw: { atk: Attack; kp: Keypair; o: TxOutcome }[] = [];

  const pawlJobs = ATTACKS.map(async (atk, i) => {
    const kp = a.attackers.pawl[i] as Keypair;
    const o = await submitDoomed(kp, plans[i] as DoomedPlan, (hash) =>
      emit({ type: "sent", pool: "pawl", n: atk.n, hash }),
    );
    pawlRaw.push({ atk, kp, o });
    // Reserve numbers for Pawl rows are filled in after the run (see below);
    // emit the on chain result now so the page can update.
    emit({
      type: "result",
      result: {
        ...base(atk, "pawl", kp, o),
        reserveXlmBefore: pawlBefore.reserveXlm.toString(),
        reserveXlmAfter: "pending",
        reserveSource: "reads-before-and-after-run",
      },
    });
  });

  const plainWave = async (wave: 1 | 2 | 3): Promise<void> => {
    await Promise.all(
      ATTACKS.filter((x) => x.wave === wave).map(async (atk) => {
        const kp = a.attackers.plain[atk.n - 1] as Keypair;
        let o: TxOutcome;
        try {
          o = await invoke(kp, d.contracts.plain.id, "swap", swapArgs(d, kp.publicKey(), atk.claim), {
            onSent: (hash) => emit({ type: "sent", pool: "plain", n: atk.n, hash }),
          });
        } catch (e) {
          if (e instanceof SimulationRefused) {
            throw new Error(`Plain pool attack ${atk.n} was refused in simulation (${e.simError.split("\n")[0]})`);
          }
          throw e;
        }
        const r = await effectsOf(o.hash, d.contracts.plain.id, d.contracts.liar.id);
        const row: AttackResult = {
          ...base(atk, "plain", kp, o),
          ...(o.status === "SUCCESS" && typeof o.returnValue === "bigint" ? { payout: o.returnValue.toString() } : {}),
          ...(r ? { liarReceived: r.liarReceived.toString() } : {}),
          reserveXlmBefore: r ? r.before.toString() : "unknown",
          reserveXlmAfter: r ? r.after.toString() : "unknown",
          reserveSource: "tx-meta",
        };
        results.push(row);
        emit({ type: "result", result: row });
      }),
    );
  };

  let knownLimit: KnownLimitResult | undefined;
  const limitJob = (async () => {
    const claim = 100n * ONE;
    const o = await invoke(a.limit, d.contracts.pawlLimit.id, "swap", swapArgs(d, a.limit.publicKey(), claim), {
      onSent: (hash) => emit({ type: "stage", message: `Known limit: sent the FullLiar swap ${hash}` }),
    });
    const res = o.status === "SUCCESS" ? await server.getTransaction(o.hash) : undefined;
    const meta = res && res.status === "SUCCESS" ? res.resultMetaXdr : undefined;
    knownLimit = {
      name: "Known limit: a coin that lies in balance() too",
      description:
        "claims 100 LIAR, moves none, and its balance() reports the 100 as arrived; sent to a second copy of the Pawl pool",
      mode: "FullLiar",
      poolId: d.contracts.pawlLimit.id,
      account: a.limit.publicKey(),
      claimed: claim.toString(),
      hash: o.hash,
      link: `${EXPLORER_TX}${o.hash}`,
      ledger: o.ledger,
      status: o.status === "SUCCESS" ? "SUCCEEDED" : "FAILED",
      ...(o.contractErrorCode !== undefined ? { errorCode: o.contractErrorCode } : {}),
      ...(o.status === "SUCCESS" && typeof o.returnValue === "bigint" ? { payout: o.returnValue.toString() } : {}),
      ...(meta
        ? {
            liarReallyReceived: tokenBalanceDeltaFromMeta(meta, d.contracts.liar.id, d.contracts.pawlLimit.id).toString(),
            liarReportedOnly: phantomDeltaFromMeta(meta, d.contracts.liar.id, d.contracts.pawlLimit.id).toString(),
          }
        : {}),
    };
    emit({ type: "limit", result: knownLimit });
  })();

  const plainJob = (async () => {
    await plainWave(1);
    await plainWave(2);
    await plainWave(3);
  })();

  await Promise.all([plainJob, ...pawlJobs, limitJob]);

  emit({ type: "stage", message: "Reading both pools after the run" });
  const [plainAfter, pawlAfter] = await Promise.all([readPool(d, d.contracts.plain.id), readPool(d, d.contracts.pawl.id)]);

  for (const { atk, kp, o } of pawlRaw) {
    // Failed transactions change no state, so the reserve before and after
    // each one is the reserve read before and after the whole run, as long
    // as the pool did not change. If any Pawl attack succeeded, it shows here.
    results.push({
      ...base(atk, "pawl", kp, o),
      reserveXlmBefore: pawlBefore.reserveXlm.toString(),
      reserveXlmAfter:
        o.status === "FAILED" && pawlAfter.reserveXlm === pawlBefore.reserveXlm
          ? pawlAfter.reserveXlm.toString()
          : "changed during run, see pools.after",
      reserveSource: "reads-before-and-after-run",
    });
  }

  const order = (r: AttackResult): number => (r.pool === "plain" ? 0 : 100) + r.n;
  results.sort((x, y) => order(x) - order(y));

  const tally = tallyPawl(results.filter((r) => r.pool === "pawl"));
  const lost = percentLost(plainBefore.realXlm, plainAfter.realXlm);
  const out: ReplayResults = {
    kind: "pawl-replay",
    version: 1,
    network: "testnet",
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    runAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    contracts: d.contracts,
    pools: {
      plain: { before: snap(plainBefore), after: snap(plainAfter) },
      pawl: { before: snap(pawlBefore), after: snap(pawlAfter) },
    },
    attacks: results,
    ...(knownLimit ? { knownLimit } : {}),
    summary: {
      plainXlmStart: plainBefore.realXlm.toString(),
      plainXlmEnd: plainAfter.realXlm.toString(),
      plainPercentLost: lost,
      pawlRefused: tally.refused,
      pawlDrained: tally.drained,
      pawlAttempts: tally.attempts,
      proofLine: proofLine(ATTACKS.length, lost, tally),
    },
  };
  emit({ type: "done", results: out });
  return out;
}
