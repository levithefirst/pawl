/**
 * npm run check:fixtures: runs the real pawl-check CLI against the four
 * checker fixture coins, the attack coin LIAR and the native XLM asset
 * contract from data/deployments.json, plus LIAR probed from the attack 7
 * account (whose lie mode is NegativeTransfer), and writes the exact output, with
 * each exit code, to data/pawl-check-results.txt (read by the demo page).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, ROOT } from "./lib/config.ts";
import { loadDeployments } from "./lib/deployments.ts";

const d = loadDeployments();
const attacker7 = d.accounts.attackers.plain[6];
if (!attacker7) throw new Error("deployments.json has no attack 7 account. Run npm run setup.");
const coins: [string, string[]][] = [
  ...Object.entries(d.checkerFixtures).map(([name, f]): [string, string[]] => [name, [f.id]]),
  ["LIAR", [d.contracts.liar.id]],
  ["LIAR from the NegativeTransfer account", [d.contracts.liar.id, "--holder", attacker7]],
  ["XLM", [d.contracts.xlm.id]],
];

let out = "";
for (const [name, args] of coins) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "cli", "bin", "pawl-check.mjs"), ...args], { encoding: "utf8" });
  const block = `=== ${name}\n${r.stdout}${r.stderr}exit code: ${r.status}\n`;
  process.stdout.write(block);
  out += block;
}
fs.writeFileSync(path.join(DATA_DIR, "pawl-check-results.txt"), out);
console.log("Wrote data/pawl-check-results.txt");
