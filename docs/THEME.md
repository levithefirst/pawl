# Pawl: theme and color system

All ratios below were computed with Python using the WCAG 2.1 relative luminance formula on Sun 13 Dec 2026. Rule: every text pair is 4.5:1 or better (AA), most are 7:1 or better (AAA). Edges and focus rings are 3:1 or better. Nothing a visitor must read is decorative.

Look in one line: a calm bank-vault ledger, not an AI landing page. Cold slate neutrals, one steel blue for links and "verify", and three jobs for color that never overlap: refusal red means the pool said no, verified green means a number was re-checked on chain, amber means an honest limit. No purple, no neon, no gradient blobs, no glass cards.

## 1. Palette (token: light / dark: use)
--bg: #F6F8FA / #0A0E13: page
--surface: #FFFFFF / #111821: cards, the two pool panels
--surface-2: #EBEFF4 / #19222E: raised rows, code blocks, table stripes
--edge: #6F7D92 / #5B6B80: inputs, pool frames, focus ring (UI edge, 3:1)
--hairline: #D5DCE5 / #243040: decorative dividers only, never the only boundary of something clickable
--text: #0E1620 / #E8EDF3: body and headlines
--muted: #445063 / #A3B0C0: captions, helper text (still AAA)
--accent: #0A5C99 / #6CB8F5: links, verify button, hash links
--refuse: #B42318 / #FF7A70: drained pool, "Swap refused", attack button
--refuse-bg: #FDECEA / #2B1215: tint behind refusal text
--verified: #0A7142 / #42D790: guarded pool balance intact, "re-checked on chain"
--verified-bg: #E5F5EC / #0E2A1D: tint behind verified text
--warn: #7A4A00 / #F6B94A: "What I do not claim" notes
--warn-bg: #FFF3D6 / #2A2007: tint behind warnings
--on-fill: #FFFFFF / #0A0E13: label color on solid red, blue or green fills

Brand mark colors (logo): ink #0E1620, paper #F6F8FA, steel blue #0A5C99 (light) or #6CB8F5 (dark).

## 2. CSS custom properties (paste into :root)
```css
:root {
  color-scheme: light dark;
  --bg:#F6F8FA; --surface:#FFFFFF; --surface-2:#EBEFF4;
  --edge:#6F7D92; --hairline:#D5DCE5;
  --text:#0E1620; --muted:#445063; --accent:#0A5C99;
  --refuse:#B42318; --refuse-bg:#FDECEA;
  --verified:#0A7142; --verified-bg:#E5F5EC;
  --warn:#7A4A00; --warn-bg:#FFF3D6; --on-fill:#FFFFFF;
  --font-ui:"IBM Plex Sans", system-ui, sans-serif;
  --font-mono:"IBM Plex Mono", ui-monospace, monospace;
  --radius:10px; --radius-sm:6px;
}
:root[data-theme="dark"] {
  --bg:#0A0E13; --surface:#111821; --surface-2:#19222E;
  --edge:#5B6B80; --hairline:#243040;
  --text:#E8EDF3; --muted:#A3B0C0; --accent:#6CB8F5;
  --refuse:#FF7A70; --refuse-bg:#2B1215;
  --verified:#42D790; --verified-bg:#0E2A1D;
  --warn:#F6B94A; --warn-bg:#2A2007; --on-fill:#0A0E13;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg:#0A0E13; --surface:#111821; --surface-2:#19222E;
    --edge:#5B6B80; --hairline:#243040;
    --text:#E8EDF3; --muted:#A3B0C0; --accent:#6CB8F5;
    --refuse:#FF7A70; --refuse-bg:#2B1215;
    --verified:#42D790; --verified-bg:#0E2A1D;
    --warn:#F6B94A; --warn-bg:#2A2007; --on-fill:#0A0E13;
  }
}
:focus-visible { outline:3px solid var(--accent); outline-offset:2px; }
@media (prefers-reduced-motion: reduce) { * { animation:none !important; transition:none !important; } }
```
Theme switch: a sun/moon icon button top right, default follows the system, choice saved in localStorage. Both themes must be screenshot-checked before every judging round.

