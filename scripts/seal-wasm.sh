#!/usr/bin/env bash
# Rebuild packages/seal/wasm from crates/ls-seal-wasm (t7 design decision 4). The output is committed, so the web
# build needs no Rust toolchain; `packages/seal` checks the committed glue against this crate's exports.
# Needs: rustup target wasm32-unknown-unknown, and wasm-bindgen-cli at the crate's pinned wasm-bindgen version.
set -euo pipefail
cd "$(dirname "$0")/.."
want=$(sed -n 's/^wasm-bindgen = "=\(.*\)"$/\1/p' crates/ls-seal-wasm/Cargo.toml)
have=$(wasm-bindgen --version | awk '{print $2}')
if [ "$want" != "$have" ]; then
  echo "seal-wasm: wasm-bindgen-cli $have, crate pins $want (cargo install wasm-bindgen-cli --version $want --locked)" >&2
  exit 1
fi
cargo build --release --locked --target wasm32-unknown-unknown -p ls-seal-wasm
rm -rf packages/seal/wasm
wasm-bindgen --target web --out-dir packages/seal/wasm \
  target/wasm32-unknown-unknown/release/ls_seal_wasm.wasm
if command -v wasm-opt >/dev/null; then
  wasm-opt -Oz -o packages/seal/wasm/ls_seal_wasm_bg.wasm packages/seal/wasm/ls_seal_wasm_bg.wasm
fi
ls -l packages/seal/wasm
