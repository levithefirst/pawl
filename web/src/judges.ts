/** The /judges page: static text, the compiled snippet, and the live Horizon check. */
import "./style.css";
import poolPawlSource from "../../contracts/pool_pawl/src/lib.rs?raw";
import { extractSnippet } from "./extract.ts";
import { mountHorizonCheck } from "./horizon.ts";
import { setupTheme } from "./theme.ts";

setupTheme();
const snippet = extractSnippet(poolPawlSource);
document.getElementById("snippet")!.textContent = snippet;
const copy = document.getElementById("copy")!;
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(snippet);
    copy.textContent = "Copied";
  } catch {
    copy.textContent = "Select and copy";
  }
  setTimeout(() => (copy.textContent = "Copy"), 2000);
});
mountHorizonCheck(document.getElementById("horizon")!);
