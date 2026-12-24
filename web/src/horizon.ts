/**
 * "Verify live on Horizon": the visitor's own browser asks Stellar's public
 * testnet Horizon for every transaction this repository records, and compares
 * the answer with the recorded result. No Pawl server is involved.
 */
import { transactions } from "virtual:recorded-txs";
import { ICONS } from "./icons.ts";

const HORIZON = "https://horizon-testnet.stellar.org/transactions/";
const EXPLORER = "https://stellar.expert/explorer/testnet/tx/";
const PARALLEL = 10;

type Answer = "pass" | "fail" | "unreachable";
const WORD = { pass: "Pass", fail: "Fail", unreachable: "No answer" } as const;

/** Pass: Horizon returns this hash, and it succeeded or failed on chain exactly as recorded. */
async function check(tx: { hash: string; refused: boolean }): Promise<{ answer: Answer; note: string }> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(HORIZON + tx.hash, { signal: AbortSignal.timeout(10_000) });
      if (res.status === 404) return { answer: "fail", note: "not found on Horizon" };
      if (res.ok) {
        const j = (await res.json()) as { hash?: string; successful?: boolean; ledger?: number };
        if (j.hash !== tx.hash) return { answer: "fail", note: "Horizon returned another transaction" };
        if (j.successful !== !tx.refused) return { answer: "fail", note: `recorded as ${tx.refused ? "refused" : "succeeded"}, chain says otherwise` };
        return { answer: "pass", note: `ledger ${j.ledger}, ${tx.refused ? "refused on chain, as recorded" : "succeeded, as recorded"}` };
      }
    } catch {
      // timeout or network: try again
    }
    if (attempt === 2) return { answer: "unreachable", note: "Horizon did not answer" };
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
  }
}

export function mountHorizonCheck(root: HTMLElement): void {
  const total = transactions.length;
  root.innerHTML = `
    <div class="hz-top">
      <button class="btn-pill" type="button" data-hz-run>Verify live on Horizon</button>
      <p class="hz-count" role="status" aria-live="polite">${total} transactions to check. Your browser asks Stellar's public Horizon server directly.</p>
    </div>
    <div class="bar" aria-hidden="true"><div class="fill" style="transform:scaleX(0)"></div></div>
    <details class="hz-all"><summary>Show all ${total} with explorer links</summary><ol class="hz-list">${transactions
      .map((t) => `<li><a class="mono" href="${EXPLORER}${t.hash}" target="_blank" rel="noopener">${t.hash.slice(0, 10)}...${t.hash.slice(-6)}</a> <span class="hz-note">${t.refused ? "recorded as refused" : "recorded as succeeded"}</span></li>`)
      .join("")}</ol></details>`;
  const btn = root.querySelector<HTMLButtonElement>("[data-hz-run]")!;
  const count = root.querySelector<HTMLElement>(".hz-count")!;
  const fill = root.querySelector<HTMLElement>(".fill")!;
  const notes = [...root.querySelectorAll<HTMLElement>(".hz-note")];

  btn.addEventListener("click", async () => {
    btn.disabled = true;
    root.dataset.state = "running";
    const n: Record<Answer, number> = { pass: 0, fail: 0, unreachable: 0 };
    const t0 = performance.now();
    let next = 0;
    const paint = (done: boolean): void => {
      const seen = n.pass + n.fail + n.unreachable;
      fill.style.transform = `scaleX(${seen / total})`;
      const extra = n.unreachable > 0 ? `, ${n.unreachable} with no answer` : "";
      const time = done ? ` Checked at ${new Date().toISOString().slice(11, 19)} UTC in ${((performance.now() - t0) / 1000).toFixed(1)} s.` : "";
      count.innerHTML = `<b class="mono">${n.pass} passed, ${n.fail} failed</b>${extra}, ${seen} of ${total} checked.${time}`;
    };
    paint(false);
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        while (next < total) {
          const i = next++;
          const r = await check(transactions[i]!);
          n[r.answer]++;
          notes[i]!.innerHTML = `<b class="hz-${r.answer}">${r.answer === "pass" ? ICONS.check : ""}${WORD[r.answer]}</b> ${r.note}`;
          paint(false);
        }
      }),
    );
    paint(true);
    root.dataset.state = n.pass === total ? "pass" : "fail";
    btn.disabled = false;
    btn.textContent = "Verify again";
  });
}
