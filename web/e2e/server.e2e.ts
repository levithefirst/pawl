/**
 * Tests for the live demo server's guard rails. Starts the real server with a
 * throwaway key file whose accounts do NOT match data/deployments.json, with
 * no key file, and with a key file that lacks a key, so it must refuse to run
 * every time, and never sends a transaction. Needs web/dist and the
 * testnet RPC (the server checks the network passphrase at start).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const NAMES = ["ADMIN", "HONEST", "SINK", "LIMIT", ...["PLAIN", "PAWL"].flatMap((p) => Array.from({ length: 7 }, (_, i) => `ATTACKER_${p}_${i + 1}`))];
const randomKeys = (names: string[]): string => names.map((n) => `PAWL_${n}_SECRET=${Keypair.random().secret()}`).join("\n") + "\n";

interface Running {
  base: string;
  log: () => string;
  stop: () => void;
}

/**
 * Starts the real server on a random port with a temporary key file holding
 * `keys`, or no key file at all when `keys` is undefined.
 */
async function startServer(keys: string | undefined): Promise<Running> {
  const port = 18000 + Math.floor(Math.random() * 1000);
  const base = `http://127.0.0.1:${port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pawl-keys-"));
  const envFile = path.join(dir, ".env.testnet");
  if (keys !== undefined) fs.writeFileSync(envFile, keys, { mode: 0o600 });
  const proc: ChildProcess = spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "web", "server", "server.ts")], {
    cwd: ROOT,
    env: { ...process.env, PAWL_ENV_FILE: envFile, PAWL_DEMO_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  proc.stdout?.on("data", (b) => (log += String(b)));
  proc.stderr?.on("data", (b) => (log += String(b)));
  const stop = (): void => {
    proc.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${base}/api/state`);
      if (r.ok) return { base, log: () => log, stop };
    } catch {
      // not up yet
    }
    if (proc.exitCode !== null) {
      stop();
      throw new Error(`server exited: ${log}`);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  stop();
  throw new Error(`server did not start: ${log}`);
}

let mismatched: Running;
let noFile: Running;
let missingKey: Running;
let BASE = "";

before(async () => {
  [mismatched, noFile, missingKey] = await Promise.all([
    // Valid keys, but not the accounts data/deployments.json was set up with.
    startServer(randomKeys(NAMES)),
    // No .env.testnet at all.
    startServer(undefined),
    // An older key file without the attack 7 accounts.
    startServer(randomKeys(NAMES.filter((n) => !n.endsWith("_7")))),
  ]);
  BASE = mismatched.base;
});

after(() => {
  for (const r of [mismatched, noFile, missingKey]) r?.stop();
});

for (const [label, get, reason] of [
  ["no .env.testnet", () => noFile, /No \.env\.testnet found\. Run npm run setup/],
  ["a .env.testnet without PAWL_ATTACKER_PLAIN_7_SECRET", () => missingKey, /missing PAWL_ATTACKER_PLAIN_7_SECRET\. Run npm run setup/],
] as const) {
  test(`with ${label} the server starts, says ready:false with the reason, and refuses /api/run with 503`, async () => {
    const srv = get();
    const s = (await (await fetch(`${srv.base}/api/state`)).json()) as { mode: string; ready: boolean; reason?: string };
    assert.equal(s.mode, "live");
    assert.equal(s.ready, false);
    assert.match(s.reason ?? "", reason);
    const r = await fetch(`${srv.base}/api/run`, { method: "POST" });
    assert.equal(r.status, 503);
    assert.match(((await r.json()) as { error: string }).error, /^Cannot run: .*Run npm run setup/);
    assert.equal((await fetch(`${srv.base}/`)).status, 200, "the page is still served");
  });
}

test("/api/state says ready:false with a reason when the keys do not match the deployment", async () => {
  const s = (await (await fetch(`${BASE}/api/state`)).json()) as { mode: string; ready: boolean; reason?: string };
  assert.equal(s.mode, "live");
  assert.equal(s.ready, false);
  assert.match(s.reason ?? "", /do not match the accounts in data\/deployments\.json/);
});

test("/api/run refuses to run with mismatched keys", async () => {
  const r = await fetch(`${BASE}/api/run`, { method: "POST" });
  assert.equal(r.status, 503);
  assert.match(((await r.json()) as { error: string }).error, /^Cannot run:/);
});

for (const [label, body] of [
  ["empty", ""],
  ["null", "null"],
  ["not JSON", "this is not json"],
  ["a number", "42"],
  ["no attacks", "{}"],
  ["a bad hash", JSON.stringify({ attacks: [{ hash: "abc" }] })],
  ["a null row", JSON.stringify({ attacks: [null] })],
] as const) {
  test(`/api/verify answers 400 with a JSON error for ${label}`, async () => {
    const r = await fetch(`${BASE}/api/verify`, { method: "POST", headers: { "content-type": "application/json" }, body });
    assert.equal(r.status, 400);
    assert.match(r.headers.get("content-type") ?? "", /application\/json/);
    const j = (await r.json()) as { error: string };
    assert.match(j.error, /^expected a JSON replay result/);
  });
}

test("HEAD / answers 200 with no body", async () => {
  const r = await fetch(`${BASE}/`, { method: "HEAD" });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /text\/html/);
  assert.equal((await r.text()).length, 0);
});

test("GET /judges serves the judges page", async () => {
  const r = await fetch(`${BASE}/judges`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<h1 id="h1">Judge Pawl in two minutes<\/h1>/);
});

test("GET / serves the page", async () => {
  const r = await fetch(`${BASE}/`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Run the Dec 6 attack/);
  assert.match(html, /<meta name="pawl-server" content="live" \/>/, "marked live so the page asks /api/state");
});
