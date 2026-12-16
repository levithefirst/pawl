/**
 * npm run extend: keep every deployed entry alive for as long as the network
 * allows. Extends, in one ExtendFootprintTTL transaction:
 *   - every contract instance (LIAR, both pools, the probe, the checker
 *     fixtures, and the native XLM asset contract the pools pay out from),
 *   - every uploaded WASM code entry,
 *   - the LIAR storage the demo depends on (balances and lie modes of the
 *     pools and the demo accounts, fixture holder balances).
 * Then reads each entry's new expiry ledger and prints an estimated date.
 *
 * Testnet only. If anything has already expired, `npm run setup` redeploys
 * fresh replicas.
 */
import { Address, Operation, SorobanDataBuilder, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE } from "./lib/config.ts";
import { INCLUSION_FEE, assertTestnet, sendAndPoll, server } from "./lib/chain.ts";
import { loadDeployments } from "./lib/deployments.ts";
import { loadAccounts } from "./lib/keys.ts";

/** Seconds per ledger used for the date estimate (testnet targets about 5 s). */
const SECONDS_PER_LEDGER = 5;

interface Target {
  label: string;
  key: xdr.LedgerKey;
}

const instanceKey = (id: string): xdr.LedgerKey =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(id).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

const codeKey = (hashHex: string): xdr.LedgerKey =>
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hashHex, "hex") }));

/** liar_token's `DataKey::<variant>(Address)`, stored as persistent data. */
const tokenKey = (tokenId: string, variant: "Balance" | "ModeFor", holder: string): xdr.LedgerKey =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(tokenId).toScAddress(),
      key: xdr.ScVal.scvVec([nativeToScVal(variant, { type: "symbol" }), Address.fromString(holder).toScVal()]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

const keyId = (k: xdr.LedgerKey): string => Buffer.from(k.toXDR("raw")).toString("base64");

async function maxEntryTtl(): Promise<number> {
  const key = xdr.LedgerKey.configSetting(
    new xdr.LedgerKeyConfigSetting({ configSettingId: xdr.ConfigSettingId.configSettingStateArchival }),
  );
  const res = await server.getLedgerEntries(key);
  const entry = res.entries[0];
  if (!entry || entry.val.type !== "configSetting" || entry.val.configSetting.type !== "configSettingStateArchival") {
    throw new Error("Could not read the network's state archival settings");
  }
  return entry.val.configSetting.stateArchivalSettings.maxEntryTtl;
}

async function liveUntil(targets: Target[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < targets.length; i += 100) {
    const res = await server.getLedgerEntries(...targets.slice(i, i + 100).map((t) => t.key));
    for (const e of res.entries) if (e.liveUntilLedgerSeq !== undefined) out.set(keyId(e.key), e.liveUntilLedgerSeq);
  }
  return out;
}

async function main(): Promise<void> {
  await assertTestnet();
  const d = loadDeployments();
  const a = loadAccounts();
  const liar = d.contracts.liar.id;

  const targets: Target[] = [
    { label: "instance liar_token", key: instanceKey(liar) },
    { label: "instance pool_plain", key: instanceKey(d.contracts.plain.id) },
    { label: "instance pool_pawl", key: instanceKey(d.contracts.pawl.id) },
    { label: "instance pool_pawl copy (known limit)", key: instanceKey(d.contracts.pawlLimit.id) },
    { label: "instance pawl_probe", key: instanceKey(d.contracts.probe.id) },
    { label: "instance XLM asset contract", key: instanceKey(d.contracts.xlm.id) },
    ...Object.entries(d.checkerFixtures).map(([name, f]) => ({ label: `instance fixture ${name}`, key: instanceKey(f.id) })),
    ...Object.entries(d.wasm).map(([name, w]) => ({ label: `wasm ${name}`, key: codeKey(w.hash) })),
  ];
  const holders: [string, string][] = [
    ["pool_plain", d.contracts.plain.id],
    ["pool_pawl", d.contracts.pawl.id],
    ["pool_pawl copy (known limit)", d.contracts.pawlLimit.id],
    ["known limit account", a.limit.publicKey()],
    ["admin", a.admin.publicKey()],
    ["honest", a.honest.publicKey()],
    ["sink", a.sink.publicKey()],
    ...a.attackers.plain.map((k, i): [string, string] => [`plain attacker ${i + 1}`, k.publicKey()]),
    ...a.attackers.pawl.map((k, i): [string, string] => [`pawl attacker ${i + 1}`, k.publicKey()]),
  ];
  for (const [name, h] of holders) {
    targets.push({ label: `LIAR balance of ${name}`, key: tokenKey(liar, "Balance", h) });
    targets.push({ label: `LIAR mode of ${name}`, key: tokenKey(liar, "ModeFor", h) });
  }
  for (const [name, f] of Object.entries(d.checkerFixtures)) {
    targets.push({ label: `fixture ${name} balance of holder`, key: tokenKey(f.id, "Balance", f.holder) });
  }

  // Only entries that exist can be extended.
  const before = await liveUntil(targets);
  const live = targets.filter((t) => before.has(keyId(t.key)));
  const missing = targets.filter((t) => !before.has(keyId(t.key)));

  const maxTtl = await maxEntryTtl();
  const latest = (await server.getLatestLedger()).sequence;
  // extendTo counts from the ledger the transaction lands in, which is not
  // yet known: stay one below the maximum.
  const extendTo = maxTtl - 1;
  console.log(`Network max entry TTL: ${maxTtl} ledgers. Extending ${live.length} entries by up to ${extendTo} ledgers (latest ledger ${latest}).`);

  const source = await server.getAccount(a.admin.publicKey());
  const data = new SorobanDataBuilder().setReadOnly(live.map((t) => t.key)).build();
  const draft = new TransactionBuilder(source, { fee: INCLUSION_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(Operation.extendFootprintTtl({ extendTo }))
    .setSorobanData(data)
    .setTimeout(120)
    .build();
  const tx = await server.prepareTransaction(draft);
  tx.sign(a.admin);
  const outcome = await sendAndPoll(tx);
  console.log(`ExtendFootprintTTL ${outcome.status} in ledger ${outcome.ledger}: https://stellar.expert/explorer/testnet/tx/${outcome.hash}`);
  if (outcome.status !== "SUCCESS") process.exit(1);

  const after = await liveUntil(live);
  const now = (await server.getLatestLedger()).sequence;
  const start = Date.now();
  console.log(`\nNew expiry (estimated at ${SECONDS_PER_LEDGER} s per ledger from ledger ${now}):`);
  for (const t of live) {
    const until = after.get(keyId(t.key));
    if (until === undefined) continue;
    const date = new Date(start + (until - now) * SECONDS_PER_LEDGER * 1000);
    console.log(`  ${t.label.padEnd(42)} ledger ${until}  about ${date.toISOString().slice(0, 10)}`);
  }
  if (missing.length > 0) {
    console.log(`\nNot found (never created, nothing to extend): ${missing.map((t) => t.label).join(", ")}`);
  }
  console.log("\nIf an entry ever expires anyway, `npm run setup` deploys fresh replicas.");
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
