import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { REPO_PUBLIC, rewriteRepoLinks } from "./site.config.ts";

const root = fileURLToPath(new URL(".", import.meta.url));
const repo = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig({
  root,
  base: "./",
  publicDir: "public",
  build: { outDir: "dist", emptyOutDir: true, target: "es2022", assetsInlineLimit: 0 },
  server: { fs: { allow: [repo] } },
  plugins: [{ name: "pawl-repo-links", transformIndexHtml: (html) => rewriteRepoLinks(html, REPO_PUBLIC) }],
});
