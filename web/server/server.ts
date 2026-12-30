/**
 * npm run demo: local live demo server (Stellar TESTNET only).
 *
 * Serves the built page from web/dist and three endpoints:
 *   GET  /api/state   tells the page it is in live mode, and whether it can run
 *                     (ready:false with a reason if the keys do not match
 *                     data/deployments.json)
 *   POST /api/run     runs the replay and streams progress as NDJSON
 *   POST /api/verify  re-checks a run's hashes against the RPC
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
import { loadAccounts, type Accounts } from "../../scripts/lib/keys.ts";
import { atSeed, readPool, resetPools } from "../../scripts/lib/pools.ts";
import { NeedsReset, runReplay, type ReplayResults } from "../../scripts/lib/replay-core.ts";
import { verifyResults } from "../../scripts/lib/verify.ts";

/** A readable message for anything thrown, including the plain objects some RPC errors are. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null) {
    const o = e as { message?: unknown; error?: unknown; status?: unknown };
    if (typeof o.message === "string") return o.message;
    try {
      return JSON.stringify(e, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 400);
    } catch {
      return Object.prototype.toString.call(e);
    }
  }
  return String(e);
}

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const PORT = Number(process.env.PAWL_DEMO_PORT ?? 8787);
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".md": "text/markdown; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

const d = loadDeployments();

/**
 * The throwaway keys, or why they could not be read. A missing .env.testnet,
 * or one without a key this version needs (an older file from before attack
 * 7, say), must not stop the server: the page then offers the recorded run.
 */
let a: Accounts | undefined;
let keysLoadProblem: string | undefined;
try {
  a = loadAccounts();
} catch (e) {
  const why = errorMessage(e).replace(/\s*Run `npm run setup`( first)?\.?$/, "");
  keysLoadProblem = `${why.replace(/\.$/, "")}. Run npm run setup to create the keys and deploy.`;
}

/**
 * Why this server cannot run, or undefined if it can. The keys in
 * .env.testnet must be the accounts data/deployments.json was set up with:
 * other keys cannot sign for the pools' admin or the attacker accounts.
 */
function keysProblem(): string | undefined {
  if (!a) return keysLoadProblem;
  const want = [d.accounts.admin, d.accounts.honest, d.accounts.limit, ...d.accounts.attackers.plain, ...d.accounts.attackers.pawl];
  const have = [a.admin, a.honest, a.limit, ...a.attackers.plain, ...a.attackers.pawl].map((k) => k.publicKey());
  const same = want.length === have.length && want.every((w, i) => w === have[i]);
  return same
    ? undefined
    : "the keys in .env.testnet do not match the accounts in data/deployments.json. Run npm run setup to deploy with your keys.";
}
const KEYS_PROBLEM = keysProblem();
let running = false;

/** The keys, once KEYS_PROBLEM has been checked. */
function keys(): Accounts {
  if (!a) throw new Error(KEYS_PROBLEM ?? "no keys");
  return a;
}
/** Pending re-seed of the pools after a run, so the next press starts at once. */
let resetting: Promise<void> | undefined;

function log(s: string): void {
  console.log(`[${new Date().toISOString().slice(11, 19)} UTC] ${s}`);
}

function startReset(reason: string): void {
  if (resetting) return;
  log(`re-seeding pools (${reason})`);
  resetting = resetPools(d, keys())
    .then((r) => log(`pools ready (${r.txs.length} transactions)`))
    .catch((e: unknown) => log(`reset failed: ${errorMessage(e)}`))
    .finally(() => {
      resetting = undefined;
    });
}

async function poolsReady(): Promise<boolean> {
  const [p, g] = await Promise.all([readPool(d, d.contracts.plain.id), readPool(d, d.contracts.pawl.id)]);
  return atSeed(p) && atSeed(g);
}

async function handleRun(res: http.ServerResponse): Promise<void> {
  if (KEYS_PROBLEM) {
    sendJson(res, 503, { error: `Cannot run: ${KEYS_PROBLEM}` });
    return;
  }
  if (running) {
    sendJson(res, 409, { error: "A run is already in progress. Try again in a few seconds." });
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
      results = await runReplay(send, { d, a: keys() });
    } catch (e) {
      if (!(e instanceof NeedsReset)) throw e;
      send({ type: "stage", message: "Re-seeding the pools first" });
      await resetPools(d, keys());
      results = await runReplay(send, { d, a: keys() });
    }
    log(`run done: ${results.summary.proofLine}`);
    startReset("after a run");
  } catch (e) {
    const message = errorMessage(e);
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

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
}

