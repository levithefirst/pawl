/**
 * Browser tests for the demo page, against the static build in web/dist
 * (run `npm run build:web` first; `npm run test:e2e` does). /api/state is
 * answered by Playwright, so no live server or keys are needed.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { REPO_PUBLIC, rewriteRepoLinks } from "../site.config.ts";
import { recordedTransactions } from "../../scripts/lib/recorded-txs.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST = path.join(ROOT, "web", "dist");
const AXE = fs.readFileSync(path.join(ROOT, "node_modules", "axe-core", "axe.min.js"), "utf8");
const recorded = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "replay-results.json"), "utf8")) as {
  summary: { proofLine: string; pawlAttempts: number };
  attacks: unknown[];
};
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

let server: http.Server;
let base = "";
let browser: Browser;

before(async () => {
  if (!fs.existsSync(path.join(DIST, "index.html"))) throw new Error("web/dist missing: run npm run build:web");
  server = http.createServer((req, res) => {
    const rel = (req.url ?? "/").split("?")[0]!;
    const file = path.join(DIST, rel === "/" ? "index.html" : rel === "/judges" ? "judges.html" : rel);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end("Not found");
      return;
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

/** The page is dark unless light is saved, so a theme is set the way a visitor would: by a saved choice. */
async function open(width: number, height: number, scheme: "light" | "dark" = "dark"): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme });
  await ctx.addInitScript((t) => {
    try {
      localStorage.setItem("pawl-theme", t);
    } catch {
      // ignore
    }
  }, scheme);
  return ctx.newPage();
}

/** Serve the page the way the local demo server does: marked live, so it asks /api/state. */
async function asLiveServer(page: Page): Promise<void> {
  const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8").replace('content="none"', 'content="live"');
  await page.route(base, (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
}

test("Run stays disabled until mode detection finishes, then the page says live only in live mode", async () => {
  const page = await open(390, 844);
  await asLiveServer(page);
  // A slow live server: /api/state answers after 800 ms.
  await page.route("**/api/state", async (route) => {
    await new Promise((r) => setTimeout(r, 800));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ mode: "live", ready: true }) });
  });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(100);
  assert.equal(await page.isDisabled("#run"), true, "disabled at 100 ms");
  assert.match((await page.textContent("#pill")) ?? "", /^Recorded testnet run/);
  await page.click("#run", { force: true, timeout: 1000 }).catch(() => undefined);
  assert.equal((await page.textContent("#run-status"))?.trim(), "", "a click while disabled starts nothing");
  await page.waitForFunction(() => !(document.getElementById("run") as HTMLButtonElement).disabled, null, { timeout: 5000 });
  assert.equal(await page.textContent("#pill"), "Free live demo. No wallet. No login.");
  assert.match((await page.textContent("#mode-note")) ?? "", /^Live on Stellar testnet/);
  await page.context().close();
});

test("a live run's time is measured on the page from the click to the last result", async () => {
  const page = await open(1280, 900);
  await asLiveServer(page);
  await page.route("**/api/state", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ mode: "live", ready: true }) }));
  // The fake server answers after 1.5 s; its own duration (1.0 s) is less than what a stopwatch sees.
  const results = { ...recorded, durationMs: 1000 };
  const body = [...recorded.attacks.map((a) => ({ type: "result", result: a })), { type: "done", results }].map((e) => JSON.stringify(e)).join("\n") + "\n";
  await page.route("**/api/run", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body });
  });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !(document.getElementById("run") as HTMLButtonElement).disabled);
  await page.click("#run");
  await page.waitForFunction(() => /Finished in/.test(document.getElementById("run-status")?.textContent ?? ""), null, { timeout: 10000 });
  const text = (await page.textContent("#run-status")) ?? "";
  const m = /Finished in (\d+\.\d) s, timed on this page from your click to the last result\. The replay's own clock on the server, from its first transaction, read 1\.0 s\./.exec(text);
  assert.ok(m, text);
  assert.ok(Number(m[1]) >= 1.5, `page time ${m[1]} s should include the 1.5 s wait`);
  await page.context().close();
});

