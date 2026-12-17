/** Reads pool state and re-seeds pools. Shared by replay, reset and the demo server. */
import type { Keypair } from "@stellar/stellar-sdk";
import { SEED } from "./config.ts";
import { invoke, payXlm, read, server, type TxOutcome } from "./chain.ts";
import type { Deployments } from "./deployments.ts";
import type { Accounts } from "./keys.ts";
import { ATTACKS } from "./plan.ts";
import { addr, i128 } from "./scval.ts";

export interface PoolState {
  /** Booked reserves (what the pool's books say). */
  reserveLiar: bigint;
  reserveXlm: bigint;
  /** What the pool really holds. */
  realLiar: bigint;
  realXlm: bigint;
  ledger: number;
}

export async function readPool(d: Deployments, poolId: string): Promise<PoolState> {
  const src = d.accounts.admin;
  const [reserves, realLiar, realXlm, latest] = await Promise.all([
    read(poolId, "reserves", [], src) as Promise<{ a: bigint; b: bigint }>,
    read(d.contracts.liar.id, "real_balance", [addr(poolId)], src) as Promise<bigint>,
    read(d.contracts.xlm.id, "balance", [addr(poolId)], src) as Promise<bigint>,
    server.getLatestLedger(),
  ]);
  return {
    reserveLiar: BigInt(reserves.a),
    reserveXlm: BigInt(reserves.b),
    realLiar: BigInt(realLiar),
    realXlm: BigInt(realXlm),
    ledger: latest.sequence,
  };
}

export const atSeed = (s: PoolState): boolean =>
  s.reserveLiar === SEED && s.reserveXlm === SEED && s.realLiar === SEED && s.realXlm === SEED;

export interface ResetReport {
  txs: { label: string; hash: string }[];
  skipped: string[];
}

/**
 * Puts all three pools back at their starting reserves and tops up the LIAR the
 * attacker accounts need, so the replay or demo can run again. Each source
 * account sends at most one transaction per parallel round.
 */
export async function resetPools(d: Deployments, a: Accounts, log: (s: string) => void = () => {}): Promise<ResetReport> {
  const txs: { label: string; hash: string }[] = [];
  const skipped: string[] = [];
  await refillAdmin(d, a, txs, log);
  const [plain, pawl, limitPool, limitReported] = await Promise.all([
    readPool(d, d.contracts.plain.id),
    readPool(d, d.contracts.pawl.id),
    readPool(d, d.contracts.pawlLimit.id),
    read(d.contracts.liar.id, "balance", [addr(d.contracts.pawlLimit.id)], d.accounts.admin) as Promise<bigint>,
  ]);

  const jobs: Promise<void>[] = [];
  const run = (label: string, p: Promise<TxOutcome>): void => {
    jobs.push(
      p.then((o) => {
        txs.push({ label, hash: o.hash });
        log(`  ${label}: ${o.status} ${o.hash}`);
      }),
    );
  };

  if (atSeed(plain)) skipped.push("pool_plain already at starting reserves");
  else run("reseed pool_plain", invoke(a.admin, d.contracts.plain.id, "reseed", [i128(SEED), i128(SEED)]));

  if (atSeed(pawl)) skipped.push("pool_pawl already at starting reserves");
  else
    run(
      "reseed pool_pawl",
      invoke(a.honest, d.contracts.pawl.id, "reseed", [i128(SEED), i128(SEED)], { signers: [a.admin] }),
    );

  // The known limit pool: a FullLiar swap left LIAR in its balance() that
  // never arrived, and reseed hands back what balance() reports. Clear that
  // first (admin only, a demo helper of the test coin), then reseed.
  const phantom = BigInt(limitReported) !== limitPool.realLiar;
  if (atSeed(limitPool) && !phantom) skipped.push("known limit pool already at starting reserves");
  else
    run(
      "reset known limit pool",
      (async () => {
        if (phantom) {
          const o = await invoke(a.limit, d.contracts.liar.id, "clear_phantom", [addr(d.contracts.pawlLimit.id)], {
            signers: [a.admin],
          });
          txs.push({ label: "clear FullLiar inflation of the known limit pool", hash: o.hash });
          log(`  clear FullLiar inflation of the known limit pool: ${o.status} ${o.hash}`);
        }
        return invoke(a.limit, d.contracts.pawlLimit.id, "reseed", [i128(SEED), i128(SEED)], { signers: [a.admin] });
      })(),
    );

  // Top up attacker LIAR where a previous run spent it.
  const topUps = (["plain", "pawl"] as const).flatMap((pool) =>
    ATTACKS.filter((x) => x.fundLiar > 0n).map((x) => ({ pool, attack: x, kp: a.attackers[pool][x.n - 1] as Keypair })),
  );
  const balances = await Promise.all(
    topUps.map((t) => read(d.contracts.liar.id, "real_balance", [addr(t.kp.publicKey())], d.accounts.admin)),
  );
  topUps.forEach((t, idx) => {
    const have = BigInt(balances[idx] as bigint);
    if (have < t.attack.fundLiar) {
      run(
        `top up LIAR for ${t.pool} attacker ${t.attack.n}`,
        invoke(t.kp, d.contracts.liar.id, "mint", [addr(t.kp.publicKey()), i128(t.attack.fundLiar - have)], {
          signers: [a.admin],
        }),
      );
    }
  });

  await Promise.all(jobs);
  return { txs, skipped };
}

/** Admin XLM below this triggers a refill from attacker winnings. */
const ADMIN_LOW_WATER = 2_500n * 10_000_000n;
/**
 * What each attacker keeps, for fees only: the attacks spend LIAR, never XLM.
 * (Keeping the 10,000 Friendbot gave each one leaked: an account below that
 * never sent its winnings back, and the admin ran dry after many demo runs.)
 */
const ATTACKER_KEEP = 100n * 10_000_000n;

/**
 * The plain pool pays its XLM to the attacker accounts on every run. When
 * the admin runs low, those accounts send their winnings back, so the demo
 * can be reset many times without Friendbot.
 */
async function refillAdmin(
  d: Deployments,
  a: Accounts,
  txs: { label: string; hash: string }[],
  log: (s: string) => void,
): Promise<void> {
  const adminXlm = BigInt((await read(d.contracts.xlm.id, "balance", [addr(a.admin.publicKey())], d.accounts.admin)) as bigint);
  if (adminXlm >= ADMIN_LOW_WATER) return;
  // The plain pool's attackers, and the known limit account, which the fooled Pawl copy pays.
  // The Pawl pool's attackers are asked too: they are never paid, but hold
  // Friendbot XLM the admin can use.
  const plainAttackers = [...a.attackers.plain, a.limit, ...a.attackers.pawl];
  const held = await Promise.all(
    plainAttackers.map((kp) => read(d.contracts.xlm.id, "balance", [addr(kp.publicKey())], d.accounts.admin)),
  );
  await Promise.all(
    plainAttackers.map(async (kp, i) => {
      const extra = BigInt(held[i] as bigint) - ATTACKER_KEEP;
      if (extra <= 0n) return;
      const o = await payXlm(kp, a.admin.publicKey(), extra);
      const who =
        kp === a.limit ? "the known limit account" : i < a.attackers.plain.length ? `plain attacker ${i + 1}` : `pawl attacker ${i - a.attackers.plain.length}`;
      txs.push({ label: `return spare XLM from ${who}`, hash: o.hash });
      log(`  return spare XLM from ${who}: ${o.status} ${o.hash}`);
    }),
  );
}
