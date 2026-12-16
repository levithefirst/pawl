/**
 * Throwaway testnet keys, stored in .env.testnet (gitignored). These keys
 * hold only free testnet coins from Friendbot and are worthless.
 */
import fs from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { ENV_FILE } from "./config.ts";
import { ATTACKS } from "./plan.ts";

export const ATTACKS_PER_POOL = ATTACKS.length;
export type PoolKind = "plain" | "pawl";

export interface Accounts {
  admin: Keypair;
  honest: Keypair;
  /** Receives coins in Misdirected mode. Never needs to be funded. */
  sink: Keypair;
  attackers: Record<PoolKind, Keypair[]>;
  /** Sends the known limit swap: LIAR in FullLiar mode against the second Pawl pool. */
  limit: Keypair;
}

const names = (): string[] => [
  "ADMIN",
  "HONEST",
  "SINK",
  "LIMIT",
  ...(["PLAIN", "PAWL"] as const).flatMap((p) =>
    Array.from({ length: ATTACKS_PER_POOL }, (_, i) => `ATTACKER_${p}_${i + 1}`),
  ),
];

function parseEnv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && m[1] && m[2] !== undefined) out.set(m[1], m[2]);
  }
  return out;
}

export function keysExist(): boolean {
  return fs.existsSync(ENV_FILE);
}

/** Loads keys, creating any that are missing. Returns whether any were created. */
export function loadOrCreateAccounts(): { accounts: Accounts; created: string[] } {
  const env = keysExist() ? parseEnv(fs.readFileSync(ENV_FILE, "utf8")) : new Map<string, string>();
  const created: string[] = [];
  for (const n of names()) {
    const k = `PAWL_${n}_SECRET`;
    if (!env.has(k)) {
      env.set(k, Keypair.random().secret());
      created.push(n);
    }
  }
  if (created.length > 0) {
    const body = [
      "# TESTNET ONLY. Throwaway keys created by `npm run setup`. Worthless, never use on mainnet.",
      "# Gitignored. Delete this file and run setup again to start from new accounts.",
      ...[...env.entries()].map(([k, v]) => `${k}=${v}`),
      "",
    ].join("\n");
    fs.writeFileSync(ENV_FILE, body, { mode: 0o600 });
  }
  return { accounts: toAccounts(env), created };
}

export function loadAccounts(): Accounts {
  if (!keysExist()) {
    throw new Error("No .env.testnet found. Run `npm run setup` first.");
  }
  return toAccounts(parseEnv(fs.readFileSync(ENV_FILE, "utf8")));
}

function toAccounts(env: Map<string, string>): Accounts {
  const kp = (n: string): Keypair => {
    const s = env.get(`PAWL_${n}_SECRET`);
    if (!s) throw new Error(`.env.testnet is missing PAWL_${n}_SECRET. Run \`npm run setup\`.`);
    return Keypair.fromSecret(s);
  };
  const attackers = (p: "PLAIN" | "PAWL"): Keypair[] =>
    Array.from({ length: ATTACKS_PER_POOL }, (_, i) => kp(`ATTACKER_${p}_${i + 1}`));
  return {
    admin: kp("ADMIN"),
    honest: kp("HONEST"),
    sink: kp("SINK"),
    attackers: { plain: attackers("PLAIN"), pawl: attackers("PAWL") },
    limit: kp("LIMIT"),
  };
}

/** Every account that needs XLM to pay fees (all but the sink). */
export function fundedAccounts(a: Accounts): Keypair[] {
  return [a.admin, a.honest, a.limit, ...a.attackers.plain, ...a.attackers.pawl];
}
