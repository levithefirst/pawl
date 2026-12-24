#!/usr/bin/env bash
# Runs the 7 Pawl drain attempts against Phoenix's pool contract, a real
# open-source Soroban pool, at a pinned upstream commit, in three copies:
#   upstream  the pool exactly as upstream, plus only the test file
#   pawl      the same, plus the check written inline (pawl-guard.patch, the
#             copy deployed for the testnet proof)
#   crate     the same, plus the pawl_guard crate and its five lines
#             (pawl-guard-crate.patch)
# Each copy runs the pool's whole test suite: Phoenix's own tests plus the
# Pawl tests (attack-tests.patch adds src/tests/pawl_attacks.rs).
#
# Uses Rust 1.81.0 from rust-toolchain.toml (the same as upstream's; rustup
# installs it on first use). Works in examples/phoenix-pool/.work (gitignored).
# The built WASM of each copy is left in .work/wasm/<copy>/ for the testnet
# replay (npm run outside:setup).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
commit=aa9bfc000166e3ccdc30281b5181bbd8046fd35d
work="$here/.work/phoenix"

if [ ! -d "$work/.git" ]; then
  mkdir -p "$here/.work"
  git clone --quiet https://github.com/Phoenix-Protocol-Group/phoenix-contracts "$work"
fi
cd "$work"
git fetch --quiet origin "$commit" 2>/dev/null || true

for copy in upstream pawl crate; do
  git checkout --quiet --force "$commit"
  git clean --quiet -fd contracts/pool packages
  git apply "$here/attack-tests.patch"
  if [ "$copy" = pawl ]; then git apply "$here/pawl-guard.patch"; fi
  if [ "$copy" = crate ]; then
    git apply "$here/pawl-guard-crate.patch"
    # The guard in the patch is this repo's crate, byte for byte.
    cmp "$here/../../crates/pawl_guard/src/lib.rs" packages/pawl_guard/src/lib.rs
  fi
  echo "== $copy: Phoenix $(git rev-parse HEAD), $(cd contracts/pool && rustc --version)"
  # The pool's tests import the token, stake and pool WASM.
  (cd contracts/pool && make --quiet build >/dev/null)
  mkdir -p "$here/.work/wasm/$copy"
  cp target/wasm32-unknown-unknown/release/{phoenix_pool,phoenix_stake,soroban_token_contract}.wasm "$here/.work/wasm/$copy/"
  (cd contracts/pool && PAWL_EXPECT=$copy cargo test 2>&1) | tee "$here/.work/test-output-$copy.txt" | grep -E "^test result|FAILED|panicked" || true
  (cd contracts/pool && PAWL_EXPECT=$copy cargo test pawl -- --nocapture --test-threads 1 2>&1) \
    | grep -oE "(upstream|pawl|crate)(:| attack ).*" | tee "$here/.work/pawl-lines-$copy.txt"
  grep -q "^test result: ok" "$here/.work/test-output-$copy.txt"
  if grep -q "FAILED" "$here/.work/test-output-$copy.txt"; then exit 1; fi
done
git checkout --quiet --force "$commit"
git clean --quiet -fd contracts/pool packages
