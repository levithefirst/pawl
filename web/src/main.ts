/**
 * Pawl demo page. Two modes:
 *  - live: served by `npm run demo`; the local server holds the throwaway
 *    testnet keys and streams real transactions (keys never reach the page).
 *  - recorded: a static build with no server; plays back the real run in
 *    data/replay-results.json and says so on the page.
 */
import "./style.css";
import type { AttackResult, KnownLimitResult, ProgressEvent, ReplayResults } from "../../scripts/lib/replay-core.ts";
import { formatCoins } from "../../scripts/lib/summary.ts";
import recordedJson from "../../data/replay-results.json";
import verifyJson from "../../data/replay-verify.json";
import poolPawlSource from "../../contracts/pool_pawl/src/lib.rs?raw";
import checkerText from "../../data/pawl-check-results.txt?raw";
import outsideJson from "../../data/outside-replay.json";
import cappedJson from "../../data/outside-capped-replay.json";
import type { OutsideReplay, OutsideResult } from "../../scripts/lib/outside.ts";
import { ICONS } from "./icons.ts";
import { checkerSample, checkerVerdicts, extractSnippet } from "./extract.ts";

type Pool = "plain" | "pawl";
type Ev = ProgressEvent;
interface VerifyFile {
  resultsRunAt: string;
  verifiedAt: string;
  lines: { pool: string; n: number; hash: string; ok: boolean }[];
  outside?: { matched: number; total: number; lines: { hash: string; ok: boolean }[] };
  outsideCapped?: { matched: number; total: number; lines: { hash: string; ok: boolean }[] };
}

const recorded = recordedJson as unknown as ReplayResults;
const verifyFile = verifyJson as unknown as VerifyFile;
const EXPLORER_TX = "https://stellar.expert/explorer/testnet/tx/";
const EXPLORER_CONTRACT = "https://stellar.expert/explorer/testnet/contract/";
const reducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

/* ---------- formatting ---------- */

/** XLM with all 7 decimals, so the width never changes while it drains. */
const xlmFixed = (stroops: bigint): string => {
  const whole = (stroops / 10_000_000n).toLocaleString("en-US");
  return `${whole}.${(stroops % 10_000_000n).toString().padStart(7, "0")}`;
};
const coins = (stroops: string | bigint): string => formatCoins(BigInt(stroops));
const claimText = (claimed: string): string => (claimed.length > 20 ? `10^${claimed.length - 1 - 7}` : coins(claimed));
const shortHash = (h: string): string => `${h.slice(0, 6)}...${h.slice(-4)}`;
const POOL_NAME: Record<Pool, string> = { plain: "Ordinary pool", pawl: "Pawl pool" };

/* ---------- theme toggle ---------- */

function setupTheme(): void {
  const btn = $("theme-toggle");
  const current = (): "light" | "dark" => {
    // Dark unless light was chosen (and saved) on this device.
    return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  };
  const paint = (): void => {
    const t = current();
    btn.innerHTML = t === "dark" ? ICONS.sun : ICONS.moon;
    btn.setAttribute("aria-label", t === "dark" ? "Switch to light theme" : "Switch to dark theme");
  };
  btn.addEventListener("click", () => {
    const next = current() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("pawl-theme", next);
    } catch {
      // storage blocked: the choice lasts for this page view
    }
    paint();
  });
  paint();
}

/* ---------- pool panels ---------- */

class Panel {
  private start = 0n;
  private shown = 0n;
  private anim = 0;
  readonly rows = new Map<number, HTMLLIElement>();

  constructor(readonly pool: Pool) {}

  private el = (suffix: string): HTMLElement => $(`${this.pool}-${suffix}`);
  private card = (): HTMLElement => $(`pool-${this.pool}`);

  reset(start: bigint): void {
    this.start = start;
    this.setReserve(start, false);
    this.card().dataset.state = "waiting";
    this.status("waiting", "Waiting", "");
    this.el("log").innerHTML = "";
    this.rows.clear();
  }

  status(kind: "waiting" | "running" | "drained" | "refused", word: string, detail: string): void {
    const s = this.el("status");
    s.className = `status${kind === "drained" ? " is-drained" : kind === "refused" ? " is-refused" : ""}`;
    const icon =
      kind === "drained" ? ICONS.x : kind === "refused" ? ICONS.shield : kind === "running" ? '<span class="spin" aria-hidden="true"></span>' : ICONS.clock;
    s.innerHTML = `${icon}<span>${word}</span>${detail ? ` <span class="detail">${detail}</span>` : ""}`;
  }