## 3. Typography
- IBM Plex Sans (400, 600) for headlines and body. IBM Plex Mono (400, 600) for every number, balance, transaction hash and code block. Two families only, self-hosted WOFF2 Latin subsets, font-display:swap, no CDN at runtime.
- Scale (mobile first, 16px base): hero headline 32px/1.15 on phone, 52px/1.1 on desktop, weight 600, letter-spacing -0.01em. Section titles 24px. Body 17px/1.55. Captions 14px. Mono numbers 20px to 40px, font-variant-numeric: tabular-nums so balances do not jitter while they drain.
- Line length 60 to 70 characters. No all-caps blocks, no gradient text.

## 4. Contrast
All pairs above were checked: light theme lowest text pair 5.39:1 (green on its tint), dark theme lowest 6.89:1 (red on its tint), UI edges 3.93:1 and 4.18:1 light, 3.56:1 and 3.28:1 dark. Re-check with a script in CI or NOTES.md if you change any color.
Rules: never put red text on green or green on red; never use color alone (every red or green state also has a word and an icon: "Drained" with an X, "Refused" with a shield check); amber is only for honest-limit notes; hairlines are decoration, the visible boundary of anything interactive uses --edge.

## 5. Five-second test: hero layout spec
A visitor must be able to say "it is a trading pool that cancels the trade when a coin lies" within five seconds, with no wallet and no jargon. Phone first (390px wide).
- Pill (small, above headline): "Free live demo. No wallet. No login."
- Headline (H1): "This trading pool cancels the trade when a coin lies about what it sent."
- Subline: "On 6 Dec 2026 a Stellar pool lost $119,600 to exactly that. Press the button and watch the same attack hit two pools."
- One primary button (red fill, full width on phone): "Run the Dec 6 attack"
- Secondary text link under it (accent): "See the 14 transaction links"

Layout, top to bottom: pill and sun/moon toggle; H1 (2 lines desktop, 4 lines phone); subline; button and link; two panels side by side, "ORDINARY POOL" and "PAWL POOL", each with Reserve (real starting number), a bar, and status "waiting" (phone: panels stack, Ordinary first, both visible without scrolling far past the button); then the Proof Line strip in mono, one sentence, exactly as replay prints it.

Panel states after the button:
- Ordinary pool: bar drains, number counts down in mono, panel tint --refuse-bg, status "Drained" with the real amount left and an X icon.
- Pawl pool: bar does not move, panel tint --verified-bg, status "Refused 7 of 7." with the real amount left and a shield-check icon, plus a log line per attempt like "Swap refused: coin claimed 100, pool received 0" in mono, using real numbers.
- Each attempt row ends with a short hash link (accent) that opens the transaction on stellar.expert testnet.
- Show each attempt optimistically (spinner then result); whole run under 20 seconds.

Below the fold, in this order, one idea per section with a plain title:
1. What happened on 6 Dec (3 line timeline: 12:42 UTC first drain, 13:22 UTC pause, 40 minutes, about $119.6K, 6 pools).
2. What Pawl does (3 short steps with icons: count the pot before, take the coin, count the pot after, cancel if it does not add up).
3. Add it to your pool in 5 lines (the snippet, copy button).
4. Check a coin before you list it (the checker command and a real sample output).
5. What I do not claim (amber panel: a coin that also lies about its own balance can fool the check, as full_liar_fools_balance_check proves; the replicas are not the real contracts).
6. Proof (all 14 hashes in a mono table with Verified badges, repo link, npm run replay).

Copy rules: first person ("I built"), what the LP, the pool team and the judge get comes first, short sentences, no AI-sounding filler, no "leverage", "robust", "seamless", "next-gen". Use "coin" at the top of the page and "token" only below the fold. No em or en dashes.
Accessibility: every status has text, icon and color; visible focus ring; run triggers with Enter and Space; prefers-reduced-motion turns the drain into an instant state change.
