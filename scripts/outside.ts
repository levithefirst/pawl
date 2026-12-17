/**
 * The outside proof on testnet: Phoenix's pool contract (a real open-source
 * Soroban pool, pinned commit), upstream and with the Pawl guard patch.
 *
 *   npm run outside -- setup     deploy LIAR and both pool copies, seed them
 *   npm run outside -- replay    send the 7 drain attempts at both copies
 *   npm run outside -- setup-capped    a second pair with a 10% spread cap
 *   npm run outside -- replay-capped   20 phantom swaps of 50 LIAR at each
 *   npm run outside -- verify    re-check every recorded hash on chain
 *
 * Needs examples/phoenix-pool/run.sh to have built the WASM first. TESTNET
 * only. Kept separate from the main Proof Line.
 */
import fs from "node:fs";
import path from "node:path";
import { Address, scValToNative, xdr, type Keypair } from "@stellar/stellar-sdk";
import { EXPLORER_CONTRACT, EXPLORER_TX, HORIZON_URL, ONE, ROOT, RPC_URL, SEED } from "./lib/config.ts";
import {
  SimulationRefused,
  assertTestnet,
  contractErrorFromFailed,
  deployContract,
  ensureNativeAssetContract,
  friendbot,
  invoke,
  read,
  server,
  sleep,
  uploadWasm,
  type TxOutcome,
} from "./lib/chain.ts";
import { ATTACKS, Mode } from "./lib/plan.ts";
import { sha256 } from "./lib/prebuilt.ts";
import { addr, i128, str, u32 } from "./lib/scval.ts";
import { formatCoins } from "./lib/summary.ts";
import {
  COPIES,
  OUTSIDE_CAPPED_DEPLOYMENTS_FILE,
  OUTSIDE_CAPPED_RESULTS_FILE,
  OUTSIDE_DEPLOYMENTS_FILE,
  OUTSIDE_RESULTS_FILE,
  OUTSIDE_WASM_DIR,
  PHOENIX_COMMIT,
  PHOENIX_ERRORS,
  PHOENIX_REPO,
  balanceDeltaFromMeta,
  contractOrder,
  i64,
  loadJson,
  loadOrCreateOutsideAccounts,
  none,
  saveJson,
  sendRefusedSwap,
  trapFromFailed,
  struct,
  swapArgs,
  type Copy,
  type OutsideDeployments,
  type OutsideReplay,
  type OutsideResult,
} from "./lib/outside.ts";