  setReserve(to: bigint, animate = true): void {
    const num = this.el("num");
    const fill = this.el("fill");
    const ratio = this.start > 0n ? Number((to * 10_000n) / this.start) / 10_000 : 1;
    fill.style.transform = `scaleX(${Math.max(ratio, 0)})`;
    cancelAnimationFrame(this.anim);
    const from = this.shown;
    this.shown = to;
    if (!animate || reducedMotion() || from === to) {
      num.textContent = xlmFixed(to);
      return;
    }
    const t0 = performance.now();
    const dur = 650;
    const step = (t: number): void => {
      const k = Math.min(1, (t - t0) / dur);
      const v = BigInt(Math.round(Number(from) + (Number(to) - Number(from)) * k));
      num.textContent = xlmFixed(k === 1 ? to : v);
      if (k < 1) this.anim = requestAnimationFrame(step);
    };
    this.anim = requestAnimationFrame(step);
  }

  current(): bigint {
    return this.shown;
  }

  prepareRows(attacks: { n: number; name: string }[]): void {
    const log = this.el("log");
    log.innerHTML = "";
    for (const a of attacks) {
      const li = document.createElement("li");
      li.innerHTML = `<span class="mark"><span class="spin" aria-hidden="true"></span></span><span class="text">${a.n}. ${a.name}: waiting to send</span><span class="hash"></span>`;
      log.appendChild(li);
      this.rows.set(a.n, li);
    }
  }

  sent(n: number, name: string, hash: string): void {
    const li = this.rows.get(n);
    if (!li) return;
    li.querySelector(".text")!.textContent = `${n}. ${name}: sent, waiting for the ledger`;
    li.querySelector(".hash")!.innerHTML = hashLink(hash);
  }

  result(r: AttackResult): void {
    const li = this.rows.get(r.n);
    if (!li) return;
    const refused = r.status === "FAILED";
    li.className = refused ? "ok-refused" : "ok-drained";
    li.querySelector(".mark")!.innerHTML = refused ? ICONS.shield : ICONS.x;
    let text: string;
    if (refused) {
      text = `Swap refused: coin claimed ${claimText(r.claimed)}, pool kept 0. Error #${r.errorCode ?? "?"} ${r.errorName ?? ""}`;
    } else {
      const got = r.liarReceived !== undefined ? `, pool received ${coins(r.liarReceived)}` : "";
      text = `Paid out ${coins(r.payout ?? "0")} XLM: coin claimed ${claimText(r.claimed)}${got}`;
    }
    li.querySelector(".text")!.textContent = `${r.n}. ${r.name}. ${text}`;
    li.querySelector(".hash")!.innerHTML = hashLink(r.hash);
  }
}

const hashLink = (h: string): string =>
  `<a href="${EXPLORER_TX}${h}" target="_blank" rel="noopener" title="Transaction ${h} on stellar.expert">${shortHash(h)}<span class="sr-only"> (transaction on stellar.expert)</span></a>`;

const panels: Record<Pool, Panel> = { plain: new Panel("plain"), pawl: new Panel("pawl") };
const ATTACK_NAMES = recorded.attacks.filter((a) => a.pool === "plain").map((a) => ({ n: a.n, name: a.name }));

/* ---------- verdict cards (right under the button) ---------- */

type CardState = "waiting" | "running" | "drained" | "refused";

function setCard(pool: Pool, state: CardState, word: string, left: string): void {
  const card = $(`vcard-${pool}`);
  card.dataset.state = state;
  const icon = state === "drained" ? ICONS.x : state === "refused" ? ICONS.shield : state === "running" ? '<span class="spin" aria-hidden="true"></span>' : "";
  $(`vcard-${pool}-word`).innerHTML = `${icon}<span>${word}</span>`;
  $(`vcard-${pool}-left`).textContent = left;
}

/** Both verdicts and the Proof Line of a finished run. */
function showVerdicts(r: ReplayResults, label: string): void {
  const plainEnd = BigInt(r.pools.plain.after.realXlm);
  const pawlEnd = BigInt(r.pools.pawl.after.realXlm);
  const plainRows = r.attacks.filter((a) => a.pool === "plain");
  const drained = plainRows.length > 0 && plainRows.every((a) => a.status === "SUCCEEDED");
  setCard("plain", drained ? "drained" : "waiting", drained ? "Drained" : "Finished", `${coins(plainEnd)} XLM left`);
  const s = r.summary;
  const ok = s.pawlDrained === 0 && s.pawlRefused === s.pawlAttempts;
  setCard(
    "pawl",
    ok ? "refused" : "drained",
    ok ? `Refused ${s.pawlRefused} of ${s.pawlAttempts}` : `Refused ${s.pawlRefused} of ${s.pawlAttempts}, ${s.pawlDrained} drained`,
    `${coins(pawlEnd)} XLM left`,
  );
  $("verdict-label").textContent = label;
  $("proof-line").textContent = s.proofLine;
}

/** True when data/replay-verify.json re-checked exactly this run and every line matched. */
const recordedVerified = (): boolean =>
  verifyFile.resultsRunAt === recorded.runAt && verifyFile.lines.length === recorded.attacks.length && verifyFile.lines.every((l) => l.ok);

