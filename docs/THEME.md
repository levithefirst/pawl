# Pawl: theme and color system

This is the spec of the page as built on main (web/index.html and web/src/style.css). Contrast ratios below were computed with Python using the WCAG 2.1 relative luminance formula on Thu 17 Dec 2026, from the values in web/src/style.css. Rule: every text pair is 4.5:1 or better (AA), most are 6:1 or better.

Look in one line: pure black, white type, hairlines and a lot of empty space. Color is kept for real data states only: refusal red means the pool paid or was drained, verified green means the pool refused or a number was re-checked on chain, amber means an honest limit, steel blue is for links. No purple, no gradient fills, no neon, no glass cards, no card behind the hero chart.

## 1. Palette (token: dark / light: use)
Dark is the default. A visitor who saved the light theme (localStorage key `pawl-theme`) gets light.

--bg: #000000 / #FFFFFF: page (also --surface)
--surface-2: #0B0B0C / #F4F4F5: raised rows
--code-bg: #0A0A0B / #F7F7F8: code panels
--hairline: rgba(255,255,255,0.08) / rgba(0,0,0,0.08): section rules, table rows, card borders
--hairline-2: rgba(255,255,255,0.16) / rgba(0,0,0,0.16): outlined buttons and code panels
--edge: rgba(255,255,255,0.28) / rgba(0,0,0,0.32): the strongest border, used sparingly
--text: #F4F4F5 / #09090B: headlines and body
--muted: #A1A1AA / #52525B: captions, helper text, the hero subline
--faint: #8A8A93 / #5F5F68: axis ticks and the least important notes
--accent: #6CB8F5 / #0A5C99: links, hash links, focus ring
--refuse: #FF7A70 / #B42318: a drained pool and the red line of the chart (XLM paid out)
--verified: #42D790 / #0A7142: Refused 7 of 7, a refused swap, the guarded (green) line of the chart, Verified badges
--warn: #F6B94A / #7A4A00: "What I do not claim" and the known limit
--refuse-bg, --verified-bg: the same color at 8% (dark) or 6% (light) alpha, behind badges
--cta-bg, --cta-text: #FFFFFF on #000000 (dark) / #09090B on #FFFFFF (light): the one pill button style, never a colored fill

Logo: the Ratchet Catch mark (an open ring with three ratchet teeth and a blue catch wedge). Dark: ring #E8EDF3, wedge #6CB8F5. Light: ring #0F1B2B, wedge #0B5EA8. It is one SVG symbol filled from the tokens --logo-ring and --logo-wedge, so it follows the theme, and the favicon (web/public/favicon.svg) uses the same colors with prefers-color-scheme.

## 2. Where the tokens live
web/src/style.css, `:root, :root[data-theme="dark"]` for dark and `:root[data-theme="light"]` for light. The head script in web/index.html sets data-theme="light" only when the saved choice is light, so the page is dark with no saved choice, even on a light system. The toggle is a sun or moon icon button in the top right of the nav and saves the choice. Both themes must be screenshot-checked before every judging round.

## 3. Typography
- IBM Plex Sans (400, 600) for headlines and every line of body text. IBM Plex Mono (400, 600) only for numbers, axis ticks, balances, transaction hashes and code, with font-variant-numeric: tabular-nums so balances do not jitter while they drain. Two families only, self-hosted WOFF2 Latin subsets, font-display:swap, no CDN at runtime. No monospace body copy.
- Scale (mobile first, 16px base): hero headline 44px on phone, 60px from 760px wide and 58px at 1024px and up, weight 600, line-height 1.02, letter-spacing -0.04em, three short lines. Hero subline 17px/1.55. Section titles are large and plain, body 16px to 17px, captions 14px.
- Line length 60 to 70 characters. No all-caps blocks, no gradient text.

## 4. Contrast
Text on the page background: dark text 19.11:1, muted 8.19:1, faint 6.14:1, accent 9.81:1, refuse 8.27:1, verified 11.35:1, warn 11.96:1. Light text 19.90:1, muted 7.73:1, faint 6.32:1, accent 6.99:1, refuse 6.57:1, verified 6.08:1, warn 7.48:1. Red on its tint 7.68:1 dark and 5.96:1 light, green on its tint 10.40:1 dark and 5.56:1 light. The pill button is 21.00:1 in dark and 19.90:1 in light. Logo ring on the page 17.84:1 dark and 17.33:1 light, wedge 9.81:1 dark and 6.60:1 light.
Known gap: the --edge border is 2.26:1 against black and 2.24:1 against white, under the 3:1 that WCAG 1.4.11 asks of a control boundary. Every bordered control also carries a text label that passes AA, and axe reports no violations in either theme, but the border alone does not meet 3:1. Raise --edge if a bordered control without a label is ever added.
Re-check with a script in CI or NOTES.md if you change any color.
Rules: never put red text on green or green on red; never use color alone (every red or green state also has a word and an icon: "Drained" with an X, "Refused" with a shield check); amber is only for honest-limit notes; hairlines are decoration.

