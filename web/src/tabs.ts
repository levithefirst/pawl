/**
 * The verification card in the hero: the attack replay and the token probe
 * share one place. Links to #live and #checker (from either page) open the
 * right tab and bring the card into view.
 */
type Name = "live" | "checker";
const NAMES: Name[] = ["live", "checker"];

export function mountTabs(): { show: (name: Name) => void } {
  const card = document.getElementById("proof-card")!;
  const tab = (n: Name): HTMLElement => document.getElementById(`tab-${n}`)!;

  const select = (name: Name): void => {
    for (const n of NAMES) {
      const on = n === name;
      tab(n).setAttribute("aria-selected", String(on));
      tab(n).tabIndex = on ? 0 : -1;
      document.getElementById(n)!.hidden = !on;
    }
  };
  const show = (name: Name): void => {
    select(name);
    const top = card.getBoundingClientRect().top;
    if (top < 56 || top > window.innerHeight * 0.4) {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      card.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    }
  };
  const named = (hash: string): Name | undefined => NAMES.find((n) => `#${n}` === hash);

  for (const [i, n] of NAMES.entries()) {
    tab(n).addEventListener("click", () => select(n));
    tab(n).addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const other = NAMES[1 - i]!;
      select(other);
      tab(other).focus();
    });
  }
  document.addEventListener("click", (e) => {
    const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    const name = link && named(link.hash);
    if (!name || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    history.replaceState(null, "", link.hash);
    show(name);
  });
  const fromHash = (): void => {
    const name = named(location.hash);
    if (name) show(name);
  };
  window.addEventListener("hashchange", fromHash);
  fromHash();
  return { show };
}