const lastRunLabel = (): string =>
  recordedVerified() ? `Last verified run: ${runLabel(recorded)}.` : `Last recorded run (not re-checked): ${runLabel(recorded)}.`;

/* ---------- applying a run (live or recorded) ---------- */

function startRun(startPlain: bigint, startPawl: bigint): void {
  panels.plain.reset(startPlain);
  panels.pawl.reset(startPawl);
  for (const p of ["plain", "pawl"] as const) {
    panels[p].prepareRows(ATTACK_NAMES);
    panels[p].status("running", "Under attack", "");
  }
  $("pool-plain").dataset.state = "running-plain";
  setCard("plain", "running", "Under attack", "");
  setCard("pawl", "running", "Under attack", "");
  $("verdict-label").textContent = current.mode === "live" ? "This live run, as each transaction confirms:" : "Playing back the recorded run, faster than it happened:";
  $("proof-line").textContent = "The Proof Line appears when the run is done.";
  $("proof-source").textContent = "";
  $("limit-run-text").textContent = "The known limit swap is sent with this run. Its result shows here.";
}

function apply(ev: Ev): void {
  if (ev.type === "stage") $("run-status").textContent = ev.message;
  if (ev.type === "sent") panels[ev.pool].sent(ev.n, nameOf(ev.n), ev.hash);
  if (ev.type === "result") {
    const r = ev.result;
    panels[r.pool].result(r);
    if (r.pool === "plain" && r.status === "SUCCEEDED" && /^\d+$/.test(r.reserveXlmAfter)) {
      const after = BigInt(r.reserveXlmAfter);
      if (after < panels.plain.current()) panels.plain.setReserve(after);
    }
  }
  if (ev.type === "limit") showLimit(ev.result, true);
  if (ev.type === "done") finish(ev.results);
}

/**
 * The known limit run: a FullLiar coin against a second copy of the Pawl
 * pool, kept apart from the attacks and the Proof Line. Real numbers only.
 */
function showLimit(k: KnownLimitResult | undefined, live: boolean): void {
  const el = $("limit-run-text");
  if (!k) {
    el.textContent = "This recording has no known limit run. Run npm run replay to record one.";
    return;
  }
  const from = live ? "In this live run" : "In the recorded run";
  const result =
    k.status === "SUCCEEDED"
      ? `It went through. The Pawl copy paid <b>${coins(k.payout ?? "0")} XLM</b> for ${coins(k.claimed)} LIAR claimed. LIAR that really arrived: ${coins(k.liarReallyReceived ?? "0")}. LIAR that <code>balance()</code> reports but that never arrived: ${coins(k.liarReportedOnly ?? "0")}.`
      : `It was refused${k.errorCode !== undefined ? ` with error #${k.errorCode}` : ""}, which this demo does not expect.`;
  el.innerHTML = `${from}, a coin in FullLiar mode (its <code>balance()</code> lies too) swapped with a second copy of the Pawl pool. ${result} Not one of the 7 attacks, not in the Proof Line. Transaction: ${hashLink(k.hash)}.`;
}

const nameOf = (n: number): string => ATTACK_NAMES.find((a) => a.n === n)?.name ?? `Attack ${n}`;

function finish(r: ReplayResults): void {
  const plainEnd = BigInt(r.pools.plain.after.realXlm);
  const pawlEnd = BigInt(r.pools.pawl.after.realXlm);
  panels.plain.setReserve(plainEnd);
  panels.pawl.setReserve(pawlEnd);
  const plainAllDrained = r.attacks.filter((a) => a.pool === "plain").every((a) => a.status === "SUCCEEDED");
  $("pool-plain").dataset.state = plainAllDrained ? "drained" : "waiting";
  panels.plain.status(plainAllDrained ? "drained" : "waiting", plainAllDrained ? "Drained." : "Finished.", `${coins(plainEnd)} XLM left`);
  const s = r.summary;
  const ok = s.pawlDrained === 0 && s.pawlRefused === s.pawlAttempts;
  $("pool-pawl").dataset.state = ok ? "refused" : "drained";
  panels.pawl.status(
    ok ? "refused" : "drained",
    ok ? `Refused ${s.pawlRefused} of ${s.pawlAttempts}.` : `Refused ${s.pawlRefused} of ${s.pawlAttempts}, ${s.pawlDrained} drained.`,
    `${coins(pawlEnd)} XLM left`,
  );
  const live = current.mode === "live" && r !== recorded;
  showLimit(r.knownLimit, live);
  showProof(r, live ? "live" : "recorded");
  showVerdicts(r, live ? `This live run: ${runLabel(r)}.` : lastRunLabel());
  // Timed on this page, from the click until the last result (the known limit
  // run included) is on screen, so it matches a stopwatch. The replay's own
  // clock runs on the server, starts at its first transaction and is named.
  const clickToEnd = (performance.now() - playStart) / 1000;
  $("run-status").textContent = live
    ? `Finished in ${clickToEnd.toFixed(1)} s, timed on this page from your click to the last result. The replay's own clock on the server, from its first transaction, read ${(r.durationMs / 1000).toFixed(1)} s. Every row links to its transaction.`
    : `Played back in ${((performance.now() - playStart) / 1000).toFixed(1)} s. The real run took ${(r.durationMs / 1000).toFixed(1)} s. Every row links to its transaction.`;
}