## 5. Five-second test: hero layout spec
A visitor must be able to say "it is a trading pool that cancels the trade when a coin lies" within five seconds, with no wallet and no jargon. Desktop first at 1440x900, one column on a phone (390px wide).
- Nav (60px, sticky, hairline below): the logo and "Pawl", then five plain text links (Live proof, Phoenix, Checker, Guard, Limits); on the right the theme toggle and one pill button "Use Pawl". No status pills in the nav.
- Hero, two columns from 1024px (5fr and 6fr, wide vertical space, one column on a phone). No eyebrow badge, no status dot, no monospace body text, no timestamp lines and no cards in the hero.
- Left column, exactly three things:
  1. Headline (H1): "Trust the balance, not the token's word." in three lines.
  2. Subline: "Six Stellar pools lost about $119,600 on 6 Dec 2026 to a token that lied about what it sent. Pawl counts the pool's own balance and cancels the trade when the two disagree."
  3. One pill button "Run the Dec 6 attack" (white on black in dark, near black in light, never red) and one quiet text link "See the 14 transaction links".
- Right column, the chart with no card or border: a small logo icon and the title "Phoenix, 10% spread cap" with the line "XLM paid out across 20 phantom swaps on testnet", then a smooth curve on black. Phoenix as published climbs to 623.1105179 XLM over the 20 phantom swaps (red, with glowing nodes at swaps 1, 5, 10, 15 and 20, dashed drop lines and sparse mono labels). With the Pawl guard it stays flat at 0.0000000 XLM, 20 of 20 refused #333 (green). Every number is computed from data/outside-capped-replay.json when the page loads. The lines draw in once; prefers-reduced-motion shows the final state with no animation. The chart has a text description for screen readers.

Below the hero, the first section is Live proof (id live):
- A line saying whether the page is live or the recorded run, with the "Replay the run" button, then the verdict line, the two verdict cards (Ordinary pool "Drained", Pawl pool "Refused 7 of 7"), the Proof Line as one sentence exactly as replay prints it, and the out of scope sentence linked to the known limit.
- Then the two pool panels side by side (stacked on a phone, Ordinary first), each with Reserve (real starting number), a bar and a status "Waiting".

Panel states after the button:
- Ordinary pool: bar drains, number counts down in mono, bar and status in --refuse, status "Drained" with the real amount left and an X icon.
- Pawl pool: bar does not move, status "Refused 7 of 7." in --verified with the real amount left and a shield-check icon, plus a log line per attempt like "Swap refused: coin claimed 100, pool kept 0" using real numbers.
- Each attempt row ends with a short hash link (accent) that opens the transaction on stellar.expert testnet.
- Show each attempt optimistically (spinner then result); whole run under 20 seconds. The page scrolls to Live proof when the run starts from the hero.

Below Live proof, in this order, one idea per section with a plain title, hairline rules between sections and hairline framed tables and code panels:
1. Every transaction (all 14 hashes in a table with Verified badges).
2. What happened on 6 Dec (3 line timeline: 12:42 UTC first drain, 13:22 UTC pause, 40 minutes, about $119.6K, 6 pools).
3. What Pawl does (3 short steps: count the pot before, take the coin, count the pot after, cancel if it does not add up).
4. Second proof: a real pool I did not write (the Phoenix tables, 4 of 7 and the 20 swap table with the 10% cap).
5. Check a token before you list it (the checker command and a real sample output).
6. Add it to your pool in 5 lines (the snippet, Copy button).
7. What it costs to add Pawl.
8. What I do not claim (amber note: the replicas are not the real contracts, the checker is not a guarantee).
9. What Pawl cannot catch (the known limit: a coin that also lies in balance(), with its testnet run).
10. Use Pawl in your pool, and what's next.

Copy rules: first person ("I built"), what the LP, the pool team and the judge get comes first, short sentences, no AI-sounding filler, no "leverage", "robust", "seamless", "next-gen". Use "coin" at the top of the page and "token" only below the fold. No em or en dashes.
Accessibility: every status has text, icon and color; visible focus ring; run triggers with Enter and Space; prefers-reduced-motion turns the drain into an instant state change.
