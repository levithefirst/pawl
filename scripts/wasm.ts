/**
 * npm run wasm:pin    build the contracts and store the WASM in wasm/ with a manifest
 * npm run wasm:check  build the contracts and fail unless the build equals wasm/
 *                     (CI runs this, so the committed WASM is always the source)
 */
import { execFileSync } from "node:child_process";
import { CONTRACT_NAMES, builtWasm, readManifest, sha256, sourceHash, writeManifest } from "./lib/prebuilt.ts";

const tool = (cmd: string, args: string[]): string => execFileSync(cmd, args, { encoding: "utf8" }).trim();

function build(): void {
  execFileSync("stellar", ["contract", "build"], { stdio: "inherit" });
}

if (process.argv.includes("--pin")) {
  build();
  const m = writeManifest(builtWasm(), {
    rustc: tool("rustc", ["--version"]),
    stellarCli: tool("stellar", ["--version"]).split("\n")[0] ?? "",
    target: "wasm32v1-none",
  });
  for (const n of CONTRACT_NAMES) console.log(`wasm/${n}.wasm  ${m.files[n]}`);
  console.log(`source hash ${m.sourceHash}`);
} else {
  build();
  const m = readManifest();
  if (!m) {
    console.error("No wasm/manifest.json. Run npm run wasm:pin.");
    process.exit(1);
  }
  let bad = 0;
  const src = sourceHash();
  if (src !== m.sourceHash) {
    console.error(`FAIL source hash ${src} differs from the manifest's ${m.sourceHash}. Run npm run wasm:pin and commit wasm/.`);
    bad++;
  }
  const built = builtWasm();
  for (const n of CONTRACT_NAMES) {
    const h = sha256(built[n]);
    const ok = h === m.files[n];
    if (!ok) bad++;
    console.log(`${ok ? "OK  " : "FAIL"} ${n}.wasm  built ${h}${ok ? "" : `, wasm/ has ${m.files[n]}`}`);
  }
  if (bad) {
    console.error("The committed WASM is not what this source builds. Run npm run wasm:pin and commit wasm/.");
    process.exit(1);
  }
  console.log("A fresh build from source is byte for byte the WASM in wasm/.");
}