/* ---------- proof line and proof table ---------- */

function runLabel(r: ReplayResults): string {
  const d = new Date(r.runAt);
  const date = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  const ledgers = [...new Set([r.pools.plain.before.ledger, r.pools.plain.after.ledger])];
  return `${date}, ${time} UTC, ledgers ${ledgers.join(" to ")}`;
}

let liveVerified: Map<string, boolean> | undefined;

function showProof(r: ReplayResults, source: "live" | "recorded"): void {
  $("proof-source").textContent =
    source === "live" ? `From this live run: ${runLabel(r)}.` : `From the recorded run: ${runLabel(r)}. Printed by npm run replay.`;
  const verified =
    source === "live"
      ? liveVerified
      : verifyFile.resultsRunAt === r.runAt
        ? new Map(verifyFile.lines.map((l) => [l.hash, l.ok]))
        : undefined;
  const when = source === "recorded" && verified ? new Date(verifyFile.verifiedAt) : undefined;
  $("proof-intro").innerHTML =
    source === "live"
      ? `These are the ${r.attacks.length} transactions from the live run you just watched. <button class="btn-plain" id="verify-live" type="button">Re-check them on chain</button>`
      : `These are the ${r.attacks.length} transactions from the recorded run. ${
          when
            ? `Each one was re-checked against the Stellar testnet RPC by <code>npm run replay -- --verify</code> on ${when.toUTCString().replace(" GMT", " UTC")}.`
            : "They have not been re-checked since this run."
        }`;
  const body = $("proof-table").querySelector("tbody")!;
  body.innerHTML = r.attacks
    .map((a) => {
      const v = verified?.get(a.hash);
      const badge =
        v === true
          ? `<span class="badge ok">${ICONS.check}Verified</span>`
          : v === false
            ? `<span class="badge bad">${ICONS.x}Mismatch</span>`
            : `<span class="badge no">Not yet</span>`;
      const result =
        a.status === "FAILED"
          ? `<span class="res-fail">${ICONS.shield} Refused #${a.errorCode ?? "?"}</span>`
          : `<span class="res-ok">${ICONS.x} Paid ${coins(a.payout ?? "0")} XLM</span>`;
      return `<tr><td class="mono">${a.n}</td><td>${a.name}</td><td>${POOL_NAME[a.pool]}</td><td>${result}</td><td class="mono"><a href="${a.link}" target="_blank" rel="noopener">${shortHash(a.hash)}</a></td><td>${badge}</td></tr>`;
    })
    .join("");
  const vb = document.getElementById("verify-live");
  vb?.addEventListener("click", () => void verifyLive(r));
  $("contracts").innerHTML = `Contracts on testnet: <a href="${EXPLORER_CONTRACT}${r.contracts.plain.id}">ordinary pool</a>, <a href="${EXPLORER_CONTRACT}${r.contracts.pawl.id}">Pawl pool</a>, <a href="${EXPLORER_CONTRACT}${r.contracts.liar.id}">LIAR test token</a>.`;
}

/* ---------- live mode ---------- */

const current: { mode: "live" | "recorded"; running: boolean; lastLive?: ReplayResults } = { mode: "recorded", running: false };

let playStart = 0;

/**
 * Asks the local server whether live mode is available. The Run button stays
 * disabled until this has finished, so a click can never play one mode while
 * the page says the other.
 */
async function detectMode(): Promise<void> {
  let notReady: string | undefined;
  // A static host has no server behind the page: do not ask it (no 404).
  const hasServer = document.querySelector<HTMLMetaElement>('meta[name="pawl-server"]')?.content === "live";
  if (hasServer) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1500);
      const res = await fetch("/api/state", { cache: "no-store", signal: ctrl.signal });
      clearTimeout(t);
      if (res.ok && (res.headers.get("content-type") ?? "").includes("application/json")) {
        const s = (await res.json()) as { mode?: string; ready?: boolean; reason?: string };
        if (s.mode === "live" && s.ready !== false) current.mode = "live";
        else if (s.mode === "live") notReady = s.reason ?? "the server is not ready";
      }
    } catch {
      // no server: recorded mode
    }
  }
  $("pill").textContent = current.mode === "live" ? "Free live demo. No wallet. No login." : "Recorded testnet run. No wallet. No login.";
  $("mode-note").textContent =
    current.mode === "live"
      ? `Live on Stellar testnet. Each press sends ${recorded.attacks.length} real transactions from throwaway test accounts.`
      : notReady
        ? `A live server is running but cannot send transactions: ${notReady} Pressing the button plays the recorded run instead.`
        : `Recorded testnet run from ${runLabel(recorded)}. Pressing the button plays it back.`;
  const btn = $("run") as HTMLButtonElement;
  btn.disabled = false;
  btn.dataset.mode = current.mode;
  ($("replay") as HTMLButtonElement).disabled = false;
}