test("static build with no server: recorded, no /api calls, no console errors, no npm run demo note", async () => {
  const page = await open(390, 844);
  const api: string[] = [];
  const failed: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/")) api.push(r.url());
  });
  page.on("response", (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
  });
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForFunction(() => !(document.getElementById("run") as HTMLButtonElement).disabled, null, { timeout: 5000 });
  assert.equal(await page.textContent("#pill"), "Recorded testnet run. No wallet. No login.");
  const note = (await page.textContent("#mode-note")) ?? "";
  assert.match(note, /^Recorded testnet run from /);
  assert.doesNotMatch(note, /npm run demo/);
  assert.doesNotMatch((await page.textContent(".hero")) ?? "", /\blive on\b/i);
  await page.click("#run");
  await page.waitForFunction(() => /Played back in/.test(document.getElementById("run-status")?.textContent ?? ""), null, { timeout: 10000 });
  assert.deepEqual(api, [], "no /api requests");
  assert.deepEqual(failed, [], "no failed requests");
  assert.deepEqual(errors, [], "no console errors");
  await page.context().close();
});

test("now that REPO_PUBLIC is true the built page has the live GitHub links, and the switch can still turn them off", async () => {
  const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
  assert.equal(REPO_PUBLIC, true);
  assert.match(html, /<a href="https:\/\/github\.com\/levithefirst\/pawl\/blob\/main\/docs\/INTEGRATE\.md">docs\/INTEGRATE\.md<\/a>/);
  assert.doesNotMatch(html, /data-repo/);
  assert.doesNotMatch(html, /private for now/);
  const src = fs.readFileSync(path.join(ROOT, "web", "index.html"), "utf8");
  const off = rewriteRepoLinks(src, false);
  assert.doesNotMatch(off, /href="https:\/\/github\.com/);
  assert.match(off, /<span class="repo-path">docs\/INTEGRATE\.md<\/span> \(in the repository, which is private for now\)/);
});

test("the built page works from any folder: every asset path is relative", async () => {
  const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
  const local = refs.filter((r) => !/^(https?:|#|mailto:)/.test(r));
  assert.ok(local.length > 0);
  for (const r of local) assert.match(r, /^\.\//, `relative path: ${r}`);
});

test("a live server that is not ready says why and offers the recorded run", async () => {
  const page = await open(390, 844);
  await asLiveServer(page);
  await page.route("**/api/state", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ mode: "live", ready: false, reason: "keys do not match." }) }),
  );
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !(document.getElementById("run") as HTMLButtonElement).disabled);
  assert.match((await page.textContent("#mode-note")) ?? "", /cannot send transactions: keys do not match\./);
  assert.equal(await page.textContent("#pill"), "Recorded testnet run. No wallet. No login.");
  await page.context().close();
});

test("on load both verdicts and the Proof Line show at once, labelled, in the Live proof section right after the hero", async () => {
  const page = await open(390, 844);
  const t0 = Date.now();
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => /Refused/.test(document.getElementById("vcard-pawl-word")?.textContent ?? ""));
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `summary shown after ${ms} ms`);
  assert.match((await page.textContent("#verdict-label")) ?? "", /^Last verified run: .*ledgers \d+ to \d+\.$/);
  assert.equal(await page.textContent("#proof-line"), recorded.summary.proofLine);
  assert.match((await page.textContent("#vcard-plain-word")) ?? "", /Drained/);
  assert.equal(await page.textContent("#vcard-pawl-word"), `Refused ${recorded.summary.pawlAttempts} of ${recorded.summary.pawlAttempts}`);
  const placed = await page.evaluate(() => {
    const live = document.getElementById("live")!;
    return {
      // The compact "How it's built" strip sits between the hero and Live proof.
      afterHero: document.querySelector(".hero")!.nextElementSibling === document.getElementById("built") && document.getElementById("built")!.nextElementSibling === live,
      inLive: ["vcard-plain", "vcard-pawl", "proof-line", "pool-plain", "pool-pawl", "run-status", "mode-note"].every((id) => live.contains(document.getElementById(id))),
      inHero: !!document.querySelector(".hero .vcard, .hero .proof-line, .hero #mode-note"),
    };
  });
  assert.deepEqual(placed, { afterHero: true, inLive: true, inHero: false });
  await page.context().close();
});