const HONEST_LIAR = 10n * ONE;
const HONEST_TEMPLATE_AMOUNT = 1n * ONE;
const t0 = Date.now();
const log = (s: string): void => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s] ${s}`);

function wasmFile(copy: Copy, name: string): Buffer {
  const f = path.join(OUTSIDE_WASM_DIR, copy, `${name}.wasm`);
  if (!fs.existsSync(f)) throw new Error(`${path.relative(ROOT, f)} not found. Run examples/phoenix-pool/run.sh first.`);
  return fs.readFileSync(f);
}

async function setup(spreadCapBps = 10_000, file = OUTSIDE_DEPLOYMENTS_FILE): Promise<void> {
  await assertTestnet();
  const acc = loadOrCreateOutsideAccounts(true);
  const setupTxs: { label: string; hash: string }[] = [];
  const rec = (label: string, o: TxOutcome): void => {
    setupTxs.push({ label, hash: o.hash });
  };
  const all = [acc.admin, acc.honest, ...acc.attackers.upstream, ...acc.attackers.pawl];
  log(`Funding ${all.length} throwaway testnet accounts with Friendbot ...`);
  for (let i = 0; i < all.length; i += 5) await Promise.all(all.slice(i, i + 5).map((k) => friendbot(k.publicKey())));

  const files = {
    token: wasmFile("upstream", "soroban_token_contract"),
    stake: wasmFile("upstream", "phoenix_stake"),
    poolUpstream: wasmFile("upstream", "phoenix_pool"),
    poolPawl: wasmFile("pawl", "phoenix_pool"),
    liar: fs.readFileSync(path.join(ROOT, "wasm", "liar_token.wasm")),
  };
  for (const n of ["soroban_token_contract", "phoenix_stake"]) {
    if (sha256(wasmFile("upstream", n)) !== sha256(wasmFile("pawl", n))) throw new Error(`${n}.wasm differs between copies`);
  }
  log("Uploading WASM (Phoenix token, stake, pool upstream, pool with Pawl, LIAR) ...");
  const up = acc.attackers.upstream;
  const [uToken, uStake, uUp, uPawl, uLiar] = await Promise.all([
    uploadWasm(up[0] as Keypair, files.token),
    uploadWasm(up[1] as Keypair, files.stake),
    uploadWasm(up[2] as Keypair, files.poolUpstream),
    uploadWasm(up[3] as Keypair, files.poolPawl),
    uploadWasm(up[4] as Keypair, files.liar),
  ]);
  rec("upload phoenix token wasm", uToken.outcome);
  rec("upload phoenix stake wasm", uStake.outcome);
  rec("upload phoenix pool wasm (upstream)", uUp.outcome);
  rec("upload phoenix pool wasm (with Pawl guard)", uPawl.outcome);
  rec("upload liar_token wasm", uLiar.outcome);

  log("Deploying LIAR ...");
  const admin = acc.admin;
  const liar = await deployContract(admin, uLiar.wasmHash, [
    addr(admin.publicKey()),
    str("Liar Test Coin"),
    str("LIAR"),
    u32(7),
    u32(Mode.Honest),
  ]);
  rec("deploy liar_token", liar.outcome);
  const xlmId = await ensureNativeAssetContract(admin);
  const [tokenA, tokenB] = contractOrder(liar.contractId, xlmId);

  const pool = {
    swap_fee_bps: 0,
    max_allowed_slippage_bps: 5_000,
    default_slippage_bps: 2_500,
    max_allowed_spread_bps: spreadCapBps,
    max_referral_bps: 5_000,
    ctor_default_slippage_bps: 100,
    ctor_max_allowed_fee_bps: 1_000,
    token_a: tokenA,
    token_b: tokenB,
    fee_recipient: admin.publicKey(),
    factory_addr: admin.publicKey(),
  };
  const ctorArgs = (): xdr.ScVal[] => [
    xdr.ScVal.scvBytes(Buffer.from(uStake.wasmHash, "hex")),
    xdr.ScVal.scvBytes(Buffer.from(uToken.wasmHash, "hex")),
    struct({
      admin: addr(admin.publicKey()),
      swap_fee_bps: i64(pool.swap_fee_bps),
      fee_recipient: addr(pool.fee_recipient),
      max_allowed_slippage_bps: i64(pool.max_allowed_slippage_bps),
      default_slippage_bps: i64(pool.default_slippage_bps),
      max_allowed_spread_bps: i64(pool.max_allowed_spread_bps),
      max_referral_bps: i64(pool.max_referral_bps),
      token_init_info: struct({ token_a: addr(tokenA), token_b: addr(tokenB) }),
      stake_init_info: struct({
        min_bond: i128(10n),
        min_reward: i128(5n),
        manager: addr(admin.publicKey()),
        max_complexity: u32(10),
      }),
    }),
    addr(pool.factory_addr),
    str("Pool"),
    str("PHOLP"),
    i64(pool.ctor_default_slippage_bps),
    i64(pool.ctor_max_allowed_fee_bps),
  ];
  log("Deploying both pool copies (each deploys its own share token and stake contract) ...");
  const [pUp, pPawl] = await Promise.all([
    deployContract(up[5] as Keypair, uUp.wasmHash, ctorArgs()),
    deployContract(up[6] as Keypair, uPawl.wasmHash, ctorArgs()),
  ]);
  rec("deploy phoenix pool (upstream)", pUp.outcome);
  rec("deploy phoenix pool (with Pawl guard)", pPawl.outcome);

  log("Setting LIAR modes and minting test LIAR ...");
  const signers = { signers: [admin] };
  const jobs: Promise<void>[] = [];
  for (const copy of COPIES) {
    acc.attackers[copy].forEach((kp, idx) => {
      const a = ATTACKS[idx];
      if (!a) return;
      jobs.push(
        (async () => {
          rec(`${copy} attacker ${a.n}: set mode ${a.mode}`, await invoke(kp, liar.contractId, "set_mode_for", [addr(kp.publicKey()), u32(Mode[a.mode])], signers));
          if (a.fundLiar > 0n) rec(`${copy} attacker ${a.n}: mint LIAR`, await invoke(kp, liar.contractId, "mint", [addr(kp.publicKey()), i128(a.fundLiar)], signers));
        })(),
      );
    });
  }
  jobs.push(
    (async () => {
      rec("mint LIAR to honest", await invoke(acc.honest, liar.contractId, "mint", [addr(acc.honest.publicKey()), i128(HONEST_LIAR)], signers));
    })(),
  );
  jobs.push(
    (async () => {
      rec("set LIAR sink", await invoke(admin, liar.contractId, "set_sink", [addr(acc.sink.publicKey())]));
      rec("mint LIAR to admin for seeding", await invoke(admin, liar.contractId, "mint", [addr(admin.publicKey()), i128(2n * SEED)]));
    })(),
  );
  await Promise.all(jobs);

  log("Seeding both pools with 1,000 LIAR and 1,000 XLM ...");
  for (const [label, id] of [["upstream", pUp.contractId], ["pawl", pPawl.contractId]] as const) {
    const o = await invoke(admin, id, "provide_liquidity", [
      addr(admin.publicKey()),
      i128(SEED),
      none(),
      i128(SEED),
      none(),
      none(),
      none(),
      xdr.ScVal.scvBool(false),
    ]);
    rec(`seed phoenix pool (${label})`, o);
  }

  const d: OutsideDeployments = {
    network: "testnet",
    createdAt: new Date().toISOString(),
    source: {
      repo: PHOENIX_REPO,
      commit: PHOENIX_COMMIT,
      license: "GPL-3.0",
      example: "examples/phoenix-pool",
    },
    wasm: {
      soroban_token_contract: { sha256: uToken.wasmHash, uploadTx: uToken.outcome.hash },
      phoenix_stake: { sha256: uStake.wasmHash, uploadTx: uStake.outcome.hash },
      phoenix_pool_upstream: { sha256: uUp.wasmHash, uploadTx: uUp.outcome.hash },
      phoenix_pool_pawl: { sha256: uPawl.wasmHash, uploadTx: uPawl.outcome.hash },
      liar_token: { sha256: uLiar.wasmHash, uploadTx: uLiar.outcome.hash },
    },
    contracts: {
      liar: { id: liar.contractId, deployTx: liar.outcome.hash },
      xlm: { id: xlmId },
      upstream: { id: pUp.contractId, deployTx: pUp.outcome.hash, wasm: uUp.wasmHash },
      pawl: { id: pPawl.contractId, deployTx: pPawl.outcome.hash, wasm: uPawl.wasmHash },
    },
    pool,
    accounts: {
      admin: admin.publicKey(),
      honest: acc.honest.publicKey(),
      sink: acc.sink.publicKey(),
      attackers: {
        upstream: acc.attackers.upstream.map((k) => k.publicKey()),
        pawl: acc.attackers.pawl.map((k) => k.publicKey()),
      },
    },
    setupTxs,
  };
  saveJson(file, d);
  log(`Done. Pool upstream ${EXPLORER_CONTRACT}${pUp.contractId}`);
  log(`     Pool with Pawl ${EXPLORER_CONTRACT}${pPawl.contractId}`);
  log(`Wrote ${path.relative(ROOT, file)}.`);
}

async function balance(token: string, holder: string, src: string): Promise<bigint> {
  return BigInt((await read(token, "balance", [addr(holder)], src)) as bigint);
}

async function replay(): Promise<void> {
  await assertTestnet();
  const d = loadJson<OutsideDeployments>(OUTSIDE_DEPLOYMENTS_FILE, "Run `npm run outside -- setup` first.");
  const acc = loadOrCreateOutsideAccounts(false);
  if (acc.admin.publicKey() !== d.accounts.admin) throw new Error("Outside keys in .env.testnet do not match data/outside-deployments.json. Run `npm run outside -- setup`.");
  const src = d.accounts.admin;
  const { liar, xlm } = d.contracts;
  const before: Record<Copy, { xlm: bigint; liar: bigint }> = { upstream: { xlm: 0n, liar: 0n }, pawl: { xlm: 0n, liar: 0n } };
  for (const c of COPIES) {
    const id = d.contracts[c].id;
    before[c] = { xlm: await balance(xlm.id, id, src), liar: await balance(liar.id, id, src) };
    if (before[c].xlm !== SEED || before[c].liar !== SEED) {
      throw new Error(`The ${c} pool is not at 1,000 LIAR and 1,000 XLM (an earlier run). Run \`npm run outside -- setup\` for fresh copies.`);
    }
  }
  console.log("Outside proof on Stellar TESTNET: Phoenix's pool contract (GPL-3.0, commit " + PHOENIX_COMMIT.slice(0, 7) + "), upstream and with the Pawl guard.\n");
  const t = Date.now();
  const results: OutsideResult[] = [];
  const one = async (copy: Copy, idx: number): Promise<void> => {
    const a = ATTACKS[idx];
    const kp = acc.attackers[copy][idx];
    if (!a || !kp) throw new Error("attack list mismatch");
    const poolId = d.contracts[copy].id;
    let o: TxOutcome;
    try {
      o = await invoke(kp, poolId, "swap", swapArgs(kp.publicKey(), liar.id, a.claim));
    } catch (e) {
      if (!(e instanceof SimulationRefused)) throw e;
      o = await sendRefusedSwap({
        attacker: kp,
        honest: d.accounts.honest,
        poolId,
        liarId: liar.id,
        sink: d.accounts.sink,
        claim: a.claim,
        honestAmount: HONEST_TEMPLATE_AMOUNT,
      });
    }
    const full = await server.getTransaction(o.hash);
    const meta = full.status === "NOT_FOUND" ? undefined : full.resultMetaXdr;
    const r: OutsideResult = {
      copy,
      n: a.n,
      name: a.name,
      claim: a.claim.toString(),
      hash: o.hash,
      ledger: o.ledger,
      status: o.status === "SUCCESS" ? "SUCCEEDED" : "FAILED",
      ...(o.contractErrorCode !== undefined ? { errorCode: o.contractErrorCode, errorName: PHOENIX_ERRORS[o.contractErrorCode] ?? "" } : {}),
      ...(o.contractErrorCode === undefined && full.status === "FAILED" ? { trap: trapFromFailed(full) ?? "" } : {}),
      ...(o.status === "SUCCESS" ? { payout: String(o.returnValue) } : {}),
      poolXlmDelta: meta ? balanceDeltaFromMeta(meta, xlm.id, poolId).toString() : "0",
      poolLiarDelta: meta ? balanceDeltaFromMeta(meta, liar.id, poolId).toString() : "0",
      link: `${EXPLORER_TX}${o.hash}`,
    };
    results.push(r);
    log(`${copy.padEnd(8)} attack ${a.n} ${r.status} in ledger ${r.ledger}${r.errorCode !== undefined ? ` #${r.errorCode}` : r.status === "FAILED" ? ` (${r.trap ?? "no contract code"})` : ` paid ${formatCoins(BigInt(r.payout ?? "0"))} XLM`}  ${o.hash}`);
  };
  for (const wave of [1, 2, 3] as const) {
    const idxs = ATTACKS.flatMap((a, i) => (a.wave === wave ? [i] : []));
    await Promise.all(COPIES.flatMap((c) => idxs.map((i) => one(c, i))));
    if (wave !== 3) await sleep(500);
  }
  results.sort((x, y) => (x.copy === y.copy ? x.n - y.n : x.copy === "upstream" ? -1 : 1));
  const pools = {} as OutsideReplay["pools"];
  const summary = {} as OutsideReplay["summary"];
  for (const c of COPIES) {
    const id = d.contracts[c].id;
    const xa = await balance(xlm.id, id, src);
    const la = await balance(liar.id, id, src);
    pools[c] = { xlmBefore: before[c].xlm.toString(), xlmAfter: xa.toString(), liarBefore: before[c].liar.toString(), liarAfter: la.toString() };
    const mine = results.filter((r) => r.copy === c);
    summary[c] = {
      paid: mine.filter((r) => r.status === "SUCCEEDED").length,
      refused: mine.filter((r) => r.status === "FAILED").length,
      xlmLost: (before[c].xlm - xa).toString(),
      liarReceived: (la - before[c].liar).toString(),
    };
  }
  const out: OutsideReplay = {
    runAt: new Date().toISOString(),
    durationMs: Date.now() - t,
    rpcUrl: RPC_URL,
    source: d.source,
    contracts: d.contracts,
    results,
    pools,
    summary,
  };
  saveJson(OUTSIDE_RESULTS_FILE, out);
  console.log("");
  for (const c of COPIES) {
    const s = summary[c];
    console.log(
      `${c === "upstream" ? "Phoenix pool, upstream     " : "Phoenix pool, Pawl guard   "}: ${s.paid} paid, ${s.refused} refused; lost ${formatCoins(BigInt(s.xlmLost))} XLM, received ${formatCoins(BigInt(s.liarReceived))} LIAR`,
    );
  }
  console.log(`\nFinished in ${(out.durationMs / 1000).toFixed(1)}s. Wrote data/outside-replay.json.`);
}

