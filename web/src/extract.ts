/** Pure text helpers, unit tested in extract.test.ts. */

/** The guard snippet: lines between the markers in pool_pawl, common indent removed. Mirrors the Rust test. */
export function extractSnippet(source: string): string {
  const startMarker = "// pawl-guard-snippet:start\n";
  const s = source.indexOf(startMarker);
  const e = source.indexOf("// pawl-guard-snippet:end");
  if (s < 0 || e < 0) throw new Error("snippet markers not found");
  const lines = source.slice(s + startMarker.length, e).split("\n").filter((l, i, all) => i < all.length - 1 || l.trim());
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return lines.map((l) => l.slice(indent)).join("\n");
}

/** One coin's block from data/pawl-check-results.txt, without the trailing exit line. */
export function checkerSample(text: string, name: string): string {
  const blocks = text.split(/^=== /m).filter(Boolean);
  const b = blocks.find((x) => x.startsWith(`${name}\n`));
  if (!b) return "";
  return b
    .split("\n")
    .slice(1)
    .filter((l) => l.trim() && !l.startsWith("exit code:"))
    .join("\n");
}

const LABELS: Record<string, string> = {
  Honest: "Honest",
  PhantomTransfer: "PhantomTransfer",
  ShortTransfer: "ShortTransfer",
  FullLiar: "FullLiar (caught on the sender side only)",
  LIAR: "LIAR, the attack token (probed with an honest holder)",
  "LIAR from the NegativeTransfer account": "LIAR, probed from the attack 7 account (NegativeTransfer)",
  XLM: "XLM (Stellar Asset Contract)",
};

/** Verdict and exit code per coin, as printed by the real run. */
export function checkerVerdicts(text: string): { name: string; verdict: string; exit: string }[] {
  return text
    .split(/^=== /m)
    .filter(Boolean)
    .map((b) => {
      const name = b.split("\n")[0]!.trim();
      const verdict = /^Verdict: (\w+)/m.exec(b)?.[1] ?? "?";
      const exit = /^exit code: (\d+)/m.exec(b)?.[1] ?? "?";
      return { name: LABELS[name] ?? name, verdict, exit };
    });
}
