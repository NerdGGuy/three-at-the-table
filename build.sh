#!/bin/sh
# Compile the rules to wasm, test them, and assemble the page.
# Needs: clang with the wasm32 target and wasm-ld (the lld package), node 18+, python3.
set -e
cd "$(dirname "$0")"
mkdir -p build
"${CC:-clang}" --target=wasm32 -O2 -nostdlib -ffreestanding -fno-builtin -Wall -Wextra \
  -Wl,--no-entry -Wl,--export-memory -Wl,--strip-all -o build/game.wasm src/game.c
node test/rules.mjs
python3 tools/embed.py
