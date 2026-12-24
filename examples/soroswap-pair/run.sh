#!/usr/bin/env bash
# Builds Soroswap core's pair contract at a pinned commit with the pawl_guard
# crate patched in, and runs the pair's whole test suite: Soroswap's own
# tests plus the Pawl tests the patch adds (src/test/pawl.rs).
#
# Uses Rust 1.76.0 from rust-toolchain.toml in this folder (rustup installs it
# on first use). Works in examples/soroswap-pair/.work (gitignored).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
commit=2adfed2e30cdc37a9d783509be3f89c84b7a1186
work="$here/.work/soroswap-core"

if [ ! -d "$work/.git" ]; then
  mkdir -p "$here/.work"
  git clone --quiet https://github.com/soroswap/core "$work"
fi
cd "$work"
git fetch --quiet origin "$commit" 2>/dev/null || true
git checkout --quiet --force "$commit"
git clean --quiet -fd contracts/pair contracts/pawl_guard
git apply "$here/pawl-guard-crate.patch"
# The guard in the patch is this repo's crate, byte for byte.
cmp "$here/../../crates/pawl_guard/src/lib.rs" contracts/pawl_guard/src/lib.rs
echo "Soroswap core $(git rev-parse HEAD), Pawl patch applied. Rust: $(cd contracts/pair && rustc --version)"

build() { (cd "contracts/$1" && cargo build --quiet --target wasm32-unknown-unknown --release); }
# The pair's tests import these WASM files: the token, the pair itself, and
# the factory (which embeds the pair).
build token
build pair
build factory
cd contracts/pair
cargo test 2>&1 | tee "$here/.work/test-output.txt"