test("the hero: three things on the left, sans type, a white pill, and the chart from the 10% cap run", async () => {
  const capped = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "outside-capped-replay.json"), "utf8")) as {
    results: { copy: string; payout?: string }[];
    summary: { upstream: { xlmLost: string }; pawl: { refused: number } };
  };
  const page = await open(1440, 900);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#chart-plot svg");
  const h = await page.evaluate(() => {
    const copy = document.querySelector(".hero-copy")!;
    const run = getComputedStyle(document.getElementById("run")!);
    return {
      kids: [...copy.children].map((e) => e.tagName.toLowerCase() + (e.className ? "." + e.className : "")),
      h1: document.getElementById("h1")!.textContent,
      fonts: ["#h1", ".sub", "#run", ".nav-links a"].map((sel) => getComputedStyle(document.querySelector(sel)!).fontFamily),
      runBg: run.backgroundColor,
      runColor: run.color,
      bg: getComputedStyle(document.body).backgroundColor,
      chartText: document.getElementById("chart-plot")!.textContent,
      paths: document.querySelectorAll("#chart-plot path.line").length,
    };
  });
  assert.deepEqual(h.kids, ["h1", "p.sub", "div.actions"]);
  assert.equal(h.h1, "A 5-line swap guard for Soroban pools.");
  for (const f of h.fonts) assert.match(f, /^"IBM Plex Sans"/);
  assert.equal(h.bg, "rgb(0, 0, 0)");
  assert.equal(h.runBg, "rgb(255, 255, 255)");
  assert.equal(h.runColor, "rgb(0, 0, 0)");
  assert.equal(h.paths, 2);
  // The total on the chart is the recorded loss, and the sum of the 20 recorded payouts.
  const sum = capped.results.filter((r) => r.copy === "upstream").reduce((t, r) => t + BigInt(r.payout ?? "0"), 0n);
  assert.equal(sum.toString(), capped.summary.upstream.xlmLost);
  assert.match(h.chartText ?? "", /623\.1105179 XLM/);
  assert.match(h.chartText ?? "", /0\.0000000 XLM/);
  assert.match(h.chartText ?? "", new RegExp(`${capped.summary.pawl.refused} of 20 refused #333`));
  await page.context().close();
});

test("the hero lead says the drain, the guard and the probe, and a Watch 1:18 demo link points at the video", async () => {
  const page = await open(1440, 900);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const h = await page.evaluate(() => {
    const demo = document.getElementById("demo-link") as HTMLAnchorElement;
    return { sub: document.querySelector(".sub")!.textContent, demo: demo.textContent, href: demo.href, rel: demo.rel, inHero: !!document.querySelector(".hero .actions #demo-link") };
  });
  assert.equal(h.sub, "Six Aquarius pools lost about $119,600 on 6 Dec 2026 to deposits that never arrived. This crate cancels a swap like that, and a live probe checks a token before you list it.");
  assert.equal(h.demo, "Watch 1:18 demo");
  assert.equal(h.href, "https://youtu.be/ffYErOgxHWE");
  assert.match(h.rel, /noopener/);
  assert.equal(h.inHero, true);
  await page.context().close();
});

test("How it's built names the real stack, and the names match the repo", async () => {
  const cargo = fs.readFileSync(path.join(ROOT, "Cargo.toml"), "utf8");
  assert.match(cargo, /soroban-sdk = "=30\.0\.0"/);
  assert.match(fs.readFileSync(path.join(ROOT, "docs", "DEVELOPMENT.md"), "utf8"), /wasm32v1-none/);
  assert.match(fs.readFileSync(path.join(ROOT, "crates", "pawl_guard", "src", "lib.rs"), "utf8"), /token::Client::new/);
  const page = await open(1440, 900);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const items = await page.$$eval("#built .stack-list li", (els) => els.map((e) => e.textContent!.trim()));
  assert.deepEqual(items, [
    "Rust",
    "soroban-sdk 30.0.0",
    "wasm32v1-none",
    "Soroban token::Client balance check around the transfer",
    "Contract error and atomic rollback",
    "Stellar Soroban testnet RPC",
  ]);
  const fits = (await page.textContent("#fits")) ?? "";
  assert.match(fits, /Which tokens it fits/);
  assert.match(fits, /Fee-on-transfer/);
  assert.match(fits, /rebasing/);
  await page.context().close();
});

