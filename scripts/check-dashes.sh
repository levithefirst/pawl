#!/usr/bin/env bash
# Fails if any tracked text file contains an em dash (U+2014) or an en dash (U+2013).
set -euo pipefail
cd "$(dirname "$0")/.."
if git ls-files -z | xargs -0 env LC_ALL=C.UTF-8 grep -nP --binary-files=without-match '\x{2014}|\x{2013}' --; then
  echo "Dash check failed: replace the em or en dashes above with a comma, colon, parentheses or the word to." >&2
  exit 1
fi
echo "Dash check passed: no em or en dashes in tracked files."
