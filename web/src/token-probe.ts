/**
 * The live token probe and the table of mainnet tokens. The measuring code is
 * the same module the pawl-check CLI uses (cli/src/probe.ts), loaded when it is
 * first needed because it brings the Stellar SDK with it. Read only: public
 * RPC reads and simulations, no wallet, no key, no Pawl server.
 */
import { scan } from "virtual:mainnet-scan";
import deployments from "../../data/deployments.json";
import { DISCLAIMER } from "../../cli/src/verdict.ts";
import type { NetworkName, TokenReport } from "../../cli/src/probe.ts";
import { esc } from "./html.ts";

const TIMEOUT_MS = 25_000;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const engine = (): Promise<typeof import("../../cli/src/probe.ts")> => import("../../cli/src/probe.ts");
const short = (s: string): string => `${s.slice(0, 6)}...${s.slice(-6)}`;
const KIND = { sac: "SAC", wasm: "Custom WASM", none: "No contract" } as const;
const BADGE = { PASS: "ok", SUSPECT: "bad", UNKNOWN: "warn" } as const;
type Verdict = keyof typeof BADGE;
const badge = (v: Verdict): string => `<span class="pill ${BADGE[v]}">${v}</span>`;

/** Holders already known, so the probe need not search for one. */
function hint(network: NetworkName, coin: string): { holder?: string; receiver?: string } {
  if (network === "mainnet") {
    const t = scan.tokens.find((x) => x.contract === coin);
    return { holder: t?.holder, receiver: t?.receiver };
  }
  return { holder: Object.values(deployments.checkerFixtures).find((f) => f.id === coin)?.holder };
}

