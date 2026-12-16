import fs from "node:fs";
import { DEPLOYMENTS_FILE } from "./config.ts";

export interface Deployments {
  network: "testnet";
  networkPassphrase: string;
  rpcUrl: string;
  createdAt: string;
  ledger: number;
  wasm: Record<"liar_token" | "pool_plain" | "pool_pawl" | "pawl_probe", { hash: string; uploadTx: string }>;
  contracts: {
    liar: { id: string; deployTx: string };
    xlm: { id: string; note: string };
    plain: { id: string; deployTx: string };
    pawl: { id: string; deployTx: string };
    /** A second copy of pool_pawl (same WASM), only for the known limit run. */
    pawlLimit: { id: string; deployTx: string };
    probe: { id: string; deployTx: string };
  };
  /** Extra copies of liar_token with a fixed default mode, for testing pawl-check. */
  checkerFixtures: Record<"Honest" | "PhantomTransfer" | "ShortTransfer" | "FullLiar", { id: string; holder: string }>;
  accounts: {
    admin: string;
    honest: string;
    sink: string;
    limit: string;
    attackers: { plain: string[]; pawl: string[] };
  };
  seed: { liar: string; xlm: string; feeBps: number };
  setupTxs: { label: string; hash: string }[];
}

export function loadDeployments(): Deployments {
  if (!fs.existsSync(DEPLOYMENTS_FILE)) {
    throw new Error("data/deployments.json not found. Run `npm run setup` first.");
  }
  return JSON.parse(fs.readFileSync(DEPLOYMENTS_FILE, "utf8")) as Deployments;
}

export function saveDeployments(d: Deployments): void {
  fs.mkdirSync(new URL(".", `file://${DEPLOYMENTS_FILE}`).pathname, { recursive: true });
  fs.writeFileSync(DEPLOYMENTS_FILE, JSON.stringify(d, null, 2) + "\n");
}
