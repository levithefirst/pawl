/**
 * npm run setup
 *
 * Creates (or reuses) throwaway TESTNET accounts, funds them with Friendbot,
 * uploads and deploys the three contracts, seeds both pools with the same
 * reserves, gives each attacker account its lie mode, and writes
 * data/deployments.json. Friendbot is only ever called here, never in the
 * replay path.
 */
import { execFileSync } from "node:child_process";
import type { Keypair } from "@stellar/stellar-sdk";
import {
  NETWORK_PASSPHRASE,
  RPC_URL,
  SEED,
  FEE_BPS,
  ROOT,
  EXPLORER_CONTRACT,
} from "./lib/config.ts";
import { loadOrCreateAccounts, fundedAccounts, type PoolKind } from "./lib/keys.ts";
import {
  accountExists,
  assertTestnet,
  deployContract,
  ensureNativeAssetContract,
  friendbot,
  invoke,
  payXlm,
  read,
  server,
  uploadWasm,
  type TxOutcome,
} from "./lib/chain.ts";
import { ATTACKS, Mode } from "./lib/plan.ts";
import { addr, i128, str, u32 } from "./lib/scval.ts";
import { saveDeployments, type Deployments } from "./lib/deployments.ts";
import { builtWasm, usablePrebuilt, type ContractName } from "./lib/prebuilt.ts";

const log = (s: string): void => console.log(s);
const setupTxs: { label: string; hash: string }[] = [];
const record = (label: string, o: TxOutcome): TxOutcome => {
  setupTxs.push({ label, hash: o.hash });
  return o;
};

function ensureWasm(): Record<ContractName, Buffer> {
  // Prebuilt WASM in wasm/ is used only when this checkout's contract sources
  // hash to the manifest's and every file matches its sha256 (CI checks a
  // fresh build is byte for byte the same). Otherwise, or with --build, build.
  if (!process.argv.includes("--build")) {
    const pre = usablePrebuilt();
    if ("wasm" in pre) {
      log("Using the prebuilt contract WASM in wasm/ (sources unchanged, sha256 checked). npm run setup -- --build builds from source.");
      return pre.wasm;
    }
    log(`Not using wasm/: ${pre.reason}.`);
  }
  log("Building contracts with `stellar contract build` ...");
  try {
    execFileSync("stellar", ["contract", "build"], { cwd: ROOT, stdio: "pipe" });
  } catch (e) {
    const err = e as { stderr?: Buffer };
    throw new Error(`stellar contract build failed:\n${err.stderr?.toString() ?? String(e)}`);
  }
  return builtWasm();
}

/** XLM the admin needs: 1,000 for each of the three pools, plus room for fees and resets. */
const ADMIN_NEEDS = 5_000n * 10_000_000n;
/** What each other account keeps when it tops the admin up. */
const DONOR_KEEPS = 1_000n * 10_000_000n;

/**
 * Every setup run seeds new pools from the admin, and the old pools keep
 * their XLM, so a second run would leave the admin short (the XLM contract
 * refuses with error #10). Top the admin up from the other throwaway
 * accounts first, which Friendbot funded with 10,000 XLM each.
 */
async function ensureAdminXlm(accounts: ReturnType<typeof loadOrCreateAccounts>["accounts"], xlmId: string): Promise<void> {
  const bal = async (kp: Keypair): Promise<bigint> =>
    BigInt((await read(xlmId, "balance", [addr(kp.publicKey())], accounts.admin.publicKey())) as bigint);
  let have = await bal(accounts.admin);
  if (have >= ADMIN_NEEDS) return;
  const donors = fundedAccounts(accounts).filter((kp) => kp !== accounts.admin);
  const spare = await Promise.all(donors.map(async (kp) => ({ kp, extra: (await bal(kp)) - DONOR_KEEPS })));
  const sends: Promise<void>[] = [];
  for (const { kp, extra } of spare.sort((x, y) => (y.extra > x.extra ? 1 : -1))) {
    if (have >= ADMIN_NEEDS || extra <= 0n) break;
    const amount = extra < ADMIN_NEEDS - have ? extra : ADMIN_NEEDS - have;
    have += amount;
    sends.push(payXlm(kp, accounts.admin.publicKey(), amount).then((o) => void record(`top up admin XLM from ${kp.publicKey().slice(0, 6)}`, o)));
  }
  await Promise.all(sends);
  log(`Admin topped up to about ${have / 10_000_000n} XLM from other test accounts (${sends.length} payments).`);
}