/** The capped run: 20 swaps of 50 LIAR each, max_spread 10%, from the Phantom attacker. */
export const CAPPED_SPREAD_BPS = 1_000;
export const CAPPED_SWAPS = 20;
export const CAPPED_CLAIM = 50n * ONE;

async function replayCapped(): Promise<void> {
  await assertTestnet();
  const d = loadJson<OutsideDeployments>(OUTSIDE_CAPPED_DEPLOYMENTS_FILE, "Run `npm run outside -- setup-capped` first.");
  if (d.pool.max_allowed_spread_bps !== CAPPED_SPREAD_BPS) throw new Error("data/outside-capped-deployments.json is not a 10% cap deployment.");
  const acc = loadOrCreateOutsideAccounts(false);
  if (acc.admin.publicKey() !== d.accounts.admin) throw new Error("Outside keys in .env.testnet do not match data/outside-capped-deployments.json. Run `npm run outside -- setup-capped`.");
  const src = d.accounts.admin;
  const { liar, xlm } = d.contracts;
  const before: Record<Copy, { xlm: bigint; liar: bigint }> = { upstream: { xlm: 0n, liar: 0n }, pawl: { xlm: 0n, liar: 0n } };
  for (const c of COPIES) {
    const id = d.contracts[c].id;
    before[c] = { xlm: await balance(xlm.id, id, src), liar: await balance(liar.id, id, src) };
    if (before[c].xlm !== SEED || before[c].liar !== SEED) {
      throw new Error(`The capped ${c} pool is not at 1,000 LIAR and 1,000 XLM (an earlier run). Run \`npm run outside -- setup-capped\` for fresh copies.`);
    }
  }
  console.log(`Phoenix pool under a ${CAPPED_SPREAD_BPS / 100}% spread cap on Stellar TESTNET: ${CAPPED_SWAPS} phantom swaps of ${formatCoins(CAPPED_CLAIM)} LIAR at each copy.\n`);
  const t = Date.now();
  const results: OutsideResult[] = [];
  const phantom = ATTACKS[0];
  if (!phantom || phantom.mode !== "PhantomTransfer") throw new Error("attack 1 is expected to be the phantom deposit");
  const runCopy = async (copy: Copy): Promise<void> => {
    const kp = acc.attackers[copy][0];
    if (!kp) throw new Error("no phantom attacker key");
    const poolId = d.contracts[copy].id;
    for (let k = 1; k <= CAPPED_SWAPS; k++) {
      let o: TxOutcome;
      try {
        o = await invoke(kp, poolId, "swap", swapArgs(kp.publicKey(), liar.id, CAPPED_CLAIM, CAPPED_SPREAD_BPS));
      } catch (e) {
        if (!(e instanceof SimulationRefused)) throw e;
        o = await sendRefusedSwap({
          attacker: kp,
          honest: d.accounts.honest,
          poolId,
          liarId: liar.id,
          sink: d.accounts.sink,
          claim: CAPPED_CLAIM,
          honestAmount: HONEST_TEMPLATE_AMOUNT,
          maxSpreadBps: CAPPED_SPREAD_BPS,
        });
      }
      const full = await server.getTransaction(o.hash);
      const meta = full.status === "NOT_FOUND" ? undefined : full.resultMetaXdr;
      const r: OutsideResult = {
        copy,
        n: k,
        name: `Phantom swap ${k} of ${CAPPED_SWAPS}`,
        claim: CAPPED_CLAIM.toString(),
        hash: o.hash,
        ledger: o.ledger,
        status: o.status === "SUCCESS" ? "SUCCEEDED" : "FAILED",
        ...(o.contractErrorCode !== undefined ? { errorCode: o.contractErrorCode, errorName: PHOENIX_ERRORS[o.contractErrorCode] ?? "" } : {}),
        ...(o.contractErrorCode === undefined && full.status === "FAILED" ? { trap: trapFromFailed(full) ?? "" } : {}),
        ...(o.status === "SUCCESS" ? { payout: String(o.returnValue) } : {}),
        poolXlmDelta: meta ? balanceDeltaFromMeta(meta, xlm.id, poolId).toString() : "0",
        poolLiarDelta: meta ? balanceDeltaFromMeta(meta, liar.id, poolId).toString() : "0",
        link: `${EXPLORER_TX}${o.hash}`,
      };
      results.push(r);
      log(`${copy.padEnd(8)} swap ${String(k).padStart(2)} ${r.status} in ledger ${r.ledger}${r.errorCode !== undefined ? ` #${r.errorCode}` : r.status === "FAILED" ? ` (${r.trap ?? "no contract code"})` : ` paid ${formatCoins(BigInt(r.payout ?? "0"))} XLM`}  ${o.hash}`);
    }
  };
  await Promise.all(COPIES.map(runCopy));
  results.sort((x, y) => (x.copy === y.copy ? x.n - y.n : x.copy === "upstream" ? -1 : 1));
  const pools = {} as OutsideReplay["pools"];
  const summary = {} as OutsideReplay["summary"];
  for (const c of COPIES) {
    const id = d.contracts[c].id;
    const xa = await balance(xlm.id, id, src);
    const la = await balance(liar.id, id, src);
    pools[c] = { xlmBefore: before[c].xlm.toString(), xlmAfter: xa.toString(), liarBefore: before[c].liar.toString(), liarAfter: la.toString() };
    const mine = results.filter((r) => r.copy === c);
    summary[c] = {
      paid: mine.filter((r) => r.status === "SUCCEEDED").length,
      refused: mine.filter((r) => r.status === "FAILED").length,
      xlmLost: (before[c].xlm - xa).toString(),
      liarReceived: (la - before[c].liar).toString(),
    };
  }
  const out: OutsideReplay = {
    runAt: new Date().toISOString(),
    durationMs: Date.now() - t,
    rpcUrl: RPC_URL,
    source: d.source,
    contracts: d.contracts,
    results,
    pools,
    summary,
    spreadCapBps: CAPPED_SPREAD_BPS,
  };
  saveJson(OUTSIDE_CAPPED_RESULTS_FILE, out);
  console.log("");
  for (const c of COPIES) {
    const s = summary[c];
    console.log(
      `${c === "upstream" ? "Phoenix pool, upstream     " : "Phoenix pool, Pawl guard   "}: ${s.paid} paid, ${s.refused} refused; lost ${formatCoins(BigInt(s.xlmLost))} XLM, received ${formatCoins(BigInt(s.liarReceived))} LIAR`,
    );
  }
  console.log(`\nFinished in ${(out.durationMs / 1000).toFixed(1)}s. Wrote data/outside-capped-replay.json.`);
}

export interface OutsideVerifyLine {
  copy: string;
  n: number;
  hash: string;
  ok: boolean;
  checked: string[];
  problems: string[];
}

/** Re-checks every outside transaction and both pools' code against the chain. */
export async function verifyOutside(file: OutsideReplay): Promise<OutsideVerifyLine[]> {
  const lines = await Promise.all(
    file.results.map(async (r): Promise<OutsideVerifyLine> => {
      const checked: string[] = [];
      const problems: string[] = [];
      const res = await server.getTransaction(r.hash);
      if (res.status === "NOT_FOUND") {
        const h = await fetch(`${HORIZON_URL}/transactions/${r.hash}`);
        if (!h.ok) problems.push("not found on RPC or Horizon");
        else {
          const j = (await h.json()) as { successful: boolean; ledger: number };
          checked.push("status via Horizon (outside RPC history window)", "ledger");
          if (j.successful !== (r.status === "SUCCEEDED")) problems.push("status differs");
          if (j.ledger !== r.ledger) problems.push(`ledger: chain ${j.ledger}, file ${r.ledger}`);
        }
      } else {
        checked.push("status", "ledger", "pool XLM change", "pool LIAR change");
        if ((res.status === "SUCCESS" ? "SUCCEEDED" : "FAILED") !== r.status) problems.push("status differs");
        if (res.ledger !== r.ledger) problems.push(`ledger: chain ${res.ledger}, file ${r.ledger}`);
        const poolId = file.contracts[r.copy].id;
        const dx = balanceDeltaFromMeta(res.resultMetaXdr, file.contracts.xlm.id, poolId).toString();
        const dl = balanceDeltaFromMeta(res.resultMetaXdr, file.contracts.liar.id, poolId).toString();
        if (dx !== r.poolXlmDelta) problems.push(`pool XLM change: chain ${dx}, file ${r.poolXlmDelta}`);
        if (dl !== r.poolLiarDelta) problems.push(`pool LIAR change: chain ${dl}, file ${r.poolLiarDelta}`);
        if (res.status === "FAILED") {
          checked.push("contract error code");
          const code = contractErrorFromFailed(res);
          if (code !== r.errorCode) problems.push(`error code: chain ${String(code)}, file ${String(r.errorCode)}`);
          if (r.trap !== undefined) {
            checked.push("trap message");
            const trap = trapFromFailed(res) ?? "";
            if (trap !== r.trap) problems.push(`trap: chain "${trap}", file "${r.trap}"`);
          }
        } else {
          checked.push("payout");
          const ret = res.returnValue ? String(scValToNative(res.returnValue)) : undefined;
          if (ret !== r.payout) problems.push(`payout: chain ${String(ret)}, file ${String(r.payout)}`);
        }
      }
      return { copy: r.copy, n: r.n, hash: r.hash, ok: problems.length === 0, checked, problems };
    }),
  );
  for (const c of COPIES) {
    const problems: string[] = [];
    const id = file.contracts[c].id;
    try {
      const inst = await server.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance());
      const v = inst.val;
      if (v.type !== "contractData" || v.contractData.val.type !== "scvContractInstance") throw new Error("not an instance");
      const exe = v.contractData.val.instance.executable;
      const onChain = exe.type === "contractExecutableWasm" ? exe.wasmHash.toXDR("hex") : exe.type;
      if (onChain !== file.contracts[c].wasm) problems.push(`wasm: chain ${onChain}, file ${file.contracts[c].wasm}`);
    } catch (e) {
      problems.push(`pool instance not readable (${e instanceof Error ? e.message.split("\n")[0] : String(e)}); testnet entries archive after their TTL`);
    }
    lines.push({ copy: c, n: 0, hash: Address.fromString(id).toString(), ok: problems.length === 0, checked: ["pool code (WASM hash) on chain"], problems });
  }
  return lines;
}