/** The server's error message, from a JSON {error} body or plain text. */
async function errorText(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const j = JSON.parse(text) as { error?: unknown };
    if (typeof j.error === "string") return j.error;
  } catch {
    // plain text
  }
  return text || `Server answered ${res.status}`;
}

async function* liveEvents(): AsyncGenerator<Ev> {
  const res = await fetch("/api/run", { method: "POST" });
  if (!res.ok || !res.body) throw new Error(await errorText(res));
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as Ev | { type: "error"; message: string };
      if (msg.type === "error") throw new Error(msg.message);
      yield msg;
    }
  }
}

async function verifyLive(r: ReplayResults): Promise<void> {
  const btn = document.getElementById("verify-live") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Checking on chain";
  }
  try {
    const res = await fetch("/api/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(r) });
    if (!res.ok) throw new Error(await errorText(res));
    const lines = (await res.json()) as { hash: string; ok: boolean }[];
    liveVerified = new Map(lines.map((l) => [l.hash, l.ok]));
    showProof(r, "live");
    const ok = lines.filter((l) => l.ok).length;
    $("proof-intro").insertAdjacentHTML("beforeend", ` <span class="caption">Re-checked just now: ${ok} of ${lines.length} match the chain.</span>`);
  } catch (e) {
    showError(`Could not re-check: ${e instanceof Error ? e.message : String(e)}`);
    if (btn) btn.disabled = false;
  }
}

/* ---------- recorded playback (real data, replayed with real ledger order) ---------- */

async function* recordedEvents(r: ReplayResults): AsyncGenerator<Ev> {
  const fast = reducedMotion();
  const wait = (ms: number): Promise<void> => new Promise((res) => setTimeout(res, fast ? 0 : ms));
  const plain = r.attacks.filter((a) => a.pool === "plain");
  const pawl = r.attacks.filter((a) => a.pool === "pawl");
  const byLedgerOrder = (rows: AttackResult[]): AttackResult[] =>
    [...rows].sort((a, b) => a.ledger - b.ledger || Number(BigInt(b.reserveXlmBefore) - BigInt(a.reserveXlmBefore)));
  const waves = [...new Set(byLedgerOrder(plain).map((a) => a.ledger))];

  // Faster than the real run (one ledger closes about every 5 s): the first
  // refusal shows at about 2.5 s and the whole playback ends under 8 s.
  yield { type: "stage", message: "Playing back the recorded run (faster than real time): sending attacks" };
  await wait(400);
  for (const a of pawl) yield { type: "sent", pool: "pawl", n: a.n, hash: a.hash };
  for (const [wi, ledger] of waves.entries()) {
    const wave = byLedgerOrder(plain.filter((a) => a.ledger === ledger));
    for (const a of wave) yield { type: "sent", pool: "plain", n: a.n, hash: a.hash };
    await wait(wi === 0 ? 2000 : 900);
    yield { type: "stage", message: `Ledger ${ledger} closed` };
    if (wi === 0) {
      for (const a of pawl) {
        yield { type: "result", result: a };
        await wait(90);
      }
    }
    for (const a of wave) {
      yield { type: "result", result: a };
      await wait(220);
    }
  }
  yield { type: "done", results: r };
}

/* ---------- run button ---------- */

function showError(msg: string): void {
  $("run-error-text").textContent = msg;
  $("run-error").hidden = false;
}

