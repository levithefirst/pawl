#!/usr/bin/env bash
# Runs pawl-check on a list of tokens and fails if any must not be listed.
# Used by .github/workflows/pawl-check-template.yml.
#   TOKENS         tokens, one per line or separated by commas
#   TOKEN_FILE     or a file with them, relative to ../caller
#   NETWORK        mainnet (default) or testnet
#   ALLOW_UNKNOWN  true: a token that could not be probed does not fail the gate
# A line is a contract id and, optionally, an address that holds the token.
set -euo pipefail
network="${NETWORK:-mainnet}"
list="${TOKENS:-}"
if [ -n "${TOKEN_FILE:-}" ]; then list="$list"$'\n'"$(cat "${CALLER_DIR:-../caller}/$TOKEN_FILE")"; fi
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
printf '| Token | Verdict |\n|---|---|\n' >>"$summary"

checked=0
failed=0
while read -r coin holder _; do
  [ -n "$coin" ] || continue
  if ! [[ "$coin" =~ ^C[A-Z2-7]{55}$ ]]; then
    echo "Not a contract id: $coin"
    failed=$((failed + 1))
    continue
  fi
  args=("$coin" --network "$network")
  if [ -n "$holder" ]; then args+=(--holder "$holder"); fi
  code=0
  node cli/bin/pawl-check.mjs "${args[@]}" || code=$?
  checked=$((checked + 1))
  case "$code" in
    0) verdict=PASS ;;
    2) verdict=SUSPECT; failed=$((failed + 1)) ;;
    *) verdict=UNKNOWN; if [ "${ALLOW_UNKNOWN:-false}" != true ]; then failed=$((failed + 1)); fi ;;
  esac
  echo "| \`$coin\` | $verdict |" >>"$summary"
  echo
done < <(printf '%s\n' "$list" | sed 's/#.*//' | tr ',' '\n')

if [ "$checked" -eq 0 ] && [ "$failed" -eq 0 ]; then echo "No tokens given."; exit 1; fi
if [ "$failed" -gt 0 ]; then echo "LISTING GATE FAILED: $failed token(s) did not pass."; exit 1; fi
echo "LISTING GATE OK: $checked token(s) passed."
