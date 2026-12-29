#!/bin/sh
# Rebuilds the two WebAssembly modules. The results are committed, so that running the server and
# putting it on Cloudflare work without this step.
set -eu
cd "$(dirname "$0")/.."

# Panic messages name source files. Without this, they would show where cargo lives on the computer
# that built them.
paths="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo"

build() { # crate, target file, extra compiler flags
    RUSTFLAGS="$paths $3" cargo build --quiet --package "$1" --target wasm32-unknown-unknown --profile wasm
    cp "target/wasm32-unknown-unknown/wasm/$(echo "$1" | tr - _).wasm" "$2"
    wc -c "$2"
}

build onebigscreen-wasm web/vision.wasm "-C target-feature=+simd128"
build onebigscreen-room-wasm worker/room.wasm ""
