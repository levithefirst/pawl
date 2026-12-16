/** npm run reset: put all three pools (ordinary, Pawl, and the Pawl copy for the known limit run) back at their starting reserves (testnet). */
import { assertTestnet } from "./lib/chain.ts";
import { loadDeployments } from "./lib/deployments.ts";
import { loadAccounts } from "./lib/keys.ts";
import { resetPools } from "./lib/pools.ts";

async function main(): Promise<void> {
  await assertTestnet();
  console.log("Resetting the pools on Stellar TESTNET ...");
  const r = await resetPools(loadDeployments(), loadAccounts(), (s) => console.log(s));
  for (const s of r.skipped) console.log(`  ${s}`);
  console.log(`Done: ${r.txs.length} transactions. All three pools hold 1,000 LIAR and 1,000 XLM.`);
}

main().catch((e: unknown) => {
  console.error(`\nReset failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