async function run(): Promise<void> {
  if (current.running) return;
  current.running = true;
  const btn = $("run") as HTMLButtonElement;
  const again = $("replay") as HTMLButtonElement;
  btn.disabled = true;
  again.disabled = true;
  btn.innerHTML = `<span class="spin" aria-hidden="true"></span>Running`;
  // The pools animate in the Live proof section, just below the hero.
  const live = $("live");
  if (live.getBoundingClientRect().top > window.innerHeight * 0.5) live.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  $("run-error").hidden = true;
  liveVerified = undefined;
  const start = BigInt(recorded.pools.plain.before.realXlm);
  playStart = performance.now();
  startRun(start, BigInt(recorded.pools.pawl.before.realXlm));
  try {
    const events = current.mode === "live" ? liveEvents() : recordedEvents(recorded);
    let finished = false;
    for await (const ev of events) {
      apply(ev);
      if (ev.type === "done") {
        finished = true;
        if (current.mode === "live") current.lastLive = ev.results;
      }
    }
    if (!finished) throw new Error("The run stopped before it finished. Nothing is shown as a success.");
  } catch (e) {
    $("run-status").textContent = "";
    for (const p of ["plain", "pawl"] as const) {
      panels[p].status("waiting", "Stopped", "");
      setCard(p, "waiting", "Stopped", "");
    }
    $("verdict-label").textContent = "The run stopped. Nothing here is shown as a result.";
    $("proof-line").textContent = `${lastRunLabel()} ${recorded.summary.proofLine}`;
    showError(`The run failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    current.running = false;
    btn.disabled = false;
    again.disabled = false;
    btn.textContent = "Run the Dec 6 attack";
  }
}

/* ---------- static sections ---------- */

function renderStatic(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-icon]")) {
    el.innerHTML = ICONS[el.dataset.icon as keyof typeof ICONS] ?? "";
  }
  $("steps").innerHTML = [
    [ICONS.count, "Count the pot before.", "The pool reads its own balance of the incoming token."],
    [ICONS.coin, "Take the token.", "It asks the token to move the amount the trader claims."],
    [ICONS.cancel, "Count again. Cancel if it does not add up.", "If less arrived than claimed, the whole trade is cancelled, error #100. A claim of 0 or less is cancelled before the coin is even asked, error #103."],
  ]
    .map(([icon, title, text]) => `<li>${icon}<span><b>${title}</b>${text}</span></li>`)
    .join("");

  const snippet = extractSnippet(poolPawlSource);
  $("snippet").textContent = snippet;
  $("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      $("copy").textContent = "Copied";
    } catch {
      $("copy").textContent = "Select and copy";
    }
    setTimeout(() => ($("copy").textContent = "Copy"), 2000);
  });

  $("checker-sample").textContent = checkerSample(checkerText, "PhantomTransfer");
  $("checker-table").querySelector("tbody")!.innerHTML = checkerVerdicts(checkerText)
    .map((v) => `<tr><td>${v.name}</td><td class="mono">${v.verdict}</td><td class="mono">${v.exit}</td></tr>`)
    .join("");
}

/* ---------- the outside proof (Phoenix pool copies) ---------- */

function outsideCell(r: OutsideResult | undefined, verified: Map<string, boolean>): string {
  if (!r) return "";
  const v = verified.get(r.hash) === true ? ` <span class="badge ok">${ICONS.check}Verified</span>` : "";
  const link = `<a class="mono" href="${r.link}" target="_blank" rel="noopener">${shortHash(r.hash)}</a>`;
  if (r.status === "SUCCEEDED") {
    return `<span class="res-ok">${ICONS.x} Paid ${xlmFixed(BigInt(r.payout ?? "0"))} XLM</span> for ${coins(r.poolLiarDelta)} LIAR that arrived. ${link}${v}`;
  }
  const why =
    r.errorCode === 333
      ? "Refused #333 by the Pawl guard"
      : r.errorCode === 300
        ? "Refused #300 by its own spread limit"
        : r.n === 7
          ? "Refused by its own input check (a trap, cause from the Rust tests)"
          : "Refused by an overflow in its own spread math (a trap, cause from the Rust tests)";
  return `<span class="res-fail">${ICONS.shield} ${why}</span>. ${link}${v}`;
}

function showOutside(): void {
  const o = outsideJson as unknown as OutsideReplay;
  const verified = new Map((verifyFile.outside?.lines ?? []).map((l) => [l.hash, l.ok]));
  const rows = [...new Set(o.results.map((r) => r.n))].sort((a, b) => a - b);
  $("outside-table").querySelector("tbody")!.innerHTML = rows
    .map((n) => {
      const up = o.results.find((r) => r.copy === "upstream" && r.n === n);
      const pw = o.results.find((r) => r.copy === "pawl" && r.n === n);
      return `<tr><td class="mono">${n}</td><td>${up?.name ?? ""}</td><td>${outsideCell(up, verified)}</td><td>${outsideCell(pw, verified)}</td></tr>`;
    })
    .join("");
  const u = o.summary.upstream;
  const p = o.summary.pawl;
  $("outside-summary").textContent =
    `Phoenix as published paid ${u.paid} of ${o.results.filter((r) => r.copy === "upstream").length} and lost ${xlmFixed(BigInt(u.xlmLost))} XLM for ${coins(u.liarReceived)} LIAR that really arrived. ` +
    `With the guard it paid ${p.paid} of ${o.results.filter((r) => r.copy === "pawl").length} and lost ${xlmFixed(BigInt(p.xlmLost))} XLM.`;
  const upAll = o.results.filter((r) => r.copy === "upstream");
  $("outside-plain-count").textContent =
    `Phoenix as published paid on ${u.paid} of ${upAll.length} attacks and refused ${upAll.length - u.paid} by its own checks.`;
  $("outside-source").innerHTML = sourceLine(o, "replay", verifyFile.outside);

  const c = cappedJson as unknown as OutsideReplay;
  const cv = new Map((verifyFile.outsideCapped?.lines ?? []).map((l) => [l.hash, l.ok]));
  const cn = [...new Set(c.results.map((r) => r.n))].sort((a, b) => a - b);
  $("capped-table").querySelector("tbody")!.innerHTML = cn
    .map((n) => {
      const up = c.results.find((r) => r.copy === "upstream" && r.n === n);
      const pw = c.results.find((r) => r.copy === "pawl" && r.n === n);
      return `<tr><td class="mono">${n}</td><td>${outsideCell(up, cv)}</td><td>${outsideCell(pw, cv)}</td></tr>`;
    })
    .join("");
  const cu = c.summary.upstream;
  const cp = c.summary.pawl;
  const claimed = c.results.filter((r) => r.copy === "upstream").reduce((t, r) => t + BigInt(r.claim), 0n);
  $("capped-summary").textContent =
    `Phoenix as published paid ${cu.paid} of ${cn.length} swaps and lost ${xlmFixed(BigInt(cu.xlmLost))} XLM; ${coins(claimed.toString())} LIAR was claimed and ${coins(cu.liarReceived)} LIAR really arrived. ` +
    `With the guard it refused ${cp.refused} of ${cn.length} with #333 and lost ${xlmFixed(BigInt(cp.xlmLost))} XLM. The 10% cap only makes the lie smaller per swap; it does not stop it.`;
  $("capped-source").innerHTML = sourceLine(c, "replay-capped", verifyFile.outsideCapped);
}

function sourceLine(o: OutsideReplay, cmd: string, v: { matched: number; total: number } | undefined): string {
  const ledgers = [...new Set(o.results.map((r) => r.ledger))].sort((a, b) => a - b);
  const checked = v ? ` Re-checked by <code class="nowrap">npm run replay -- --verify</code>: ${v.matched} of ${v.total} match.` : "";
  return (
    `Run of ${new Date(o.runAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}, ${o.runAt.slice(11, 16)} UTC, ledgers ${ledgers[0]} to ${ledgers[ledgers.length - 1]}, by <code class="nowrap">npm run outside -- ${cmd}</code>.${checked} ` +
    `Contracts: <a href="${EXPLORER_CONTRACT}${o.contracts.upstream.id}">Phoenix as published</a>, <a href="${EXPLORER_CONTRACT}${o.contracts.pawl.id}">Phoenix with the guard</a>.`
  );
}

/* ---------- hero chart: the 10% spread cap run, from data/outside-capped-replay.json ---------- */

/** Smooth path through points (Catmull-Rom as cubic Bezier). */
function smoothPath(pts: [number, number][]): string {
  if (pts.length < 2) return "";
  let d = `M${pts[0]![0].toFixed(1)},${pts[0]![1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0]!.toFixed(1)},${c1[1]!.toFixed(1)} ${c2[0]!.toFixed(1)},${c2[1]!.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

function renderHeroChart(): void {
  const c = cappedJson as unknown as OutsideReplay;
  const rows = (copy: "upstream" | "pawl"): OutsideResult[] => c.results.filter((r) => r.copy === copy).sort((a, b) => a.n - b.n);
  // XLM the pool paid out so far, after each swap (0 before the first).
  const cumulative = (copy: "upstream" | "pawl"): bigint[] => {
    const out: bigint[] = [0n];
    for (const r of rows(copy)) out.push(out[out.length - 1]! + (r.status === "SUCCEEDED" ? BigInt(r.payout ?? "0") : 0n));
    return out;
  };
  const paid = cumulative("upstream");
  const safe = cumulative("pawl");
  const n = paid.length - 1;
  const lost = BigInt(c.summary.upstream.xlmLost);
  if (paid[n] !== lost) throw new Error("chart total does not match the recorded loss");
  const refused = c.summary.pawl.refused;

  // Drawn at the plot's real width, so text in the SVG stays at its CSS size on any screen.
  const W = Math.max(300, Math.round($("chart-plot").clientWidth || 720));
  // On a phone the chart is shorter, so the whole hero fits the first screen.
  const narrow = W < 520;
  const H = narrow ? Math.round(Math.min(300, Math.max(230, W * 0.64))) : Math.round(Math.min(520, Math.max(300, W * 0.72)));
  const L = 44, R = W - 16, T = narrow ? 44 : 64, B = H - (narrow ? 48 : 56);
  const max = 700n * 10_000_000n;
  const x = (i: number): number => L + ((R - L) * i) / n;
  const y = (v: bigint): number => B - (Number(v) / Number(max)) * (B - T);
  const pts = (vals: bigint[]): [number, number][] => vals.map((v, i) => [x(i), y(v)]);

  const grid = [0, 200, 400, 600]
    .map((v) => {
      const yy = y(BigInt(v) * 10_000_000n).toFixed(1);
      return `<line class="grid" x1="${L}" x2="${R}" y1="${yy}" y2="${yy}"/><text class="tick" x="${L - 10}" y="${yy}" dy="4" text-anchor="end">${v}</text>`;
    })
    .join("");
  const keys = [1, 5, 10, 15, n];
  const drops = keys.map((i) => `<line class="drop" x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${y(paid[i]!).toFixed(1)}" y2="${B + 6}"/>`).join("");
  const xTicks = keys.map((i) => `<text class="tick" x="${x(i).toFixed(1)}" y="${B + 24}" text-anchor="middle">${i}</text>`).join("");
  const node = (cx: number, cy: number, kind: "paid" | "safe", delay: number): string =>
    `<g class="fade" style="animation-delay:${delay}s"><circle class="halo-${kind}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="9"/><circle class="node node-${kind}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4"/></g>`;
  const paidNodes = keys.map((i, k) => node(x(i), y(paid[i]!), "paid", 0.4 + k * 0.28)).join("");
  const safeEnd = node(x(n), y(safe[n]!), "safe", 1.9);

  const desc =
    `Phoenix as published paid out ${xlmFixed(lost)} XLM over ${n} phantom swaps under a 10% spread cap. ` +
    `With the Pawl guard it paid ${xlmFixed(safe[n]!)} XLM: ${refused} of ${n} refused with #333.`;
  $("chart-plot").innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="chart-svg-title chart-svg-desc" preserveAspectRatio="xMidYMid meet">` +
    `<title id="chart-svg-title">XLM paid out across ${n} phantom swaps</title><desc id="chart-svg-desc">${desc}</desc>` +
    grid +
    drops +
    `<text class="tick" x="${L - 10}" y="${T - 22}" text-anchor="end">XLM</text>` +
    `<text class="tick" x="${R}" y="${B + 44}" text-anchor="end">swap</text>` +
    xTicks +
    `<path class="line line-safe draw draw-late" pathLength="1" d="${smoothPath(pts(safe))}"/>` +
    `<path class="line line-paid draw" pathLength="1" d="${smoothPath(pts(paid))}"/>` +
    paidNodes +
    safeEnd +
    `<g class="fade" style="animation-delay:1.9s">` +
    `<text class="val val-paid" x="${x(n) - 14}" y="${(y(paid[n]!) - 18).toFixed(1)}" text-anchor="end">${xlmFixed(lost)} XLM</text>` +
    `<text class="note" x="${x(n) - 14}" y="${(y(paid[n]!) - 36).toFixed(1)}" text-anchor="end">Paid ${c.summary.upstream.paid} of ${n}</text>` +
    `<text class="val val-safe" x="${x(n) - 14}" y="${(y(safe[n]!) - 30).toFixed(1)}" text-anchor="end">${xlmFixed(safe[n]!)} XLM</text>` +
    `<text class="note" x="${x(n) - 14}" y="${(y(safe[n]!) - 14).toFixed(1)}" text-anchor="end">${refused} of ${n} refused #333</text>` +
    `</g></svg>`;
  document.querySelector(".chart-icon")!.innerHTML = '<svg aria-hidden="true" focusable="false"><use href="#pawl-mark"/></svg>';
}

/**
 * The total of recorded transactions, as `npm run replay -- --verify` last
 * counted it from the data files and Horizon (data/replay-verify.json).
 */
function showChainTotal(): void {
  const a = (verifyFile as { allRecorded?: { total: number; found: number; succeeded: number; failedOnChain: number; checkedAt: string } }).allRecorded;
  if (!a) return;
  const date = new Date(a.checkedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  $("chain-total").textContent =
    `On chain: ${a.found} of ${a.total} transactions recorded in this repository were re-read from Stellar testnet on ${date}. ` +
    `${a.succeeded} succeeded and ${a.failedOnChain} refused swaps failed on chain by design. Check it: npm run replay -- --verify`;
}

/* ---------- boot ---------- */

setupTheme();
renderStatic();
$("tx-count-link").textContent = `See the ${recorded.attacks.length} transaction links`;
showChainTotal();
$("tx-count-judge").textContent = String(recorded.attacks.length);
panels.plain.reset(BigInt(recorded.pools.plain.before.realXlm));
panels.pawl.reset(BigInt(recorded.pools.pawl.before.realXlm));
showProof(recorded, "recorded");
showVerdicts(recorded, lastRunLabel());
showLimit(recorded.knownLimit, false);
showOutside();
renderHeroChart();
{
  // Redraw on width changes only (no animation replay on mobile scroll).
  let lastW = $("chart-plot").clientWidth;
  let t = 0;
  window.addEventListener("resize", () => {
    clearTimeout(t);
    t = window.setTimeout(() => {
      const w = $("chart-plot").clientWidth;
      if (w !== lastW) {
        lastW = w;
        $("chart-plot").classList.add("still");
        renderHeroChart();
      }
    }, 120);
  });
}
const runBtn = $("run");
runBtn.addEventListener("click", () => void run());
$("retry").addEventListener("click", () => void run());
$("replay").addEventListener("click", () => void run());
void detectMode();
