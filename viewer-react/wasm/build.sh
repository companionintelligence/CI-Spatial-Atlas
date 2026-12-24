#!/usr/bin/env sh
# Rebuild the committed sky kernel. Needs only rustup:
#   rustup target add wasm32-unknown-unknown
# The app and CI use the committed binary, so neither needs a Rust toolchain.
# test/sky-kernel.test.ts fails when lib.rs changed and this was not run.
set -eu
cd "$(dirname "$0")"
cargo build --release
out=../src/renderers/sky
cp target/wasm32-unknown-unknown/release/atlas_sky_kernel.wasm "$out/sky_kernel.wasm"
printf "export const KERNEL_SOURCE_SHA256 = '%s';\n" "$(tr -d '\r' < src/lib.rs | sha256sum | cut -d' ' -f1)" > "$out/kernelSource.ts"
ls -l "$out/sky_kernel.wasm"