test("the on chain total on the page is the count computed from the data files", async () => {
  const verify = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "replay-verify.json"), "utf8")) as { allRecorded: { total: number; found: number; succeeded: number; failedOnChain: number } };
  const counted = recordedTransactions().hashes.length;
  assert.equal(verify.allRecorded.total, counted);
  const page = await open(1280, 800);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const text = (await page.textContent("#chain-total")) ?? "";
  const a = verify.allRecorded;
  assert.match(text, new RegExp(`^On chain: ${a.found} of ${counted} transactions recorded in this repository were re-read from Stellar testnet on `));
  assert.match(text, new RegExp(`${a.succeeded} succeeded and ${a.failedOnChain} refused swaps failed on chain by design`));
  assert.match(text, /npm run replay -- --verify$/);
  assert.equal(await page.evaluate(() => document.getElementById("live")!.contains(document.getElementById("chain-total"))), true);
  await page.context().close();
});

test("one canonical address, https://getpawl.vercel.app, and no stale one", async () => {
  const html = fs.readFileSync(path.join(ROOT, "web", "dist", "index.html"), "utf8");
  assert.match(html, /<link rel="canonical" href="https:\/\/getpawl\.vercel\.app\/"/);
  assert.match(html, /<meta property="og:url" content="https:\/\/getpawl\.vercel\.app\/"/);
  for (const f of ["web/dist/index.html", "README.md", "docs/DEVELOPMENT.md", "docs/INTEGRATE.md"]) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), "utf8"), /pawl-rho/, `${f} has the old address`);
  }
  assert.match(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"), /https:\/\/getpawl\.vercel\.app/);
});

test("the built site ships security headers for Vercel", () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "web", "dist", "vercel.json"), "utf8")) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
  const all = Object.fromEntries(cfg.headers.filter((h) => h.source === "/(.*)").flatMap((h) => h.headers.map((x) => [x.key, x.value])));
  assert.equal(all["X-Content-Type-Options"], "nosniff");
  assert.equal(all["X-Frame-Options"], "DENY");
  assert.equal(all["Referrer-Policy"], "strict-origin-when-cross-origin");
});

for (const [w, hgt] of [
  [390, 844],
  [1280, 800],
] as const) {
  for (const scheme of ["dark", "light"] as const) {
    test(`the Phoenix chart ends inside the first screen at ${w}x${hgt} ${scheme}, with no console errors or failed requests`, async () => {
      const page = await open(w, hgt, scheme);
      const problems: string[] = [];
      page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
      page.on("pageerror", (e) => problems.push(`pageerror: ${String(e)}`));
      page.on("requestfailed", (r) => problems.push(`failed: ${r.url()}`));
      page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()}: ${r.url()}`));
      await page.goto(base, { waitUntil: "networkidle" });
      await page.waitForSelector("#chart-plot svg");
      const m = await page.evaluate(() => {
        const svg = document.querySelector("#chart-plot svg")!.getBoundingClientRect();
        const lowest = Math.max(...[...document.querySelectorAll("#chart-plot text")].map((e) => e.getBoundingClientRect().bottom));
        return { top: svg.top, bottom: svg.bottom, lowest, vh: window.innerHeight, over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      assert.ok(m.top >= 0 && m.bottom <= m.vh && m.lowest <= m.vh, `chart not inside the first screen: ${JSON.stringify(m)}`);
      assert.equal(m.over, 0);
      assert.deepEqual(problems, []);
      await page.context().close();
    });
  }
}

test("dark by default, a saved light theme wins, and the toggle saves the choice", async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: "domcontentloaded" });
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(0, 0, 0)", "dark with no saved choice, even on a light system");
  await page.click("#theme-toggle");
  assert.equal(await page.evaluate(() => localStorage.getItem("pawl-theme")), "light");
  await page.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(255, 255, 255)", "saved light is kept");
  await ctx.close();
});

for (const [w, hgt] of [
  [390, 844],
  [1440, 900],
] as const) {
  for (const scheme of ["dark", "light"] as const) {
    test(`no horizontal overflow at ${w}px ${scheme}`, async () => {
      const page = await open(w, hgt, scheme);
      await page.goto(base, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#chart-plot svg");
      const over = await page.evaluate(() => {
        const W = document.documentElement.clientWidth;
        const bad = [...document.querySelectorAll("body *")]
          .filter((e) => {
            const r = e.getBoundingClientRect();
            return r.width > 0 && r.right > W + 1 && !e.closest(".table-scroll, pre, .skip");
          })
          .map((e) => `${e.tagName}#${e.id}.${String(e.className)}`);
        return { scroll: document.documentElement.scrollWidth, W, bad: bad.slice(0, 5) };
      });
      assert.equal(over.scroll, over.W, JSON.stringify(over));
      assert.deepEqual(over.bad, []);
      await page.context().close();
    });
  }
}

