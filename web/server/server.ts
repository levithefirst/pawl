/**
 * npm run demo: local live demo server (Stellar TESTNET only).
 *
 * Serves the built page from web/dist and three endpoints:
 *   GET  /api/state   tells the page it is in live mode, and whether pools are ready
 *   POST /api/run     runs the replay and streams progress as NDJSON
 *   POST /api/verify  re-checks a run's 12 hashes against the RPC
 *
 * The throwaway testnet keys in .env.testnet stay in this process. They are
 * never sent to the page. Binds to 127.0.0.1 only.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertTestnet } from "../../scripts/lib/chain.ts";
import { loadDeployments } from "../../scripts/lib/deployments.ts";
import { loadAccounts } from "../../scripts/lib/keys.ts";
import { atSeed, readPool, resetPools } from "../../scripts/lib/pools.ts";
import { NeedsReset, runReplay, type ReplayResults } from "../../scripts/lib/replay-core.ts";
import { verifyResults } from "../../scripts/lib/verify.ts";

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const PORT = Number(process.env.PAWL_DEMO_PORT ?? 8787);
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

const d = loadDeployments();
const a = loadAccounts();
let running = false;
/** Pending re-seed of the pools after a run, so the next press starts at once. */
let resetting: Promise<void> | undefined;

function log(s: string): void {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
}

function startReset(reason: string): void {
  if (resetting) return;
  log(`re-seeding pools (${reason})`);
  resetting = resetPools(d, a)
    .then((r) => log(`pools ready (${r.txs.length} transactions)`))
    .catch((e: unknown) => log(`reset failed: ${e instanceof Error ? e.message : String(e)}`))
    .finally(() => {
      resetting = undefined;
    });
}

async function poolsReady(): Promise<boolean> {
  const [p, g] = await Promise.all([readPool(d, d.contracts.plain.id), readPool(d, d.contracts.pawl.id)]);
  return atSeed(p) && atSeed(g);
}

async function handleRun(res: http.ServerResponse): Promise<void> {
  if (running) {
    res.writeHead(409, { "content-type": "text/plain" }).end("A run is already in progress. Try again in a few seconds.");
    return;
  }
  running = true;
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
  const send = (o: unknown): void => {
    res.write(JSON.stringify(o) + "\n");
  };
  try {
    if (resetting) {
      send({ type: "stage", message: "Getting the pools ready (re-seeding after the last run)" });
      await resetting;
    }
    let results: ReplayResults;
    try {
      results = await runReplay(send, { d, a });
    } catch (e) {
      if (!(e instanceof NeedsReset)) throw e;
      send({ type: "stage", message: "Re-seeding the pools first" });
      await resetPools(d, a);
      results = await runReplay(send, { d, a });
    }
    log(`run done: ${results.summary.proofLine}`);
    startReset("after a run");
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    log(`run failed: ${message}`);
    send({ type: "error", message });
    startReset("after a failed run");
  } finally {
    running = false;
    res.end();
  }
}

async function readBody(req: http.IncomingMessage, limit = 200_000): Promise<string> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error("request too large");
  }
  return body;
}

async function handleVerify(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const file = JSON.parse(await readBody(req)) as ReplayResults;
  if (!Array.isArray(file.attacks) || file.attacks.some((x) => !/^[0-9a-f]{64}$/.test(x.hash))) {
    res.writeHead(400, { "content-type": "text/plain" }).end("expected a replay result with 64 character hashes");
    return;
  }
  // Check against this server's own deployment, never contract ids sent by the page.
  file.contracts = d.contracts;
  const lines = await verifyResults(file);
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(lines));
}

function serveStatic(url: string, res: http.ServerResponse): void {
  const rel = decodeURIComponent(url.split("?")[0] ?? "/");
  const file = path.normalize(path.join(DIST, rel === "/" ? "index.html" : rel));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    return;
  }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = req.url ?? "/";
  const done = (p: Promise<void>): void => {
    p.catch((e: unknown) => {
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
      res.end(e instanceof Error ? e.message : String(e));
    });
  };
  if (url === "/api/state" && req.method === "GET") {
    done(
      poolsReady().then((ready) => {
        res
          .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
          .end(JSON.stringify({ mode: "live", ready, running, network: "testnet" }));
      }),
    );
  } else if (url === "/api/run" && req.method === "POST") {
    done(handleRun(res));
  } else if (url === "/api/verify" && req.method === "POST") {
    done(handleVerify(req, res));
  } else if (req.method === "GET") {
    serveStatic(url, res);
  } else {
    res.writeHead(405).end();
  }
});

async function main(): Promise<void> {
  await assertTestnet();
  if (!fs.existsSync(path.join(DIST, "index.html"))) throw new Error("web/dist is missing. Run `npm run demo` (it builds first).");
  if (!(await poolsReady())) startReset("pools were not at their starting reserves");
  server.listen(PORT, "127.0.0.1", () => {
    log(`Pawl live demo on Stellar TESTNET: http://localhost:${PORT}`);
    log("Throwaway testnet keys stay in this process. Press Ctrl+C to stop.");
  });
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
