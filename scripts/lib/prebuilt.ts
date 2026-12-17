/**
 * Prebuilt contract WASM in wasm/, so a cold `npm run setup` need not compile
 * the Rust contracts (40 s on a 4 core machine, minutes on a slow one).
 *
 * Safe by construction:
 *  - wasm/manifest.json records a sha256 of every source file that goes into
 *    the contracts, and the sha256 of each WASM file.
 *  - setup uses wasm/ only if the source hash of this checkout equals the
 *    manifest's and every WASM file matches its sha256. Any change to the
 *    contract sources, or a damaged file, and setup builds from source.
 *  - CI builds from source and fails unless the build is byte for byte the
 *    committed WASM (`npm run wasm:check`). The build is reproducible: a fresh
 *    clone in another folder with an empty cargo cache gives the same bytes.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT, WASM_DIR } from "./config.ts";

export const CONTRACT_NAMES = ["liar_token", "pool_plain", "pool_pawl", "pawl_probe"] as const;
export type ContractName = (typeof CONTRACT_NAMES)[number];

export const PREBUILT_DIR = path.join(ROOT, "wasm");
const MANIFEST = path.join(PREBUILT_DIR, "manifest.json");

/** Crates whose source ends up in the contract WASM. */
const SOURCE_CRATES = [
  "crates/pawl_guard",
  "crates/pool_math",
  "crates/pool_core",
  "contracts/liar_token",
  "contracts/pool_plain",
  "contracts/pool_pawl",
  "contracts/pawl_probe",
];

export interface Manifest {
  note: string;
  sourceHash: string;
  builtWith: { rustc: string; stellarCli: string; target: string };
  files: Record<ContractName, string>;
}

const sha256 = (b: Buffer | string): string => crypto.createHash("sha256").update(b).digest("hex");

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

/** sha256 over the path and bytes of every file that feeds the contract build. */
export function sourceHash(): string {
  const files = [
    "Cargo.toml",
    "Cargo.lock",
    ...SOURCE_CRATES.flatMap((c) => [path.join(c, "Cargo.toml"), ...walk(path.join(ROOT, c, "src")).map((p) => path.relative(ROOT, p))]),
  ]
    .map((p) => p.split(path.sep).join("/"))
    .sort();
  const h = crypto.createHash("sha256");
  for (const f of files) {
    h.update(f + "\0");
    h.update(fs.readFileSync(path.join(ROOT, f)));
    h.update("\0");
  }
  return h.digest("hex");
}

export function readManifest(): Manifest | undefined {
  return fs.existsSync(MANIFEST) ? (JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as Manifest) : undefined;
}

/** The prebuilt WASM if it is safe to use for this checkout, else why not. */
export function usablePrebuilt(): { wasm: Record<ContractName, Buffer> } | { reason: string } {
  const m = readManifest();
  if (!m) return { reason: "no wasm/manifest.json" };
  if (m.sourceHash !== sourceHash()) return { reason: "the contract sources differ from the ones wasm/ was built from" };
  const wasm = {} as Record<ContractName, Buffer>;
  for (const n of CONTRACT_NAMES) {
    const p = path.join(PREBUILT_DIR, `${n}.wasm`);
    if (!fs.existsSync(p)) return { reason: `wasm/${n}.wasm is missing` };
    const b = fs.readFileSync(p);
    if (sha256(b) !== m.files[n]) return { reason: `wasm/${n}.wasm does not match its sha256` };
    wasm[n] = b;
  }
  return { wasm };
}

/** The WASM files in target/ from the last `stellar contract build`. */
export function builtWasm(): Record<ContractName, Buffer> {
  const missing = CONTRACT_NAMES.filter((n) => !fs.existsSync(path.join(WASM_DIR, `${n}.wasm`)));
  if (missing.length) throw new Error(`Build did not produce ${missing.join(", ")}`);
  return Object.fromEntries(CONTRACT_NAMES.map((n) => [n, fs.readFileSync(path.join(WASM_DIR, `${n}.wasm`))])) as Record<
    ContractName,
    Buffer
  >;
}

export function writeManifest(built: Record<ContractName, Buffer>, builtWith: Manifest["builtWith"]): Manifest {
  fs.mkdirSync(PREBUILT_DIR, { recursive: true });
  const files = {} as Record<ContractName, string>;
  for (const n of CONTRACT_NAMES) {
    fs.writeFileSync(path.join(PREBUILT_DIR, `${n}.wasm`), built[n]);
    files[n] = sha256(built[n]);
  }
  const m: Manifest = {
    note: "Written by `npm run wasm:pin`. setup uses these files only while sourceHash matches the checkout; CI checks a fresh build gives the same sha256.",
    sourceHash: sourceHash(),
    builtWith,
    files,
  };
  fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 2) + "\n");
  return m;
}

export { sha256 };