test("the ordinary pool bar is not green before the run", async () => {
  for (const scheme of ["light", "dark"] as const) {
    const page = await open(390, 844, scheme);
    await page.goto(base, { waitUntil: "domcontentloaded" });
    const [fill, green] = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--verified)";
      document.body.appendChild(probe);
      return [getComputedStyle(document.getElementById("plain-fill")!).backgroundColor, getComputedStyle(probe).color];
    });
    assert.notEqual(fill, green, `${scheme}: bar is ${fill}`);
    await page.context().close();
  }
});

test("recorded playback: first refusal in about 3 s, done in under 8 s", async () => {
  const page = await open(390, 844);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !(document.getElementById("run") as HTMLButtonElement).disabled);
  const t0 = Date.now();
  await page.click("#run");
  await page.waitForSelector("#pawl-log li.ok-refused", { timeout: 8000 });
  const first = (Date.now() - t0) / 1000;
  await page.waitForFunction(() => /Played back in/.test(document.getElementById("run-status")?.textContent ?? ""), null, { timeout: 10000 });
  const done = (Date.now() - t0) / 1000;
  console.log(`  recorded playback at 390px: first refusal ${first.toFixed(2)} s, done ${done.toFixed(2)} s`);
  assert.ok(first <= 3.5, `first refusal at ${first} s`);
  assert.ok(done < 8, `done at ${done} s`);
  assert.equal(await page.textContent("#proof-line"), recorded.summary.proofLine);
  await page.context().close();
});

for (const [w, h] of [
  [390, 844],
  [1280, 900],
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    for (const phase of ["on load", "after the recorded run"] as const) {
      test(`axe at ${w}px ${scheme} ${phase}: no serious or critical violations`, async () => {
        const page = await open(w, h, scheme);
        await page.goto(base, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => !(document.getElementById("run") as HTMLButtonElement).disabled);
        if (phase === "after the recorded run") {
          await page.click("#run");
          await page.waitForFunction(() => /Played back in/.test(document.getElementById("run-status")?.textContent ?? ""), null, { timeout: 10000 });
          assert.equal(await page.locator("#plain-log a, #pawl-log a").count(), recorded.attacks.length, "every transaction row has its link");
        }
        await page.addScriptTag({ content: AXE });
        const res = (await page.evaluate(async () => {
          const r = await (window as unknown as { axe: { run: () => Promise<{ violations: { id: string; impact: string; nodes: unknown[] }[] }> } }).axe.run();
          return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
        })) as { id: string; impact: string; nodes: number }[];
        console.log(`  axe ${w}px ${scheme} ${phase}: ${res.length === 0 ? "0 violations" : JSON.stringify(res)}`);
        const serious = res.filter((v) => v.impact === "serious" || v.impact === "critical");
        assert.deepEqual(serious, []);
        await page.context().close();
      });
    }
  }
}

test("the outside proof shows every recorded Phoenix transaction, apart from the Proof Line", async () => {
  const outside = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "outside-replay.json"), "utf8")) as {
    results: { hash: string; link: string }[];
  };
  const page = await open(1280, 900);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelectorAll("#outside-table tbody tr").length > 0);
  assert.equal(await page.locator("#outside-table tbody tr").count(), 7);
  const hrefs = await page.locator("#outside-table a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  assert.deepEqual(new Set(hrefs), new Set(outside.results.map((r) => r.link)));
  assert.equal(await page.locator("#proof-table a[href*='/tx/']").count(), recorded.attacks.length);
  await page.context().close();
});

