# Artillery Simulator

Catapult to ICBM: eight eras of artillery against a procedurally built,
fully destructible city. Built for YouTube Playables constraints
(no external requests, SDK saves, small bundle), playable anywhere.

Every 3D model — 8 weapons, 13 architecture pieces and 22 vehicles /
buildings / props (sedan, pickup, bus, cottage, house+garage, shop, church,
warehouse, trees, streetlights, fuel barrels/tank, gas canopy, lighthouse,
windmill + blades, bridge span/pillar, port crane, container, traffic
cone) — was generated declaratively with
[sculta](https://github.com/wrong-nebula/sculta) (Sculta-Pipe scripts in
`models-src/`, render-checked). The demo build embeds the raw GLBs
(`scripts/embed-models.mjs`) and runs pure-JS cannon-es physics: zero
WebAssembly, zero runtime downloads, one script.

## Run

```bash
npm install
npm run dev        # local dev server
npm run build      # production build into dist/
npm run audit      # Playables bundle-budget audit
npm run playtest   # Playwright playtest: screenshots + video + assertions
```

## How to play

- Pick a weapon (buttons or keys `1`–`8`) and aim in three axes:
  **Direction** (traverse ±35° left/right across the city's width —
  slider, horizontal drag, `A`/`D` or `←`/`→`), **Angle** (elevation —
  slider, vertical drag, `↑`/`↓`) and **Power** (slider or `W`/`S`).
  The weapon model traverses to face the aim direction; the dotted arc
  is the predicted 3D trajectory including wind and the ring marks the
  landing point. Aim is remembered per weapon.
- `Space` or the FIRE button shoots. Right-drag orbits, wheel zooms,
  Follow tracks the projectile, FX toggles bloom/post-processing.
- Reach the level's destruction target before shots run out for 1–3 stars.
  Completing a level unlocks the next level and new weapons.
  Landmarks (water tower, clock tower, great dome) pay bonus score.
- Wind pushes ballistic shots; watch the indicator top-right.
  The cruise missile steers itself to your aim marker.

## Weapons

| # | Weapon | Era | Behaviour |
|---|--------|-----|-----------|
| 1 | Catapult | c. 1200 | Lobbed boulder, small blast |
| 2 | Trebuchet | c. 1300 | Heavy fire-pot, fire + bigger blast |
| 3 | Cannon | c. 1600 | Fast iron ball, pierces 2 walls |
| 4 | Mortar | 1915 | High arc, drops on rooftops |
| 5 | Howitzer | 1944 | Fast HE shell, large blast |
| 6 | MLRS | 1963 | 8-rocket salvo with spread |
| 7 | Cruise Missile | 1983 | Guided to the aim marker |
| 8 | ICBM | 2024 | Near-vertical launch, mushroom cloud, shockwave |

## Levels

| Level | Biome | City distance | Shots | Target | Highlights |
|-------|-------|--------------|-------|--------|------------|
| 1 Village | Dawn hills | 55 m | 13 | 48% | Cottages, church, windmill, river + 2 bridges, fields, pollen |
| 2 Town | Noon plains | 70 m | 13 | 54% | Suburbs, shops, gas station, lake, water tower, driving cars |
| 3 City | Rainy river city | 85 m | 15 | 60% | River through the city, bridges, parks, offices, clock tower, rain |
| 4 Metropolis | Golden-hour coast | 105 m | 15 | 64% | Sea + beach, port cranes/containers, lighthouse, dome, sea spray |
| 5 Capital | Dusk snow | 125 m | 17 | 68% | Snow mountains, pines, church + dome + clock, snowfall |

Streets carry parked sedans/pickups/buses (colour-varied) and, from Town
up, two cars that actually drive the avenues (over the bridges) until a
blast turns them into physics bodies. Trees and streetlights line the
roads; suburbs flank the towers.

Cities are assembled piece by piece (wall panels, slabs, columns, roofs,
beams, chimneys, whole cottages/shops/churches, vehicles, trees, bridge
spans) — every piece is a rigid body with material health (wood 30, brick
62, concrete 112, glass 16, steel beam 185, sedan 48, bus 118). Pieces
start as fixed bodies and convert to dynamic when disturbed by blasts,
impacts (contact-force events) or losing support, so towers topple
physically. Body counts run ~104 (Village) to ~436 (Capital), 0 awake
before the first shot.

**Complexity systems:** fuel barrels, the gas-station tank and vehicle
fuel chain-explode with delays (damaged fuel burns, then cooks off);
fires spread through burn zones to flammable neighbours; destroying 10+
pieces inside a rolling window pays a combo bonus; wind gusts re-roll
between shots from City up.

## Tech

- **three.js 0.182** rendering, **cannon-es** physics behind a
  Rapier-shaped shim (`src/physics.js`) — pure JS, because the demo
  Space's private rendering refuses WebAssembly.
- **three.quarks 0.18** for all particles: explosion fireball/sparks/
  smoke/dirt fountain/embers, muzzle smoke/flash, projectile trails,
  collapse dust, spark showers, lingering fires with ember columns,
  water splash columns, shockwave rings (howitzer up), ICBM mushroom
  cloud, and per-biome ambient (pollen / dust / rain / sea spray / snow).
  Systems are pooled; FX toggle + mobile-lean defaults preserved.
- **postprocessing 6.39**: Bloom + Vignette + chromatic pulse on big
  blasts, with FX toggle and auto-disable on sustained low FPS.
- **Models**: 43 sculta GLBs embedded as base64 in the single bundle
  (no MeshoptDecoder/WASM, no runtime fetches). Bundle ≈ 2.49 MB
  (≈ 660 KB gzip), zero `WebAssembly` references.
- WebAudio-synthesized sound only (no audio files). Saves via the
  Playables SDK shim (`src/ytgame.js`, in-memory fallback outside
  Playables; no localStorage).

## Model pipeline

```bash
scripts/build-models.sh   # regenerates all GLBs from models-src/*.sculta
```

Runs the sculta eval/render CLI per script (`--scene`, named parts with
PBR materials; moving parts — arm, barrel, pod, missile — are separate
nodes built around their pivots), renders a PNG per model into
`models-src/renders/` for visual inspection, then gltfpack-compresses
into `public/models/`. Raw GLBs land in `models-src/glb-raw/` (not shipped).

Shipped model sizes (bytes): beam 2284, cannon 31672, catapult 11724,
chimney 2344, clock_tower 10496, column 2316, cruise 11880, dome 12060,
door_panel 5376, howitzer 12716, icbm 16660, mlrs 10516, mortar 13596,
roof 2156, slab 2180, trebuchet 13464, wall_glass 3732, wall_plain 2540,
wall_window 3808, wall_wood 3444, water_tower 13892.

## Verification

- `npm run build` succeeds; **bundle audit PASS**: 23 files, total
  5.17 MiB (limit 250), initial gzip 1.89 MiB (limit 30, under the
  15 MiB SHOULD target).
- `npm run playtest` drives the built game in headless Chromium
  (SwiftShader), records video, screenshots menu/aim/flight/impact for
  catapult, cannon, MLRS, cruise and ICBM plus portrait layout, and
  asserts: city built, no spawn collapse (0 awake bodies before first
  shot), destruction rises after catapult/cannon/MLRS/ICBM shots,
  no console errors (Playables SDK load excluded — it cannot resolve
  outside YouTube), no external requests besides the SDK script.
  Screenshots and video land in `playtest/`.
- Headless SwiftShader FPS is 1–25 depending on scene load (software
  rendering, ~500 physics bodies, bloom on); the game auto-disables FX
  on sustained low FPS and is designed for a real GPU.
