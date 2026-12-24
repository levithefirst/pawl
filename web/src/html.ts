/** Token symbols and RPC errors are someone else's text: never put them in the page as HTML. */
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const RUST = /(\/\/.*)|("[^"]*")|\b(let|mut|fn|if|return|match|pub|use|const|move|as)\b|\b([A-Z]\w*)\b|\b(\w+)(?=!?\()|\b(\d[\d_]*)\b/g;
const CLASS = ["c", "s", "k", "t", "f", "n"];

/** Light syntax colours for a few lines of Rust. The text itself is unchanged. */
export function highlightRust(code: string): string {
  let out = "";
  let at = 0;
  for (const m of code.matchAll(RUST)) {
    const kind = CLASS[m.slice(1).findIndex((g) => g !== undefined)]!;
    out += `${esc(code.slice(at, m.index))}<span class="tk-${kind}">${esc(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  return out + esc(code.slice(at));
}

/** Fills a snippet block and wires its copy button. Shared by both pages. */
export function mountSnippet(block: HTMLElement, copy: HTMLElement, code: string, rust = true): void {
  if (rust) block.innerHTML = highlightRust(code);
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select and copy";
    }
    setTimeout(() => (copy.textContent = "Copy"), 2000);
  });
}