test("the 10% spread cap run shows all 20 swaps per copy with the recorded totals", async () => {
  const capped = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "outside-capped-replay.json"), "utf8")) as {
    spreadCapBps: number;
    results: { link: string }[];
    summary: { upstream: { paid: number }; pawl: { refused: number } };
  };
  assert.equal(capped.spreadCapBps, 1000);
  const page = await open(1280, 900);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelectorAll("#capped-table tbody tr").length > 0);
  assert.equal(await page.locator("#capped-table tbody tr").count(), 20);
  const hrefs = await page.locator("#capped-table a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  assert.deepEqual(new Set(hrefs), new Set(capped.results.map((r) => r.link)));
  const summary = (await page.textContent("#capped-summary")) ?? "";
  assert.match(summary, new RegExp(`paid ${capped.summary.upstream.paid} of 20`));
  assert.match(summary, new RegExp(`refused ${capped.summary.pawl.refused} of 20 with #333`));
  assert.match((await page.textContent("#outside-plain-count")) ?? "", /paid on 4 of 7 attacks and refused 3 by its own checks/);
  // Every XLM amount in the table has exactly 7 decimals (the payout of swap 2 is 45.351474 XLM, which must read 45.3514740).
  const cells = await page.locator("#capped-table tbody td:nth-child(2)").allTextContents();
  assert.match(cells[1] ?? "", /Paid 45\.3514740 XLM/);
  for (const c of cells) assert.match(c, /Paid \d[\d,]*\.\d{7} XLM/);
  // The command in the caption must never break at its dashes.
  assert.equal(await page.locator("#outside-source code.nowrap").first().evaluate((el) => getComputedStyle(el).whiteSpace), "nowrap");
  await page.context().close();
});

test("next to the Proof Line, the balance() limit is called out of scope and linked", async () => {
  const page = await open(390, 844);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  assert.match((await page.textContent("#proof-scope")) ?? "", /lies in balance\(\)/);
  assert.equal(await page.getAttribute("#proof-scope a", "href"), "#limit-fullliar");
  assert.match((await page.textContent("#limit-fullliar")) ?? "", /also lies in balance\(\)/);
  assert.match((await page.textContent("section[aria-labelledby='s3b']")) ?? "", /\+585 stroops/);
  await page.context().close();
});

/* ---------- live lookups: Horizon and the token probe ----------
 * In these tests the network answers are recorded ones, so CI does not depend
 * on a public node. PAWL_RECORD_RPC=1 records the RPC answers again. */

const RPC_FILE = path.join(ROOT, "web", "e2e", "fixtures", "rpc.json");
const RECORD = process.env.PAWL_RECORD_RPC === "1";
const rpcTape = (RECORD ? { now: Date.now(), answers: {} } : JSON.parse(fs.readFileSync(RPC_FILE, "utf8"))) as { now: number; answers: Record<string, unknown> };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