async function verify(): Promise<void> {
  await verifyOne(OUTSIDE_RESULTS_FILE, "Run `npm run outside -- replay` first.");
  if (fs.existsSync(OUTSIDE_CAPPED_RESULTS_FILE)) {
    console.log("");
    await verifyOne(OUTSIDE_CAPPED_RESULTS_FILE, "");
  }
}

async function verifyOne(name: string, hint: string): Promise<void> {
  const file = loadJson<OutsideReplay>(name, hint);
  const lines = await verifyOutside(file);
  for (const l of lines) {
    console.log(`  ${l.ok ? "OK  " : "FAIL"} ${l.copy.padEnd(8)} ${l.n === 0 ? "pool    " : `${file.spreadCapBps !== undefined ? "swap" : "attack"} ${l.n}`}  ${l.hash}  checked: ${l.checked.join(", ")}`);
    for (const p of l.problems) console.log(`         ${p}`);
  }
  const bad = lines.filter((l) => !l.ok).length;
  console.log(`\n${lines.length - bad} of ${lines.length} outside checks match ${path.relative(ROOT, name)}.`);
  if (bad > 0) process.exit(1);
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]).endsWith(path.join("scripts", "outside.ts"));
if (isMain) {
  const cmd = process.argv[2];
  const run =
    cmd === "setup"
      ? () => setup()
      : cmd === "setup-capped"
        ? () => setup(CAPPED_SPREAD_BPS, OUTSIDE_CAPPED_DEPLOYMENTS_FILE)
        : cmd === "replay"
          ? replay
          : cmd === "replay-capped"
            ? replayCapped
            : cmd === "verify"
              ? verify
              : undefined;
  if (!run) {
    console.error("Usage: npm run outside -- setup | replay | setup-capped | replay-capped | verify");
    process.exit(2);
  }
  run().catch((e: unknown) => {
    console.error(`\n${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
