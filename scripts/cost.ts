/**
 * npm run cost: what the Pawl guard costs on an honest swap.
 *
 * Simulates the same honest swap (the honest account sends 10 LIAR, honest
 * mode, for XLM) against pool_plain and pool_pawl on testnet, with both pools
 * at their starting reserves, and prints the resources the network reports:
 * CPU instructions, disk read bytes, write bytes, ledger entries read and
 * written, and the minimum resource fee. Nothing is sent.
 *
 * The RPC does not report memory. Memory comes from the host cost model in
 * the Rust test `guard_cost_on_an_honest_swap` (attack_tests/tests/cost.rs).
 */
import { Address, Contract, TransactionBuilder, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE, ONE } from "./lib/config.ts";
import { assertTestnet, server } from "./lib/chain.ts";
import { loadDeployments } from "./lib/deployments.ts";
import { loadAccounts } from "./lib/keys.ts";
import { atSeed, readPool } from "./lib/pools.ts";

const AMOUNT = 10n * ONE;

interface Row {
  instructions: number;
  diskReadBytes: number;
  writeBytes: number;
  readEntries: number;
  writeEntries: number;
  resourceFee: number;
}

async function measure(pool: string, user: string, coin: string): Promise<Row> {
  const account = await server.getAccount(user);
  const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(
      new Contract(pool).call(
        "swap",
        new Address(user).toScVal(),
        new Address(coin).toScVal(),
        nativeToScVal(AMOUNT, { type: "i128" }),
        nativeToScVal(0n, { type: "i128" }),
      ),
    )
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`simulation failed for ${pool}: ${JSON.stringify(sim).slice(0, 300)}`);
  const data = sim.transactionData.build();
  const r = data.resources;
  return {
    instructions: r.instructions,
    diskReadBytes: r.diskReadBytes,
    writeBytes: r.writeBytes,
    readEntries: r.footprint.readOnly.length + r.footprint.readWrite.length,
    writeEntries: r.footprint.readWrite.length,
    resourceFee: Number(sim.minResourceFee),
  };
}

async function main(): Promise<void> {
  await assertTestnet();
  const d = loadDeployments();
  const a = loadAccounts();
  const [p, g] = await Promise.all([readPool(d, d.contracts.plain.id), readPool(d, d.contracts.pawl.id)]);
  if (!atSeed(p) || !atSeed(g)) throw new Error("Both pools must be at their starting reserves: run npm run reset first.");
  const latest = (await server.getLatestLedger()).sequence;
  const user = a.honest.publicKey();
  const plain = await measure(d.contracts.plain.id, user, d.contracts.liar.id);
  const pawl = await measure(d.contracts.pawl.id, user, d.contracts.liar.id);

  const rows: [string, keyof Row, string][] = [
    ["CPU instructions", "instructions", ""],
    ["Disk read bytes", "diskReadBytes", ""],
    ["Write bytes", "writeBytes", ""],
    ["Ledger entries read (footprint)", "readEntries", ""],
    ["Ledger entries written", "writeEntries", ""],
    ["Minimum resource fee (stroops)", "resourceFee", ""],
  ];
  const pct = (a: number, b: number): string => (a === 0 ? "n/a" : `${(((b - a) / a) * 100).toFixed(1)}%`);
  console.log(`Honest swap of 10 LIAR for XLM, simulated on Stellar testnet at ledger ${latest}, both pools at 1,000 LIAR and 1,000 XLM.`);
  console.log(`pool_plain ${d.contracts.plain.id}`);
  console.log(`pool_pawl  ${d.contracts.pawl.id}\n`);
  console.log("| Resource | pool_plain | pool_pawl | Difference |");
  console.log("|---|---|---|---|");
  for (const [label, k] of rows) {
    const x = plain[k];
    const y = pawl[k];
    console.log(`| ${label} | ${x.toLocaleString("en-US")} | ${y.toLocaleString("en-US")} | ${y - x >= 0 ? "+" : ""}${(y - x).toLocaleString("en-US")} (${pct(x, y)}) |`);
  }
  console.log(
    `\nResource fee difference: ${(pawl.resourceFee - plain.resourceFee).toLocaleString("en-US")} stroops = ${((pawl.resourceFee - plain.resourceFee) / 1e7).toFixed(7)} XLM per swap.`,
  );
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