/** Fixed clock and fixed random bytes make the page ask exactly the recorded questions. */
async function withRecordedRpc(page: Page): Promise<string[]> {
  const unknown: string[] = [];
  await page.clock.setFixedTime(rpcTape.now);
  await page.addInitScript(() => {
    crypto.getRandomValues = ((a: Uint8Array) => a.fill(7)) as typeof crypto.getRandomValues;
  });
  await page.route(/sorobanrpc\.com|soroban-testnet\.stellar\.org|lightsail\.network|gateway\.fm/, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const { id, method, params } = JSON.parse(req.postData()!) as { id: unknown; method: string; params?: unknown };
    const key = createHash("sha256").update(`${new URL(req.url()).host} ${method} ${JSON.stringify(params ?? null)}`).digest("hex").slice(0, 16);
    if (RECORD) {
      const res = await fetch(req.url(), { method: "POST", headers: { "content-type": "application/json" }, body: req.postData()! });
      const { id: _drop, ...rest } = (await res.json()) as { id: unknown };
      rpcTape.answers[key] = rest;
    }
    const answer = rpcTape.answers[key] as object | undefined;
    if (!answer) unknown.push(`${method} ${key}`);
    return route.fulfill({ status: answer ? 200 : 500, headers: CORS, contentType: "application/json", body: JSON.stringify({ ...answer, id }) });
  });
  return unknown;
}

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
  page.on("pageerror", (e) => problems.push(`pageerror: ${String(e)}`));
  page.on("requestfailed", (r) => problems.push(`failed: ${r.url()}`));
  page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()}: ${r.url()}`));
  return problems;
}

/** Horizon as recorded, with chosen hashes missing or answering the wrong way. */
async function withHorizon(page: Page, missing: string[] = [], flipped: string[] = []): Promise<Set<string>> {
  const asked = new Set<string>();
  const { refused } = recordedTransactions();
  await page.route("https://horizon-testnet.stellar.org/transactions/*", (route) => {
    const hash = route.request().url().split("/").pop()!;
    asked.add(hash);
    if (missing.includes(hash)) return route.fulfill({ status: 404, headers: CORS, contentType: "application/json", body: "{}" });
    const successful = refused.includes(hash) === flipped.includes(hash);
    return route.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ hash, successful, ledger: 1 }) });
  });
  return asked;
}
async function runHorizon(page: Page): Promise<{ state: string; count: string }> {
  await page.click("#horizon [data-hz-run]");
  await page.waitForFunction(() => /pass|fail/.test(document.getElementById("horizon")!.dataset.state ?? ""), null, { timeout: 20000 });
  return page.evaluate(() => ({ state: document.getElementById("horizon")!.dataset.state!, count: document.querySelector("#horizon .hz-count")!.textContent! }));
}

for (const where of ["", "judges"]) {
  test(`Verify live on Horizon on /${where} asks for every recorded transaction and counts real passes`, async () => {
    const page = await open(1280, 900);
    const problems = watch(page);
    const asked = await withHorizon(page);
    await page.goto(base + where, { waitUntil: "networkidle" });
    const all = recordedTransactions().hashes;
    const r = await runHorizon(page);
    assert.equal(r.state, "pass");
    assert.match(r.count, new RegExp(`^${all.length} passed, 0 failed, ${all.length} of ${all.length} checked\\. Checked at `));
    assert.deepEqual([...asked].sort(), [...all].sort());
    const links = await page.locator("#horizon .hz-list a").evaluateAll((as) => as.map((a) => a.getAttribute("href")!.split("/").pop()!));
    assert.deepEqual(links.sort(), [...all].sort());
    assert.deepEqual(problems, []);
    await page.context().close();
  });
}

test("the Horizon check fails on a missing transaction and on one with another result", async () => {
  const page = await open(1280, 900);
  const [a, b] = recorded.attacks as { hash: string }[];
  await withHorizon(page, [a!.hash], [b!.hash]);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const r = await runHorizon(page);
  assert.equal(r.state, "fail");
  assert.match(r.count, /^178 passed, 2 failed, 180 of 180 checked/);
  const notes = (await page.textContent("#horizon .hz-list")) ?? "";
  assert.match(notes, /not found on Horizon/);
  assert.match(notes, /chain says otherwise/);
  await page.context().close();
});

const scan = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "pawl-check-mainnet.json"), "utf8")) as {
  tokens: { contract: string; symbol: string; kind: string; verdict: string }[];
};
const token = (symbol: string, kind: string): string => scan.tokens.find((t) => t.symbol === symbol && t.kind === kind)!.contract;
const result = async (page: Page): Promise<{ state: string; text: string }> => {
  await page.waitForFunction(() => !["running", undefined].includes(document.getElementById("probe-result")!.dataset.state), null, { timeout: 30000 });
  return page.evaluate(() => ({ state: document.getElementById("probe-result")!.dataset.state!, text: document.getElementById("probe-result")!.innerText }));
};

test("the token probe: an Asset Contract and a custom token on mainnet pass, my lying token on testnet is SUSPECT", async () => {
  const page = await open(390, 844);
  const problems = watch(page);
  const unknown = await withRecordedRpc(page);
  await page.goto(base, { waitUntil: "networkidle" });
  assert.equal(await page.isVisible("#probe-result"), false);

  await page.fill("#probe-id", token("USDC", "sac"));
  await page.click("#probe-go");
  const sac = await result(page);
  assert.equal(sac.state, "PASS", sac.text);
  assert.match(sac.text, /built into the network/);

  await page.click('#probe-examples button:has-text("SolvBTC")');
  const custom = await result(page);
  assert.equal(custom.state, "PASS", custom.text);
  assert.match(custom.text, /Custom WASM[\s\S]*transfer yes, balance yes[\s\S]*probe: claimed/);
  assert.match(custom.text, /This is a screen, not proof/);

  await page.click('#probe-examples button:has-text("lying")');
  const lie = await result(page);
  assert.equal(lie.state, "SUSPECT", lie.text);
  assert.match(lie.text, /mismatch: claimed 1 FX2, receiver's balance went up 0 FX2/);
  assert.equal(await page.isChecked('input[name="network"][value="testnet"]'), true);

  if (RECORD) {
    fs.mkdirSync(path.dirname(RPC_FILE), { recursive: true });
    fs.writeFileSync(RPC_FILE, JSON.stringify(rpcTape, null, 1) + "\n");
  }
  assert.deepEqual(unknown, [], "questions that are not on the tape: record again with PAWL_RECORD_RPC=1");
  assert.deepEqual(problems, []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
  await page.addScriptTag({ content: AXE });
  const serious = await page.evaluate(async () => {
    const r = await (window as unknown as { axe: { run: (s: string) => Promise<{ violations: { id: string; impact: string }[] }> } }).axe.run("#checker");
    return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id);
  });
  assert.deepEqual(serious, []);
  await page.context().close();
});

test("the token probe says so when the id is wrong or no public RPC answers, and never shows a verdict", async () => {
  const page = await open(1280, 900);
  await page.route(/sorobanrpc\.com|lightsail\.network|gateway\.fm/, (route) => route.abort());
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.fill("#probe-id", "<img src=x onerror=alert(1)>");
  await page.click("#probe-go");
  assert.deepEqual(await result(page), { state: "invalid", text: "That is not a contract id. It starts with C and has 56 letters and digits." });
  await page.fill("#probe-id", token("USDC", "sac"));
  await page.click("#probe-go");
  await page.waitForFunction(() => document.getElementById("probe-result")!.dataset.state === "error", null, { timeout: 30000 });
  assert.match((await result(page)).text, /no verdict\. Try again/);
  await page.context().close();
});

test("the mainnet table lists the 50 scanned tokens, filters by kind and text, and a row probes live", async () => {
  const page = await open(1280, 900);
  await withRecordedRpc(page);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const visible = page.locator("#scan-table tbody tr:visible");
  assert.equal(await visible.count(), 50);
  for (const kind of ["wasm", "sac"]) {
    await page.check(`input[name="scan-kind"][value="${kind}"]`);
    assert.equal(await visible.count(), scan.tokens.filter((t) => t.kind === kind).length);
  }
  await page.check('input[name="scan-kind"][value="all"]');
  await page.fill("#scan-search", "solvbtc");
  assert.equal(await visible.count(), scan.tokens.filter((t) => /solvbtc/i.test(t.symbol)).length);
  assert.match((await page.textContent("#scan-shown")) ?? "", /^2 of 50 shown$/);
  await visible.first().locator("td").nth(1).click();
  assert.equal(await page.inputValue("#probe-id"), token("SolvBTC", "wasm"));
  assert.equal((await result(page)).state, "PASS");
  await page.context().close();
});

test("/judges answers 200 with the quick start, evidence, cost, snippet and limits, and no errors in both themes", async () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(DIST, "vercel.json"), "utf8")) as { rewrites: { source: string; destination: string }[] };
  assert.deepEqual(cfg.rewrites, [{ source: "/judges", destination: "/judges.html" }]);
  const md = fs.readFileSync(path.join(ROOT, "JUDGES.md"), "utf8");
  for (const [w, scheme] of [
    [390, "dark"],
    [1280, "light"],
  ] as const) {
    const page = await open(w, 900, scheme);
    const problems = watch(page);
    const res = await page.goto(`${base}judges`, { waitUntil: "networkidle" });
    assert.equal(res!.status(), 200);
    assert.equal(await page.textContent("h1"), "Judge Pawl in two minutes");
    assert.equal(await page.locator(".quick li").count(), 5);
    assert.equal(await page.locator(".evidence tbody tr").count(), 4);
    assert.match((await page.textContent("#cost")) ?? "", /\+585 \(\+3\.2%\)/);
    const snippet = (await page.textContent("#snippet"))!.trim();
    assert.equal(snippet.split("\n").length, 5);
    assert.ok(md.includes(snippet), "JUDGES.md has the same five lines");
    assert.match((await page.textContent("#limits")) ?? "", /also lies in balance\(\)/);
    // Every file the evidence table points at exists.
    for (const href of await page.locator('a[href*="/blob/main/"], a[href*="/tree/main/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")!)))
      assert.ok(fs.existsSync(path.join(ROOT, href.split("/main/")[1]!)), href);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
    await page.addScriptTag({ content: AXE });
    const serious = await page.evaluate(async () => {
      const r = await (window as unknown as { axe: { run: () => Promise<{ violations: { id: string; impact: string }[] }> } }).axe.run();
      return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id);
    });
    assert.deepEqual(serious, []);
    assert.deepEqual(problems, []);
    await page.context().close();
  }
});