async function main(): Promise<void> {
  await assertTestnet();
  log(`Network: Stellar TESTNET (${NETWORK_PASSPHRASE}) via ${RPC_URL}`);

  const { accounts, created } = loadOrCreateAccounts();
  log("TESTNET ONLY: throwaway, worthless keys are stored in .env.testnet (gitignored).");
  if (created.length) log(`Created ${created.length} new keypairs.`);

  // 1. Fund every account that does not exist yet (Friendbot, setup only).
  const toFund: Keypair[] = [];
  for (const kp of fundedAccounts(accounts)) {
    if (!(await accountExists(kp.publicKey()))) toFund.push(kp);
  }
  if (toFund.length) {
    log(`Funding ${toFund.length} accounts with Friendbot ...`);
    for (let i = 0; i < toFund.length; i += 5) {
      await Promise.all(toFund.slice(i, i + 5).map((kp) => friendbot(kp.publicKey())));
    }
  }
  log(`Accounts ready: ${fundedAccounts(accounts).length} funded + 1 unfunded sink.`);

  const wasm = ensureWasm();
  const { admin, honest, sink } = accounts;
  const [p1, p2, p3, p4, p5, p6] = accounts.attackers.plain as [Keypair, Keypair, Keypair, Keypair, Keypair, Keypair];
  const [q1] = accounts.attackers.pawl as [Keypair];

  // 2. Upload the three WASMs in parallel from different source accounts.
  log("Uploading WASM ...");
  const [upLiar, upPlain, upPawl, upProbe] = await Promise.all([
    uploadWasm(admin, wasm.liar_token),
    uploadWasm(honest, wasm.pool_plain),
    uploadWasm(p1, wasm.pool_pawl),
    uploadWasm(p2, wasm.pawl_probe),
  ]);
  record("upload liar_token wasm", upLiar.outcome);
  record("upload pool_plain wasm", upPlain.outcome);
  record("upload pool_pawl wasm", upPawl.outcome);
  record("upload pawl_probe wasm", upProbe.outcome);

  // 3. Deploy the lying coin, then the pools (LIAR is coin_a, XLM is coin_b).
  const xlmId = await ensureNativeAssetContract(admin);
  await ensureAdminXlm(accounts, xlmId);
  log("Deploying liar_token ...");
  const liar = await deployContract(admin, upLiar.wasmHash, [
    addr(admin.publicKey()),
    str("Liar Test Coin"),
    str("LIAR"),
    u32(7),
    u32(Mode.Honest),
  ]);
  record("deploy liar_token", liar.outcome);

  log("Deploying both pools and minting LIAR for the admin ...");
  const poolArgs = [addr(admin.publicKey()), addr(liar.contractId), addr(xlmId), u32(FEE_BPS)];
  const fixtureModes = ["Honest", "PhantomTransfer", "ShortTransfer", "FullLiar"] as const;
  const fixtureSources = [p3, p4, p5, p6];
  const fixtureJobs = Promise.all(
    fixtureModes.map((m, i) =>
      deployContract(fixtureSources[i] as Keypair, upLiar.wasmHash, [
        addr(admin.publicKey()),
        str(`Checker fixture ${m}`),
        str(`FX${i + 1}`),
        u32(7),
        u32(Mode[m]),
      ]),
    ),
  );
  const probeJob = deployContract(q1, upProbe.wasmHash, []);
  const { limit } = accounts;
  const [plain, pawl, pawlLimit, mintAdmin, setSink] = await Promise.all([
    deployContract(honest, upPlain.wasmHash, poolArgs),
    deployContract(p1, upPawl.wasmHash, poolArgs),
    // A second copy of the Pawl pool, only for the known limit run (FullLiar).
    deployContract(limit, upPawl.wasmHash, poolArgs),
    invoke(admin, liar.contractId, "mint", [addr(admin.publicKey()), i128(100n * SEED)]),
    invoke(p2, liar.contractId, "set_sink", [addr(sink.publicKey())], { signers: [admin] }),
  ]);
  record("deploy pool_plain", plain.outcome);
  record("deploy pool_pawl", pawl.outcome);
  record("deploy pool_pawl copy for the known limit run", pawlLimit.outcome);
  record("mint LIAR to admin", mintAdmin);
  record("set Misdirected sink", setSink);
  const fixtures = await fixtureJobs;
  const probe = await probeJob;
  fixtures.forEach((f, i) => record(`deploy checker fixture ${fixtureModes[i]}`, f.outcome));
  record("deploy pawl_probe", probe.outcome);

  // 4. Seed both pools and give each attacker its mode, in parallel. Admin
  //    authorizes calls sent from other accounts by signing auth entries.
  //    Each source account is used at most once per parallel round.
  log("Seeding pools and setting attacker modes ...");
  const modeCalls = (["plain", "pawl"] as PoolKind[]).flatMap((pool) =>
    ATTACKS.map((a, i) => {
      const kp = accounts.attackers[pool][i] as Keypair;
      return invoke(kp, liar.contractId, "set_mode_for", [addr(kp.publicKey()), u32(Mode[a.mode])], {
        signers: [admin],
      }).then((o) => record(`set mode ${a.mode} for ${pool} attacker ${a.n}`, o));
    }),
  );
  await Promise.all([
    invoke(admin, plain.contractId, "reseed", [i128(SEED), i128(SEED)]).then((o) => record("seed pool_plain", o)),
    invoke(honest, pawl.contractId, "reseed", [i128(SEED), i128(SEED)], { signers: [admin] }).then((o) =>
      record("seed pool_pawl", o),
    ),
    invoke(limit, pawlLimit.contractId, "reseed", [i128(SEED), i128(SEED)], { signers: [admin] }).then((o) =>
      record("seed pool_pawl copy for the known limit run", o),
    ),
    ...modeCalls,
  ]);

  // 5. Give real LIAR to attackers whose mode moves some, and to the honest user.
  log("Minting LIAR to attackers that need a real balance ...");
  const mints = (["plain", "pawl"] as PoolKind[]).flatMap((pool) =>
    ATTACKS.filter((a) => a.fundLiar > 0n).map((a) => {
      const kp = accounts.attackers[pool][a.n - 1] as Keypair;
      return invoke(kp, liar.contractId, "mint", [addr(kp.publicKey()), i128(a.fundLiar)], { signers: [admin] }).then(
        (o) => record(`mint ${a.fundLiar} LIAR stroops to ${pool} attacker ${a.n}`, o),
      );
    }),
  );
  await Promise.all([
    ...mints,
    invoke(honest, liar.contractId, "mint", [addr(honest.publicKey()), i128(1_000n * 10_000_000n)], {
      signers: [admin],
    }).then((o) => record("mint LIAR to honest user", o)),
    // The known limit account lies in FullLiar mode. It needs no real LIAR.
    invoke(limit, liar.contractId, "set_mode_for", [addr(limit.publicKey()), u32(Mode.FullLiar)], {
      signers: [admin],
    }).then((o) => record("set mode FullLiar for the known limit account", o)),
    // Each checker fixture coin needs a holder for pawl-check to probe with.
    ...fixtures.map((f, i) => {
      const src = [p1, p5, p6, q1][i] as Keypair;
      return invoke(src, f.contractId, "mint", [addr(honest.publicKey()), i128(1_000n * 10_000_000n)], {
        signers: [admin],
      }).then((o) => record(`mint fixture ${fixtureModes[i]} to honest holder`, o));
    }),
  ]);

  const { sequence } = await server.getLatestLedger();
  const d: Deployments = {
    network: "testnet",
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    createdAt: new Date().toISOString(),
    ledger: sequence,
    wasm: {
      liar_token: { hash: upLiar.wasmHash, uploadTx: upLiar.outcome.hash },
      pool_plain: { hash: upPlain.wasmHash, uploadTx: upPlain.outcome.hash },
      pool_pawl: { hash: upPawl.wasmHash, uploadTx: upPawl.outcome.hash },
      pawl_probe: { hash: upProbe.wasmHash, uploadTx: upProbe.outcome.hash },
    },
    contracts: {
      liar: { id: liar.contractId, deployTx: liar.outcome.hash },
      xlm: { id: xlmId, note: "native XLM Stellar Asset Contract (built in, not deployed by us)" },
      plain: { id: plain.contractId, deployTx: plain.outcome.hash },
      pawl: { id: pawl.contractId, deployTx: pawl.outcome.hash },
      pawlLimit: { id: pawlLimit.contractId, deployTx: pawlLimit.outcome.hash },
      probe: { id: probe.contractId, deployTx: probe.outcome.hash },
    },
    accounts: {
      admin: admin.publicKey(),
      honest: honest.publicKey(),
      sink: sink.publicKey(),
      limit: limit.publicKey(),
      attackers: {
        plain: accounts.attackers.plain.map((k) => k.publicKey()),
        pawl: accounts.attackers.pawl.map((k) => k.publicKey()),
      },
    },
    checkerFixtures: Object.fromEntries(
      fixtureModes.map((m, i) => [m, { id: (fixtures[i] as { contractId: string }).contractId, holder: honest.publicKey() }]),
    ) as Deployments["checkerFixtures"],
    seed: { liar: SEED.toString(), xlm: SEED.toString(), feeBps: FEE_BPS },
    setupTxs,
  };
  saveDeployments(d);

  log("");
  log("Setup complete (testnet). Contracts:");
  log(`  liar_token  ${EXPLORER_CONTRACT}${d.contracts.liar.id}`);
  log(`  pool_plain  ${EXPLORER_CONTRACT}${d.contracts.plain.id}`);
  log(`  pool_pawl   ${EXPLORER_CONTRACT}${d.contracts.pawl.id}`);
  log(`  pool_pawl copy for the known limit run   ${EXPLORER_CONTRACT}${d.contracts.pawlLimit.id}`);
  log(`  XLM (SAC)   ${EXPLORER_CONTRACT}${d.contracts.xlm.id}`);
  log(`All three pools seeded with 1,000 LIAR and 1,000 XLM. ${setupTxs.length} setup transactions.`);
  log("Wrote data/deployments.json. Next: npm run replay");
}

main().catch((e: unknown) => {
  console.error(`\nSetup failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
