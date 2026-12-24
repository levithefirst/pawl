declare module "*?raw" {
  const text: string;
  export default text;
}
declare module "*.css";

/** Built by web/vite.config.ts from the files in data/. */
declare module "virtual:recorded-txs" {
  export const transactions: { hash: string; refused: boolean }[];
}
declare module "virtual:mainnet-scan" {
  type Counts = Record<"PASS" | "UNKNOWN" | "SUSPECT", number>;
  export const scan: {
    scannedAt: string;
    summary: { tokens: number; sac: Counts; wasm: Counts };
    tokens: { contract: string; symbol: string; kind: "sac" | "wasm"; verdict: "PASS" | "UNKNOWN" | "SUSPECT"; saw: string; holder?: string; receiver?: string }[];
  };
}