const BAD_VERIFY_BODY = "expected a JSON replay result: an object with an attacks array of 64 character hex hashes";

async function handleVerify(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  let body: string;
  try {
    body = await readBody(req);
  } catch {
    sendJson(res, 413, { error: "request too large" });
    return;
  }
  let file: ReplayResults;
  try {
    file = JSON.parse(body) as ReplayResults;
  } catch {
    sendJson(res, 400, { error: BAD_VERIFY_BODY });
    return;
  }
  if (
    file === null ||
    typeof file !== "object" ||
    !Array.isArray(file.attacks) ||
    file.attacks.length === 0 ||
    file.attacks.some((x) => x === null || typeof x !== "object" || typeof x.hash !== "string" || !/^[0-9a-f]{64}$/.test(x.hash))
  ) {
    sendJson(res, 400, { error: BAD_VERIFY_BODY });
    return;
  }
  // Check against this server's own deployment, never contract ids sent by the page.
  file.contracts = d.contracts;
  const lines = await verifyResults(file);
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(lines));
}

/** The page, marked as served by this live server so it asks /api/state. */
function pageHtml(): Buffer {
  const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
  return Buffer.from(html.replace('<meta name="pawl-server" content="none" />', '<meta name="pawl-server" content="live" />'));
}

function serveStatic(url: string, res: http.ServerResponse, headOnly = false): void {
  const rel = decodeURIComponent(url.split("?")[0] ?? "/");
  const file = path.normalize(path.join(DIST, rel === "/" ? "index.html" : rel === "/judges" ? "judges.html" : rel));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    return;
  }
  if (file === path.join(DIST, "index.html")) {
    const body = pageHtml();
    res.writeHead(200, { "content-type": MIME[".html"], "content-length": body.length, "cache-control": "no-store" });
    res.end(headOnly ? undefined : body);
    return;
  }
  res.writeHead(200, {
    "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
    "content-length": fs.statSync(file).size,
  });
  if (headOnly) res.end();
  else fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = req.url ?? "/";
  const done = (p: Promise<void>): void => {
    p.catch((e: unknown) => {
      log(`request failed: ${errorMessage(e)}`);
      if (!res.headersSent) sendJson(res, 500, { error: "internal error, see the server log" });
      else res.end();
    });
  };
  if (url === "/api/state" && req.method === "GET") {
    if (KEYS_PROBLEM) {
      sendJson(res, 200, { mode: "live", ready: false, reason: KEYS_PROBLEM, running, network: "testnet" });
      return;
    }
    done(
      poolsReady()
        .then((atSeedNow) => sendJson(res, 200, { mode: "live", ready: true, poolsAtSeed: atSeedNow, running, network: "testnet" }))
        .catch((e: unknown) =>
          sendJson(res, 200, {
            mode: "live",
            ready: false,
            reason: `could not read the pools from the testnet RPC (${errorMessage(e)}).`,
            running,
            network: "testnet",
          }),
        ),
    );
  } else if (url === "/api/run" && req.method === "POST") {
    done(handleRun(res));
  } else if (url === "/api/verify" && req.method === "POST") {
    done(handleVerify(req, res));
  } else if (req.method === "GET" || req.method === "HEAD") {
    serveStatic(url, res, req.method === "HEAD");
  } else {
    res.writeHead(405).end();
  }
});

async function main(): Promise<void> {
  await assertTestnet();
  if (!fs.existsSync(path.join(DIST, "index.html"))) throw new Error("web/dist is missing. Run `npm run demo` (it builds first).");
  if (KEYS_PROBLEM) log(`NOT READY: ${KEYS_PROBLEM} The page will offer the recorded run only.`);
  else if (!(await poolsReady())) startReset("pools were not at their starting reserves");
  server.listen(PORT, "127.0.0.1", () => {
    log(`Pawl live demo on Stellar TESTNET: http://localhost:${PORT}`);
    log("Throwaway testnet keys stay in this process. Press Ctrl+C to stop.");
  });
}

main().catch((e: unknown) => {
  console.error(errorMessage(e));
  process.exit(1);
});
