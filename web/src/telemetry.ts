/**
 * Hero telemetry: the Phoenix 10% spread cap run (data/outside-capped-replay.json)
 * plotted as XLM paid out, running total, swap by swap. Every number on the
 * chart comes from that recorded file; nothing here is typed in by hand.
 */
import type { OutsideReplay, OutsideResult } from "../../scripts/lib/outside.ts";

const NS = "http://www.w3.org/2000/svg";
const STROOPS = 10_000_000n;

interface Opts {
  plot: HTMLElement;
  read: HTMLElement;
  cap: HTMLElement;
  reduced: () => boolean;
  xlm: (stroops: bigint) => string;
}

interface Series {
  total: bigint[]; // index 0 = before the first swap
  rows: (OutsideResult | undefined)[]; // index 1..n
}

const toXlm = (s: bigint): number => Number(s) / Number(STROOPS);
const pad2 = (n: number): string => String(n).padStart(2, "0");

function series(c: OutsideReplay, copy: "upstream" | "pawl", count: number): Series {
  const total: bigint[] = [0n];
  const rows: (OutsideResult | undefined)[] = [undefined];
  let t = 0n;
  for (let n = 1; n <= count; n++) {
    const r = c.results.find((x) => x.copy === copy && x.n === n);
    if (r && r.status === "SUCCEEDED") t += -BigInt(r.poolXlmDelta);
    total.push(t);
    rows.push(r);
  }
  return { total, rows };
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

export function mountTelemetry(c: OutsideReplay, o: Opts): void {
  const count = c.results.filter((r) => r.copy === "upstream").length;
  const up = series(c, "upstream", count);
  const pw = series(c, "pawl", count);
  const upEnd = up.total[count]!;
  const pwEnd = pw.total[count]!;
  const pwRefused = c.summary.pawl.refused;
  const code = pw.rows.find((r) => r?.errorCode)?.errorCode;
  const ledgers = c.results.map((r) => r.ledger).sort((a, b) => a - b);
  const date = new Date(c.runAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  o.cap.innerHTML =
    "Recorded run of " + date + ", " + c.runAt.slice(11, 16) + " UTC, ledgers " + ledgers[0] + " to " + ledgers[ledgers.length - 1] + ". " +
    "Each swap claimed 50 LIAR and the coin moved nothing. Phoenix as published paid " + c.summary.upstream.paid + " of " + count +
    "; with the guard, " + pwRefused + " of " + count + " were refused" + (code ? " with #" + code : "") + ". " +
    'Every transaction is linked in <a href="#outside">the second proof</a>.';

  let cursor = count;
  let svg: SVGSVGElement | null = null;
  let cur: SVGGElement | null = null;
  let curRed: SVGCircleElement | null = null;
  let geom = { x: (_n: number) => 0, y: (_v: number) => 0 };

  const readout = (n: number): void => {
    const r = up.rows[n];
    const p = pw.rows[n];
    const paid = r && r.status === "SUCCEEDED" ? -BigInt(r.poolXlmDelta) : 0n;
    const pwWord = p && p.status === "FAILED" ? "refused" + (p.errorCode ? " #" + p.errorCode : "") : "paid";
    o.read.innerHTML =
      '<span class="r-n">Swap ' + pad2(n) + " of " + count + "</span>" +
      '<span class="r-red">Published: total ' + o.xlm(up.total[n]!) + " XLM (+" + o.xlm(paid) + ")</span>" +
      '<span class="r-green">Guarded: total ' + o.xlm(pw.total[n]!) + " XLM (" + pwWord + ")</span>";
  };

  const place = (n: number): void => {
    cursor = n;
    if (cur) cur.style.transform = "translateX(" + geom.x(n).toFixed(1) + "px)";
    if (curRed) curRed.style.transform = "translate(" + geom.x(n).toFixed(1) + "px," + geom.y(toXlm(up.total[n]!)).toFixed(1) + "px)";
    readout(n);
  };

  const draw = (animate: boolean): void => {
    const W = Math.max(300, Math.round(o.plot.clientWidth || 640));
    const compact = W < 560;
    const H = compact ? 300 : 440;
    const m = { l: compact ? 40 : 52, r: compact ? 18 : 20, t: compact ? 44 : 52, b: 34 };
    const maxX = toXlm(upEnd);
    const step = compact ? 200 : 100;
    const yMax = Math.ceil((maxX * 1.08) / step) * step;
    const pwW = W - m.l - m.r;
    const phH = H - m.t - m.b;
    const x = (n: number): number => m.l + (n / count) * pwW;
    const y = (v: number): number => m.t + phH - (v / yMax) * phH;
    geom = { x, y };

    const s = el("svg", { viewBox: "0 0 " + W + " " + H, width: W, height: H, class: "tele-svg" + (animate ? " is-anim" : ""), role: "img",
      "aria-label": "Running total of XLM paid out over " + count + " phantom swaps. Phoenix as published climbs to " + o.xlm(upEnd) + " XLM. With the Pawl guard it stays at " + o.xlm(pwEnd) + " XLM." });
    const defs = el("defs", {});
    const pat = el("pattern", { id: "tele-dots", width: 14, height: 14, patternUnits: "userSpaceOnUse", x: m.l, y: m.t });
    pat.append(el("circle", { cx: 0.75, cy: 0.75, r: 0.75, class: "t-dot" }));
    defs.append(pat);
    s.append(defs);
    s.append(el("rect", { x: m.l, y: m.t, width: pwW, height: phH, fill: "url(#tele-dots)" }));

    // y axis: gridlines and XLM ticks
    for (let v = 0; v <= yMax; v += step) {
      s.append(el("line", { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v === 0 ? "t-base" : "t-grid" }));
      s.append(el("text", { x: m.l - 10, y: y(v) + 4, class: "t-ax", "text-anchor": "end" }, String(v)));
    }
    s.append(el("text", { x: m.l - 10, y: m.t - 16, class: "t-ax", "text-anchor": "end" }, "XLM"));

    // x axis: a tick per swap, labels on a few
    const labelled = compact ? [1, 10, count] : [1, 5, 10, 15, count];
    for (let n = 1; n <= count; n++) {
      const big = labelled.includes(n);
      s.append(el("line", { x1: x(n), x2: x(n), y1: H - m.b, y2: H - m.b + (big ? 7 : 4), class: "t-tick" }));
      if (big) s.append(el("text", { x: x(n), y: H - m.b + 22, class: "t-ax", "text-anchor": "middle" }, "#" + pad2(n)));
    }

    // dotted drop lines under the labelled swaps
    for (const n of labelled) s.append(el("line", { x1: x(n), x2: x(n), y1: y(toXlm(up.total[n]!)), y2: H - m.b, class: "t-drop" }));

    // guarded line: flat
    const gPts = pw.total.map((t, n) => x(n).toFixed(1) + "," + y(toXlm(t)).toFixed(1)).join(" ");
    s.append(el("polyline", { points: gPts, class: "t-green" }));
    for (let n = 1; n <= count; n++) s.append(el("rect", { x: x(n) - 2, y: y(toXlm(pw.total[n]!)) - 2, width: 4, height: 4, class: "t-gpt" }));

    // unguarded line: climbs
    const rPts = up.total.map((t, n) => x(n).toFixed(1) + "," + y(toXlm(t)).toFixed(1)).join(" ");
    s.append(el("polyline", { points: rPts, class: "t-red", pathLength: 1 }));
    // delay each point to when the line reaches it (the line draws at constant speed along its length)
    const seg: number[] = [0];
    for (let n = 1; n <= count; n++) seg.push(seg[n - 1]! + Math.hypot(x(n) - x(n - 1), y(toXlm(up.total[n]!)) - y(toXlm(up.total[n - 1]!))));
    const at = (n: number): string => (0.25 + (seg[n]! / seg[count]!) * 2.4).toFixed(2) + "s";
    for (let n = 1; n <= count; n++) {
      const pt = el("circle", { cx: x(n), cy: y(toXlm(up.total[n]!)), r: labelled.includes(n) ? 3.5 : 2.5, class: "t-rpt" });
      pt.style.setProperty("--d", at(n));
      s.append(pt);
    }
    // labels on the labelled swaps (not the last, which gets the end label)
    for (const n of labelled.slice(0, -1)) {
      const t = el("text", { x: x(n) - 8, y: y(toXlm(up.total[n]!)) - 10, class: "t-lbl", "text-anchor": "end" }, toXlm(up.total[n]!).toFixed(2));
      t.style.setProperty("--d", at(n));
      s.append(t);
    }
    const ex = x(count);
    const ey = y(toXlm(upEnd));
    const endR = el("text", { x: ex - 12, y: ey - 26, class: "t-end t-end-red", "text-anchor": "end" }, o.xlm(upEnd) + " XLM");
    const endR2 = el("text", { x: ex - 12, y: ey - 10, class: "t-endsub t-endsub-red", "text-anchor": "end" }, "paid out, " + c.summary.upstream.paid + " of " + count + " swaps");
    for (const t of [endR, endR2]) {
      t.style.setProperty("--d", "2.5s");
      s.append(t);
    }
    s.append(el("text", { x: ex, y: y(0) - 12, class: "t-end t-end-green", "text-anchor": "end" }, o.xlm(pwEnd) + " XLM"));
    s.append(el("text", { x: ex, y: y(0) - 32, class: "t-endsub", "text-anchor": "end" }, pwRefused + " of " + count + " refused" + (code ? " #" + code : "")));

    // ratchet cursor
    const g = el("g", { class: "t-cur" });
    g.append(el("line", { x1: 0, x2: 0, y1: m.t - 6, y2: H - m.b, class: "t-curline" }));
    g.append(el("rect", { x: -3, y: y(0) - 3, width: 6, height: 6, class: "t-curg" }));
    s.append(g);
    const cr = el("circle", { cx: 0, cy: 0, r: 5, class: "t-curr" });
    s.append(cr);

    o.plot.replaceChildren(s);
    svg = s;
    cur = g;
    curRed = cr;
    place(cursor);
  };

  draw(!o.reduced());

  // Re-draw at the new width (no animation) when the layout changes.
  let lastW = o.plot.clientWidth;
  let rt = 0;
  window.addEventListener("resize", () => {
    clearTimeout(rt);
    rt = window.setTimeout(() => {
      if (Math.abs(o.plot.clientWidth - lastW) < 2) return;
      lastW = o.plot.clientWidth;
      draw(false);
    }, 120);
  });

  if (o.reduced()) return;

  // After the draw, the cursor steps one swap at a time, like a ratchet.
  let visible = true;
  let timer = 0;
  const tick = (): void => {
    if (!visible || !svg) return;
    const next = cursor >= count ? 1 : cursor + 1;
    if (cur) cur.classList.toggle("is-reset", next === 1);
    place(next);
    timer = window.setTimeout(tick, next === count ? 2600 : 620);
  };
  new IntersectionObserver((entries) => {
    const v = entries.some((en) => en.isIntersecting);
    if (v && !visible) {
      visible = true;
      clearTimeout(timer);
      timer = window.setTimeout(tick, 620);
    } else if (!v) {
      visible = false;
      clearTimeout(timer);
    }
  }).observe(o.plot);
  place(count);
  o.read.classList.add("is-wait");
  window.setTimeout(() => {
    place(1);
    o.read.classList.remove("is-wait");
  }, 2700);
  timer = window.setTimeout(tick, 3300);
}
