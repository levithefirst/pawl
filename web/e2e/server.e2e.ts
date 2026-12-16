/**
 * Tests for the live demo server's guard rails. Starts the real server with a
 * throwaway key file whose accounts do NOT match data/deployments.json, so it
 * must refuse to run, and never sends a transaction. Needs web/dist and the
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
const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
let proc: ChildProcess;
let tmp: string;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pawl-keys-"));
  const envFile = path.join(tmp, ".env.testnet");
  const names = ["ADMIN", "HONEST", "SINK", ...["PLAIN", "PAWL"].flatMap((p) => Array.from({ length: 7 }, (_, i) => `ATTACKER_${p}_${i + 1}`))];
  fs.writeFileSync(envFile, names.map((n) => `PAWL_${n}_SECRET=${Keypair.random().secret()}`).join("\n") + "\n", { mode: 0o600 });
  proc = spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "web", "server", "server.ts")], {
    cwd: ROOT,
    env: { ...process.env, PAWL_ENV_FILE: envFile, PAWL_DEMO_PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  proc.stdout?.on("data", (b) => (log += String(b)));
  proc.stderr?.on("data", (b) => (log += String(b)));
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/state`);
      if (r.ok) return;
    } catch {
      // not up yet
    }
    if (proc.exitCode !== null) throw new Error(`server exited: ${log}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`server did not start: ${log}`);
});

after(() => {
  proc?.kill();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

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

test("GET / serves the page", async () => {
  const r = await fetch(`${BASE}/`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Run the Dec 6 attack/);
});
