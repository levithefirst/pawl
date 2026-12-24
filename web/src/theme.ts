import { ICONS } from "./icons.ts";

/** Dark unless light was chosen (and saved) on this device. Shared by both pages. */
export function setupTheme(): void {
  const btn = document.getElementById("theme-toggle");
  if (!btn) return;
  const current = (): "light" | "dark" => (document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
  const paint = (): void => {
    const t = current();
    btn.innerHTML = t === "dark" ? ICONS.sun : ICONS.moon;
    btn.setAttribute("aria-label", t === "dark" ? "Switch to light theme" : "Switch to dark theme");
  };
  btn.addEventListener("click", () => {
    const next = current() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("pawl-theme", next);
    } catch {
      // storage blocked: the choice lasts for this page view
    }
    paint();
  });
  paint();
}

/** Token symbols and RPC errors are someone else's text: never put them in the page as HTML. */
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