async function probe(network: NetworkName, coin: string): Promise<{ report: TokenReport; rpc: string }> {
  const { NETWORKS, probeToken } = await engine();
  let last: unknown;
  // A public RPC can be down or busy: try the next one.
  for (const rpcUrl of NETWORKS[network].rpcUrls) {
    try {
      const report = await probeToken({ network, coin, rpcUrl, probe: deployments.contracts.probe.id, ...hint(network, coin) });
      return { report, rpc: new URL(rpcUrl).host };
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

const yes = (b: boolean): string => (b ? "yes" : "no");

async function show(r: TokenReport, rpc: string, seconds: string): Promise<string> {
  const { NETWORKS, explain, probeLines } = await engine();
  const lines = [...probeLines(r).map((l) => l.trim()), ...r.outcome.mismatches.map((m) => `mismatch: ${m}`)];
  const facts: [string, string][] = [["Contract", `<a class="mono" href="${NETWORKS[r.network].explorer}${r.coin}" target="_blank" rel="noopener">${short(r.coin)}</a>`]];
  if (r.kind !== "none") {
    facts.push(["Kind", r.kind === "sac" ? "Stellar Asset Contract, built into the network" : `Custom WASM, code <span class="mono">${short(r.wasmHash ?? "")}</span>`]);
    facts.push(["Exports", `<span class="mono">transfer</span> ${yes(r.surface.transfer)}, <span class="mono">balance</span> ${yes(r.surface.balance)}${r.surface.exports === undefined ? " (standard set)" : ` (${r.surface.exports} functions)`}`]);
  }
  if (r.holder) facts.push(["Simulated from", `<span class="mono">${short(r.holder)}</span>, a holder. Nothing is signed.`]);
  return `<div class="pr-head">${badge(r.outcome.verdict)}<b class="pr-name">${esc(r.symbol.slice(0, 32)) || "No symbol"}</b><span class="caption">Stellar ${r.network}, ${seconds} s, live from ${rpc}</span></div>
    <p class="pr-why">${explain(r)}</p>
    <dl class="pr-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
    ${lines.length ? `<pre class="code" tabindex="0" role="region" aria-label="Probe output">${esc(lines.join("\n"))}</pre>` : r.outcome.verdict === "UNKNOWN" ? `<p class="caption">Reason: ${esc(r.outcome.reason)}</p>` : ""}
    <p class="caption">${DISCLAIMER}</p>`;
}

/** `reveal` brings the probe panel into view: a row of the table can be far below it. */
export function mountTokenProbe(reveal: () => void): void {
  const form = $<HTMLFormElement>("probe-form");
  const input = $<HTMLInputElement>("probe-id");
  const out = $("probe-result");
  const go = $<HTMLButtonElement>("probe-go");
  let run = 0;

  const start = async (network: NetworkName, coin: string): Promise<void> => {
    const mine = ++run;
    out.hidden = false;
    if (!/^C[A-Z2-7]{55}$/.test(coin)) {
      out.dataset.state = "invalid";
      out.innerHTML = `<p class="pr-why">That is not a contract id. It starts with C and has 56 letters and digits.</p>`;
      return;
    }
    out.dataset.state = "running";
    out.innerHTML = `<p class="pr-why"><span class="spin" aria-hidden="true"></span> Reading ${short(coin)} on Stellar ${network}, then simulating transfers...</p>`;
    go.disabled = true;
    const t0 = performance.now();
    let html: string;
    let state: string;
    try {
      const { report, rpc } = await Promise.race([
        probe(network, coin),
        new Promise<never>((_, no) => setTimeout(() => no(new Error(`no answer in ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS)),
      ]);
      html = await show(report, rpc, ((performance.now() - t0) / 1000).toFixed(1));
      state = report.outcome.verdict;
    } catch (e) {
      const why = e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);
      html = `<div class="pr-head">${badge("UNKNOWN")}</div><p class="pr-why">The public RPC did not give an answer, so there is no verdict. Try again.</p><p class="caption">${esc(why)}</p>`;
      state = "error";
    }
    if (mine !== run) return;
    out.innerHTML = html;
    out.dataset.state = state;
    go.disabled = false;
  };

  const pick = (network: NetworkName, coin: string): void => {
    input.value = coin;
    form.querySelector<HTMLInputElement>(`input[value="${network}"]`)!.checked = true;
    void start(network, coin);
    reveal();
    out.focus({ preventScroll: true });
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void start(new FormData(form).get("network") as NetworkName, input.value.trim());
  });
  // Fetch the engine while the visitor is still pasting.
  input.addEventListener("focus", () => void engine().catch(() => undefined), { once: true });

  const examples: [string, NetworkName, string][] = [
    ["USDC", "mainnet", scan.tokens.find((t) => t.symbol === "USDC" && t.kind === "sac")!.contract],
    ["SolvBTC", "mainnet", scan.tokens.find((t) => t.symbol === "SolvBTC")!.contract],
    ["My lying test token", "testnet", deployments.checkerFixtures.PhantomTransfer.id],
  ];
  const tries = $("probe-examples");
  for (const [label, network, coin] of examples) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ex";
    b.innerHTML = `<span>${label}</span><span class="mono">${network} ${coin.slice(0, 4)}...${coin.slice(-4)}</span><span class="go">Probe</span>`;
    b.addEventListener("click", () => pick(network, coin));
    tries.append(b);
  }

  /* the pre-scanned mainnet table */
  const s = scan.summary;
  const day = new Date(scan.scannedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  $("scan-summary").textContent =
    `I ran pawl-check on ${s.tokens} mainnet tokens on ${day}: ${s.sac.PASS + s.wasm.PASS} PASS, ${s.sac.UNKNOWN + s.wasm.UNKNOWN} UNKNOWN, ${s.sac.SUSPECT + s.wasm.SUSPECT} SUSPECT. ` +
    `UNKNOWN means I found no holder to simulate from, so it was not checked. Click any row to probe it again now.`;
  const body = $("scan-table").querySelector("tbody")!;
  for (const t of scan.tokens) {
    const tr = document.createElement("tr");
    tr.dataset.is = `all ${t.kind} ${t.verdict}`;
    tr.dataset.find = `${t.symbol} ${t.contract}`.toLowerCase();
    tr.innerHTML = `<td><button type="button" class="row-btn" aria-label="Probe ${esc(t.symbol)} ${short(t.contract)} live">${esc(t.symbol)}</button></td><td>${badge(t.verdict)}</td><td class="mono">${short(t.contract)}</td><td>${KIND[t.kind]}</td><td>${esc(t.saw)}</td><td class="again" aria-hidden="true">Probe now</td>`;
    tr.addEventListener("click", () => pick("mainnet", t.contract));
    body.append(tr);
  }
  const search = $<HTMLInputElement>("scan-search");
  const kinds = [...document.querySelectorAll<HTMLInputElement>('input[name="scan-kind"]')];
  const filter = (): void => {
    const q = search.value.trim().toLowerCase();
    const kind = kinds.find((k) => k.checked)!.value;
    let shown = 0;
    for (const tr of body.querySelectorAll("tr")) {
      const ok = tr.dataset.is!.split(" ").includes(kind) && tr.dataset.find!.includes(q);
      tr.hidden = !ok;
      if (ok) shown++;
    }
    $("scan-shown").textContent = `${shown} of ${s.tokens} shown`;
  };
  search.addEventListener("input", filter);
  for (const k of kinds) k.addEventListener("change", filter);
  filter();
}
