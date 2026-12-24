/** The /judges page: static text, the compiled snippet, and the live Horizon check. */
import "./style.css";
import poolPawlSource from "../../contracts/pool_pawl/src/lib.rs?raw";
import { extractSnippet } from "./extract.ts";
import { mountHorizonCheck } from "./horizon.ts";
import { mountSnippet } from "./html.ts";

const $ = (id: string): HTMLElement => document.getElementById(id)!;
mountSnippet($("snippet"), $("copy"), extractSnippet(poolPawlSource));
mountHorizonCheck($("horizon"), true);
