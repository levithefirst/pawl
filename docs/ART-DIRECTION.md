# Pawl web: art direction (ui-redesign-auto)

One line: a pool guard that reads like a lab instrument. The page opens on the measured drain curve, red climbing to 623.1105179 XLM, green flat at 0.0000000, and lets the numbers make the argument.

Direction: Technical instrument (designer-brain 3.4) with Swiss grid discipline. Dark is the default theme; light stays as a designed alternate.

## References (each has one job)
1. Auto, https://auto.sh/ (primary, hero). Pure dark canvas, left aligned copy stack, and a real benchmark chart on a fine dotted grid on the right with every point labelled. Translated as: the Phoenix 10% spread cap run (20 phantom swaps) plotted from data/outside-capped-replay.json. Unguarded copy climbs in red, guarded copy stays flat in green, dotted drop lines under the labelled swaps. Not taking: the email capture field, the white pill nav button, the purple or blue tinted points.
2. Dash0, https://www.dash0.com/ (type and instrument detail). Thin tick marks, mono readouts, numbered evidence. Translated as: mono section indices (01, 02...), tick ruled axes, and a ratchet cursor that steps one swap at a time under the chart with a live readout. Not taking: its light screenshot container or any AI wording.
3. Xata, https://xata.io/ (section rhythm). Code first rows with status chips. Translated as: hairline framed ledgers for the proof tables, status chips for Refused and Paid, terminal surfaces for pawl-check and the guard snippet. Not taking: gradient headline words, logo walls.

## Voice
Plain, sober, proof driven. Real numbers only, every one traced to a data file or a testnet transaction. No hype words. No em or en dashes anywhere. Brand is "Pawl", author is levithefirst.

## Type
IBM Plex Sans 600 for display (tracking -0.035em, leading 1.0) and 400 for body. IBM Plex Mono 400 and 600 for numbers, labels, axes and code. Tabular numerals on every number. Two families, both self hosted.

## Tokens (from docs/THEME.md, dark first)
bg #0A0E13, surface #111821, surface-2 #19222E, hairline #243040, edge #5B6B80, text #E8EDF3, muted #A3B0C0.
refuse #FF7A70 (paid, drained, attack button), verified #42D790 (refused, safe), warn #F6B94A (limits), accent #6CB8F5 (links).
Light theme keeps THEME.md light values unchanged.

## Motion
One set piece: the drain curve draws in (stroke offset, 2.4 s), points settle in order, then a ratchet cursor steps through swaps 1 to 20 and the readout below the chart updates. Reduced motion: the finished chart with the cursor parked on swap 20. Everything else is still, apart from the existing run animation.

## Layout
Floating hairline header with the existing shield mark. Hero: 12 col split, copy and verdicts left, chart right. Below: the two pools, then numbered ledger sections with a sticky mono index on the left and content on the right: incident, mechanism, proof, Phoenix outside proof, pawl-check, integrate, cost, limits, next.

## Must not look like
Nox (Cal Sans, 96 tick dial, floating cards), TNL (drum tabs, warm paper), Herald (vellum and wax seal), Skald (clay and serif). No purple, no glow, no gradients, no glass, no icon card grid, no centred hero, no logo wall.
