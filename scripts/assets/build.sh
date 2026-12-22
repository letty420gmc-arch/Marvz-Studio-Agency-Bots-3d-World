#!/usr/bin/env bash
# Rebuilds public/world from the original models and textures (downloads about 30 MB).
# Needs: node, python3, and Playwright's Chromium (npx playwright install chromium).
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); OUT="$HERE/../../public/world"; WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cp "$HERE"/*.{py,mjs,cjs,js} "$WORK"; cd "$WORK"; mkdir -p raw out tools
(cd tools && npm init -y >/dev/null && npm i --silent @gltf-transform/cli@4.5.1 @gltf-transform/core@4.5.1 @gltf-transform/extensions@4.5.1 @dgreenheck/ez-tree@1.1.0 esbuild@0.28.2 sharp@0.35.6 three@0.187.0)
export PATH="$WORK/tools/node_modules/.bin:$PATH" NODE_PATH="$WORK/tools/node_modules:$HERE/../../node_modules${NODE_PATH:+:$NODE_PATH}"
python3 fetch.py
node textures.mjs
esbuild tree-entry.js --bundle --format=esm --outfile=tree.js --log-level=error && node trees.cjs
node trim-cart.mjs

shrink() { # <source> <name> [share of triangles to keep] [allowed error]
  gltf-transform optimize "$1" "out/$2.glb" --texture-compress webp --texture-size 512 --compress meshopt --instance false --palette false \
    --simplify "$([ -n "${3:-}" ] && echo true || echo false)" --simplify-ratio "${3:-0}" --simplify-error "${4:-0.001}" >/dev/null
}
poly() { shrink "raw/$1/$1.gltf" "$2" "$3" "$4"; }
shrink raw/oak.glb tree1; shrink raw/ash.glb tree2; shrink raw/aspen.glb tree3; shrink raw/bush.glb bush
shrink raw/cart.glb cart 0.3 0.003
poly metal_office_desk desk 0.4 0.003
poly classic_laptop laptop 0.4 0.003
poly modern_arm_chair_01 armchair 0.4 0.004
poly potted_plant_04 plant 0.35 0.01
poly painted_wooden_bench bench 0.5 0.003
poly outdoor_table_chair_set_01 table 0.4 0.003
poly street_lamp_02 lamp 0.12 0.01
poly namaqualand_boulder_02 boulder 0.02 0.01
mkdir -p "$OUT/tex"; cp out/*.glb "$OUT/"; cp out/tex/*.webp "$OUT/tex/"
du -sh "$OUT"
