import fs from "node:fs";
import { defineConfig, type Plugin } from "vite";
import { fileURLToPath } from "node:url";
import { REPO_PUBLIC, rewriteRepoLinks } from "./site.config.ts";
import { recordedTransactions } from "../scripts/lib/recorded-txs.ts";

const root = fileURLToPath(new URL(".", import.meta.url));
const repo = fileURLToPath(new URL("..", import.meta.url));
const data = (f: string): any => JSON.parse(fs.readFileSync(`${repo}data/${f}`, "utf8"));

/** The parts of data/ the pages need, so the full files are not shipped to the browser. */
const MODULES: Record<string, () => string> = {
  "virtual:recorded-txs": () => {
    const { hashes, refused } = recordedTransactions();
    // The 14 of the Proof Line first, then the rest.
    const first = (data("replay-results.json").attacks as { hash: string }[]).map((a) => a.hash);
    const list = [...first, ...hashes.filter((h) => !first.includes(h))].map((hash) => ({ hash, refused: refused.includes(hash) }));
    return `export const transactions = ${JSON.stringify(list)};`;
  },
  "virtual:mainnet-scan": () => {
    const s = data("pawl-check-mainnet.json");
    const tokens = s.tokens.map((t: any) => ({
      contract: t.contract,
      symbol: t.symbol,
      kind: t.kind,
      verdict: t.verdict,
      saw: t.kind === "sac" ? "Built into the network" : /found no funded account/.test(t.reason) ? "No holder found" : t.reason,
      holder: t.holder,
      receiver: t.receiver,
    }));
    return `export const scan = ${JSON.stringify({ scannedAt: s.scannedAt, summary: s.summary, tokens })};`;
  },
};
const dataModules: Plugin = {
  name: "pawl-data",
  resolveId: (id) => (id in MODULES ? `\0${id}` : undefined),
  load: (id) => (id.startsWith("\0") ? MODULES[id.slice(1)]?.() : undefined),
};

export default defineConfig({
  root,
  base: "./",
  publicDir: "public",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0,
    rollupOptions: { input: { index: `${root}index.html`, judges: `${root}judges.html` } },
  },
  server: { fs: { allow: [repo] } },
  plugins: [dataModules, { name: "pawl-repo-links", transformIndexHtml: (html) => rewriteRepoLinks(html, REPO_PUBLIC) }],
});
