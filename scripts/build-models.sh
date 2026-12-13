#!/bin/bash
# Regenerate model GLBs from models-src/*.sculta via sculta CLI, then
# meshopt-compress with gltfpack into public/models/ (raw GLBs stay in
# models-src/glb-raw/, never shipped). Prints before/after sizes.
set -u
ROOT=$HOME/workspace/games/artillery-sim
SRC=$ROOT/models-src
RAW=$SRC/glb-raw
OUT=$ROOT/public/models
mkdir -p "$OUT" "$SRC/renders" "$RAW"
cd ~/workspace/tools/sculta
fail=0
printf "%-14s %10s %10s\n" model raw meshopt
for f in "$SRC"/*.sculta; do
  name=$(basename "$f" .sculta)
  if node bin/sculta.mjs eval --scene --out "$RAW/$name.glb" --render "$SRC/renders/$name.png" --size 640 "$f" > /tmp/sculta-$name.log 2>&1 \
     && "$ROOT/node_modules/.bin/gltfpack" -i "$RAW/$name.glb" -o "$OUT/$name.glb" -cc > /tmp/gltfpack-$name.log 2>&1; then
    printf "%-14s %10d %10d\n" "$name" "$(stat -c%s "$RAW/$name.glb")" "$(stat -c%s "$OUT/$name.glb")"
  else
    echo "FAIL $name"; tail -5 /tmp/sculta-$name.log /tmp/gltfpack-$name.log; fail=1
  fi
done
exit $fail
