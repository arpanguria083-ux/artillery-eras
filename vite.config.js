import { defineConfig } from 'vite';

// No WASM anywhere in the bundle: physics is cannon-es (src/physics.js) and
// models are embedded raw GLBs (src/models-data.js), because the demo
// Space's private rendering refuses WebAssembly compilation. The game makes
// zero runtime downloads, so it starts even where asset fetches would fail.
//
// Playables rules baked into the build:
// - relative paths only (base './')
// - everything bundled, no external requests at runtime
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    assetsInlineLimit: 4096,
  },
});
