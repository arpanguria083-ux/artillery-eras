// Artillery Eras — catapult to ICBM vs a destructible city.
// Models: sculta-generated GLBs embedded as base64 (models-data.js),
// physics: cannon-es via the Rapier-shaped shim in physics.js (pure JS —
// the demo Space's private rendering refuses WebAssembly, so Rapier and
// MeshoptDecoder could not start there), particles: three.quarks,
// post: postprocessing (bloom/vignette/chromatic).
import * as THREE from 'three';
import RAPIER from './physics.js';
import { MODEL_DATA } from './models-data.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, VignetteEffect,
  ChromaticAberrationEffect,
} from 'postprocessing';
import { VFX } from './vfx.js';
import { firstFrameReady, loadSave, save, gameReady, onPauseResume, onAudioEnabledChange } from './ytgame.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const DEG = Math.PI / 180;
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- weapons
// blastR/blastDmg in metres/HP; speed = muzzle velocity range by power %.
const WEAPONS = [
  { id: 'catapult', name: 'Catapult', era: 'c. 1200 · Stone Age siege', desc: 'Lobbed boulder. Honest work.',
    angle: [15, 75], defAngle: 48, defPower: 49, speed: [16, 40], blastR: 9.5, blastDmg: 145,
    impulse: 9.5, windF: 0.55, scale: 1.7, muzzleH: 3.4, proj: 'stone', trail: null, shake: 0.25 },
  { id: 'trebuchet', name: 'Trebuchet', era: 'c. 1300 · Counterweight', desc: 'Fire pot. Bigger boom, burning roofs.',
    angle: [20, 70], defAngle: 46, defPower: 42, speed: [19, 46], blastR: 10, blastDmg: 150,
    impulse: 9, windF: 0.5, scale: 1.45, muzzleH: 6.4, proj: 'firepot', trail: 'flame', fire: true, shake: 0.4 },
  { id: 'cannon', name: 'Cannon', era: 'c. 1600 · Gunpowder', desc: 'Iron ball punches through walls.',
    angle: [3, 60], defAngle: 16, defPower: 48, speed: [34, 78], blastR: 7, blastDmg: 118,
    impulse: 10, windF: 0.12, scale: 1.5, muzzleH: 1.7, proj: 'ball', trail: 'smoke-light', pierce: 2, shake: 0.55 },
  { id: 'mortar', name: 'Mortar', era: '1915 · Trench warfare', desc: 'High arc, drops on rooftops.',
    angle: [35, 85], defAngle: 60, defPower: 42, speed: [22, 52], blastR: 10.5, blastDmg: 165,
    impulse: 12, windF: 0.35, scale: 1.85, muzzleH: 2.6, proj: 'shell', trail: 'smoke-light', shake: 0.6 },
  { id: 'howitzer', name: 'Howitzer', era: '1944 · Heavy artillery', desc: 'Fast HE shell, serious crater.',
    angle: [5, 70], defAngle: 24, defPower: 44, speed: [30, 66], blastR: 13, blastDmg: 200,
    impulse: 15, windF: 0.15, scale: 1.45, muzzleH: 2.2, proj: 'shell', trail: 'smoke-light', shake: 0.85 },
  { id: 'mlrs', name: 'MLRS', era: '1963 · Rocket salvo', desc: '8 rockets, one button. Area denial.',
    angle: [15, 65], defAngle: 44, defPower: 54, speed: [12, 20], blastR: 8, blastDmg: 105,
    impulse: 11, windF: 0.2, scale: 1.3, muzzleH: 4.4, proj: 'rocket', trail: 'rocket', salvo: 8, shake: 0.7 },
  { id: 'cruise', name: 'Cruise Missile', era: '1983 · Guided strike', desc: 'Flies itself to your aim marker.',
    angle: [10, 60], defAngle: 36, defPower: 55, speed: [20, 44], blastR: 15, blastDmg: 275,
    impulse: 17, windF: 0, scale: 1.3, muzzleH: 4.6, proj: 'cruise', trail: 'rocket', guided: true, shake: 1.1 },
  { id: 'icbm', name: 'ICBM', era: '2024 · Strategic', desc: 'One city block, gone. Mushroom included.',
    angle: [52, 88], defAngle: 72, defPower: 48, speed: [32, 68], blastR: 31, blastDmg: 640,
    impulse: 26, windF: 0.04, scale: 1.25, muzzleH: 5.2, proj: 'icbm', trail: 'icbm', mushroom: true, shake: 2.6 },
];
const UNLOCK_AFTER_LEVEL = [3, 5, 7, 8, 8]; // weapons unlocked count after completing level i
// Directional aiming: azimuth (traverse) in degrees from straight at the
// city. Positive = gunner's right = +Z (the foreground row of buildings),
// negative = left = -Z (background row). ±35° covers the city's full width
// even at the closest level (55 m, rows at z = ±17).
const AZIMUTH_MAX = 35;

const LEVELS = [
  { name: 'Village', dist: 55, wind: 3, shots: 13, target: 48, seed: 1101, biome: 'village',
    desc: 'Dawn over green hills — cottages, a windmill, river bridge and the church.',
    mix: { house: 3, cottage: 4, house_garage: 1, shop: 1, church: 1, warehouse: 0, apartment: 0, office: 0, water: 0, clock: 0, dome: 0 } },
  { name: 'Town', dist: 70, wind: 4, shots: 13, target: 54, seed: 2202, biome: 'plains',
    desc: 'Noon on the plains — suburbs, shops, a gas station and the water tower.',
    mix: { house: 2, cottage: 3, house_garage: 3, shop: 2, church: 0, warehouse: 1, apartment: 3, office: 0, water: 1, clock: 0, dome: 0 } },
  { name: 'City', dist: 85, wind: 5, shots: 15, target: 60, seed: 3303, biome: 'city',
    desc: 'Rainy river city — bridges, parks, glass offices and a clock tower.',
    mix: { house: 0, cottage: 2, house_garage: 2, shop: 3, church: 0, warehouse: 1, apartment: 5, office: 2, water: 0, clock: 1, dome: 0 } },
  { name: 'Metropolis', dist: 105, wind: 6, shots: 15, target: 64, seed: 4404, biome: 'coast',
    desc: 'Golden hour on the coast — port cranes, containers, lighthouse, towers.',
    mix: { house: 0, cottage: 0, house_garage: 1, shop: 2, church: 0, warehouse: 1, apartment: 4, office: 4, water: 1, clock: 1, dome: 1 } },
  { name: 'Capital', dist: 125, wind: 7, shots: 17, target: 68, seed: 5505, biome: 'capital',
    desc: 'Dusk snow under the mountains — the full skyline. Everything must go.',
    mix: { house: 0, cottage: 1, house_garage: 1, shop: 2, church: 1, warehouse: 1, apartment: 4, office: 4, water: 1, clock: 1, dome: 1 } },
];

// One biome per level: sky/fog/light/time-of-day, ground palette, ambient
// particles. Physics ground stays flat everywhere; terrain is visual.
const BIOMES = {
  village: { sky: 0xf2c99a, fog: 0xeed3ac, fogNear: 200, fogFar: 560,
    hemiSky: 0xffe3c0, hemiGround: 0x7a7a52, hemiI: 0.95,
    sun: 0xffd9a3, sunI: 2.5, sunPos: [-60, 62, 95], cloud: 0xffe8d2,
    ground: '#7fa653', speckle: ['#6d9448', '#93b95e', '#a8c46a', '#5f8540'],
    hill: 0x6f9a5e, hillFar: 0x87a878, water: 0x3f8fb8, ambient: 'pollen' },
  plains: { sky: 0x9fc7e8, fog: 0xa8cbe8, fogNear: 210, fogFar: 580,
    hemiSky: 0xcfe5ff, hemiGround: 0x9a8a5e, hemiI: 1.0,
    sun: 0xfff1d6, sunI: 2.7, sunPos: [40, 125, 65], cloud: 0xffffff,
    ground: '#a8a05e', speckle: ['#98904e', '#bab06a', '#8a9a52', '#c4b878'],
    hill: 0x8a9a62, hillFar: 0xa3ad7d, water: 0x3a86b4, ambient: 'dust' },
  city: { sky: 0x8fa5b5, fog: 0x9db2c0, fogNear: 150, fogFar: 460,
    hemiSky: 0xbcccd8, hemiGround: 0x5e6258, hemiI: 0.92,
    sun: 0xdfe8ee, sunI: 1.9, sunPos: [30, 110, 40], cloud: 0xb9c6cf,
    ground: '#6e7a62', speckle: ['#5f6d55', '#7d8a6e', '#67755c', '#87957a'],
    hill: 0x5f7263, hillFar: 0x7d8f83, water: 0x356b8a, ambient: 'rain' },
  coast: { sky: 0xf7b46a, fog: 0xf2c184, fogNear: 200, fogFar: 600,
    hemiSky: 0xffd9ae, hemiGround: 0x8a7452, hemiI: 0.95,
    sun: 0xffbe78, sunI: 2.6, sunPos: [-85, 48, 80], cloud: 0xffdcc0,
    ground: '#8a9a5e', speckle: ['#7a8a52', '#9aa86a', '#b3a06a', '#6d7f4a'],
    hill: 0x71855e, hillFar: 0x93a37c, water: 0x2e7fa8, ambient: 'spray' },
  capital: { sky: 0x7d84b8, fog: 0x9aa0c4, fogNear: 170, fogFar: 540,
    hemiSky: 0xb8bde0, hemiGround: 0x8a8fa8, hemiI: 0.9,
    sun: 0xffc4a3, sunI: 2.1, sunPos: [-70, 55, -60], cloud: 0xc9cbe0,
    ground: '#c9cfd8', speckle: ['#b8c0cc', '#dde2ea', '#aeb8c6', '#e8ecf2'],
    hill: 0x8d99b4, hillFar: 0xaab4ca, water: 0x4a7ea6, ambient: 'snow' },
};

// Architecture piece physics/material table. half = collider half extents (m).
const PIECES = {
  wall_wood:   { half: [1.95, 1.5, 0.11], health: 30, value: 40, density: 0.32, color: 0x8c6640 },
  wall_window: { half: [1.95, 1.5, 0.14], health: 62, value: 70, density: 0.55, color: 0x9e4f38 },
  door_panel:  { half: [1.95, 1.5, 0.14], health: 62, value: 75, density: 0.55, color: 0x9e4f38 },
  wall_plain:  { half: [1.95, 1.5, 0.14], health: 112, value: 90, density: 0.8, color: 0xb5b3ab },
  wall_glass:  { half: [1.95, 1.5, 0.09], health: 16, value: 62, density: 0.3, color: 0x6ba8d1 },
  slab:        { half: [1.85, 0.15, 1.85], health: 105, value: 85, density: 0.85, color: 0xc2c0b8 },
  column:      { half: [0.24, 1.5, 0.24], health: 130, value: 70, density: 0.9, color: 0xb3b1a8 },
  roof:        { half: [1.95, 0.9, 2.2], health: 42, value: 62, density: 0.35, color: 0xa35736 },
  beam:        { half: [1.95, 0.27, 0.27], health: 185, value: 110, density: 1.1, color: 0x6b788c },
  chimney:     { half: [0.42, 0.9, 0.42], health: 55, value: 55, density: 0.55, color: 0x8c4733 },
  car_sedan:   { half: [2.2, 0.78, 0.95], health: 48, value: 110, density: 0.5, color: 0xb8302a },
  car_truck:   { half: [2.65, 0.98, 1.0], health: 72, value: 140, density: 0.55, color: 0x2a62a0 },
  bus:         { half: [4.4, 1.55, 1.3], health: 118, value: 240, density: 0.5, color: 0xe89e1e },
  tree:        { half: [1.45, 2.9, 1.45], health: 38, value: 25, density: 0.32, color: 0x4a7a3a },
  tree_pine:   { half: [1.25, 3.6, 1.25], health: 42, value: 28, density: 0.34, color: 0x2a5c42 },
  streetlight: { half: [0.55, 2.7, 0.4], health: 42, value: 30, density: 0.5, color: 0x4d545c },
  fuel_barrel: { half: [0.44, 0.59, 0.44], health: 16, value: 60, density: 0.6, color: 0xb82e1e },
  container:   { half: [3.05, 1.3, 1.3], health: 155, value: 150, density: 0.62, color: 0x33739e },
  traffic_cone:{ half: [0.36, 0.48, 0.36], health: 8, value: 10, density: 0.3, color: 0xe66b1a },
};
const MODEL_NAMES = [
  ...WEAPONS.map((w) => w.id),
  'wall_wood', 'wall_window', 'door_panel', 'wall_plain', 'wall_glass',
  'slab', 'column', 'roof', 'beam', 'chimney', 'water_tower', 'clock_tower', 'dome',
  'car_sedan', 'car_truck', 'bus', 'cottage', 'house_garage', 'shop', 'church',
  'warehouse', 'tree', 'tree_pine', 'streetlight', 'fuel_barrel', 'fuel_tank',
  'gas_canopy', 'lighthouse', 'windmill', 'windmill_blades', 'bridge_span',
  'bridge_pillar', 'crane', 'container', 'traffic_cone',
];

// ---------------------------------------------------------------- state
const G = {
  scene: null, camera: null, renderer: null, composer: null, vfx: null,
  world: null, eventQueue: null,
  models: {}, weaponRigs: [], pieces: [], projectiles: [], debris: [], scorches: [],
  levelIdx: 0, weaponIdx: 0, angle: WEAPONS[0].defAngle, power: WEAPONS[0].defPower, azimuth: 0, wind: 0,
  shotsLeft: 0, score: 0, totalValue: 1, destroyedValue: 0,
  unlockedWeapons: 1, unlockedLevel: 0, stars: {}, best: {},
  playing: false, levelOver: false, fireLockUntil: 0, pendingLaunches: [],
  followCam: false, quality: 'auto', fxOn: true, muted: false, mobileLike: false,
  camTarget: new THREE.Vector3(40, 9, 0), camYaw: 0.16, camPitch: 0.32, camDist: 110,
  shake: 0, chromaPulse: 0, fpsEma: 60, lowFpsTime: 0, time: 0,
  aimByWeapon: WEAPONS.map((w) => ({ angle: w.defAngle, power: w.defPower, azimuth: 0 })),
  aimCamZ: 0, // camera target z eased toward the aim point's flank
  rumbleAt: 0, contactGraceUntil: 0, ready: false,
  drivers: [], spinners: [], pendingBooms: [], burnZones: [], waterZones: [],
  combo: { count: 0, value: 0, until: 0 }, windTarget: 0, gustAt: 0, burnTickAt: 0,
  landscape: null, waterMats: [], riverX: null,
};
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const destructionPct = () => (100 * G.destroyedValue) / Math.max(1, G.totalValue);

// Boot progress on the splash, so a slow load never looks frozen.
// window.__bootStage lets the page's watchdog name where it is stuck.
function splashStatus(text, stage) {
  if (stage) window.__bootStage = stage;
  const el = document.querySelector('#splash .sub');
  if (el) el.textContent = text;
  const menu = document.getElementById('menu-loading');
  if (menu && !G.ready) menu.textContent = text;
}

// ---------------------------------------------------------------- audio
class Sfx {
  constructor() { this.ctx = null; this.master = null; }
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = G.muted ? 0 : 0.55;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch { /* no audio */ }
  }
  setMuted(m) { if (this.master) this.master.gain.value = m ? 0 : 0.55; }
  noise(dur, filterType, f0, f1, gain, when = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const flt = this.ctx.createBiquadFilter(); flt.type = filterType;
    flt.frequency.setValueAtTime(f0, t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(flt).connect(g).connect(this.master);
    src.start(t); src.stop(t + dur + 0.05);
  }
  tone(dur, f0, f1, gain, type = 'sine', when = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }
  launch(kind) {
    this.ensure();
    if (kind === 'stone' || kind === 'firepot') { this.noise(0.35, 'bandpass', 500, 1400, 0.25); this.tone(0.25, 140, 60, 0.3); }
    else if (kind === 'rocket' || kind === 'cruise' || kind === 'icbm') {
      this.noise(1.4, 'bandpass', 400, 2600, 0.4); this.tone(0.9, 70, 38, 0.45);
    } else { this.noise(0.4, 'lowpass', 2400, 300, 0.65); this.tone(0.4, 110, 42, 0.6); }
  }
  boom(size) { // size ~ blast radius
    this.ensure();
    const k = clamp(size / 13, 0.35, 2.4);
    this.noise(0.7 + k * 0.55, 'lowpass', 1100, 55, clamp(0.5 + k * 0.35, 0, 1));
    this.tone(0.8 + k * 0.5, 62, 27, clamp(0.45 + k * 0.3, 0, 0.95));
    if (size >= 20) this.noise(2.6, 'lowpass', 320, 40, 0.8, 0.15);
  }
  rumble() {
    const now = performance.now();
    if (now - G.rumbleAt < 200) return;
    G.rumbleAt = now;
    this.noise(0.55, 'lowpass', 210, 60, 0.32);
  }
  click() { this.ensure(); this.tone(0.07, 720, 520, 0.12, 'triangle'); }
  jingle(win) {
    this.ensure();
    const notes = win ? [523, 659, 784, 1047] : [392, 330, 262];
    notes.forEach((f, i) => this.tone(0.32, f, f, 0.22, 'triangle', i * 0.14));
  }
}
const sfx = new Sfx();

// ---------------------------------------------------------------- scene
function groundTexture(biome) {
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const g = c.getContext('2d');
  g.fillStyle = biome.ground; g.fillRect(0, 0, 1024, 1024);
  let seed = 99; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 5200; i++) {
    g.fillStyle = biome.speckle[Math.floor(rnd() * biome.speckle.length)];
    g.globalAlpha = 0.16 + rnd() * 0.3;
    g.fillRect(rnd() * 1024, rnd() * 1024, 3 + rnd() * 12, 3 + rnd() * 12);
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 2);
  return t;
}

function roadTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#4c4c50'; g.fillRect(0, 0, 256, 64);
  let seed = 31; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 700; i++) {
    g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.14)';
    g.fillRect(rnd() * 256, rnd() * 64, 2, 2);
  }
  g.fillStyle = '#e8e2cc';
  g.fillRect(0, 2, 256, 3); g.fillRect(0, 59, 256, 3);
  for (let x = 6; x < 256; x += 42) g.fillRect(x, 30, 24, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function waterTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  let seed = 17; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 130; i++) {
    g.strokeStyle = `rgba(190,225,245,${0.25 + rnd() * 0.4})`;
    g.lineWidth = 1.5 + rnd() * 2.5;
    const y = rnd() * 256, x = rnd() * 256, len = 18 + rnd() * 55;
    g.beginPath(); g.moveTo(x, y);
    g.quadraticCurveTo(x + len / 2, y + (rnd() - 0.5) * 7, x + len, y);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function buildEnvironment() {
  const scene = G.scene;
  scene.background = new THREE.Color(0x9fc7e8);
  scene.fog = new THREE.Fog(0xa8cbe8, 190, 520);
  const hemi = new THREE.HemisphereLight(0xcfe5ff, 0x8a7a5a, 0.95);
  G.hemi = hemi;
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
  sun.castShadow = true;
  const shadowSize = G.mobileLike ? 1024 : 1536;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.camera.left = -130; sun.shadow.camera.right = 130;
  sun.shadow.camera.top = 90; sun.shadow.camera.bottom = -90;
  sun.shadow.camera.near = 10; sun.shadow.camera.far = 420;
  sun.shadow.bias = -0.0006;
  G.sun = sun;
  scene.add(sun); scene.add(sun.target);

  G.groundMat = new THREE.MeshStandardMaterial({ map: groundTexture(BIOMES.village), roughness: 1 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(560, 340), G.groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(60, 0, 0);
  ground.receiveShadow = true;
  scene.add(ground);

  // clouds for depth (hills/terrain are per-biome, see buildLandscape)
  const rng = mulberry32(4242);
  const cloudTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    for (let i = 0; i < 26; i++) {
      const x = 24 + rng() * 80, y = 44 + rng() * 40, r = 12 + rng() * 22;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, 'rgba(255,255,255,0.55)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    return new THREE.CanvasTexture(c);
  })();
  G.clouds = [];
  for (let i = 0; i < 14; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: cloudTex, transparent: true, opacity: 0.75, depthWrite: false,
    }));
    sp.position.set(-90 + rng() * 360, 58 + rng() * 42, -150 + rng() * 210);
    const s = 42 + rng() * 55;
    sp.scale.set(s, s * 0.42, 1);
    scene.add(sp); G.clouds.push(sp);
  }

  // firing platform + props
  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(10.5, 11.5, 0.5, 28),
    new THREE.MeshStandardMaterial({ color: 0x9a968c, roughness: 0.95 }),
  );
  pad.position.set(0, 0.25, 0); pad.receiveShadow = true; pad.castShadow = true;
  scene.add(pad);
  const crateMat = new THREE.MeshStandardMaterial({ color: 0x7a5c36, roughness: 0.95 });
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x4d5c3a, roughness: 0.7, metalness: 0.3 });
  const sandMat = new THREE.MeshStandardMaterial({ color: 0xb8a06e, roughness: 1 });
  const prop = (geo, mat, x, y, z, ry = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.y = ry;
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m); return m;
  };
  prop(new THREE.BoxGeometry(1.6, 1.6, 1.6), crateMat, -6.5, 1.3, 5.5, 0.4);
  prop(new THREE.BoxGeometry(1.3, 1.3, 1.3), crateMat, -6.2, 2.75, 5.4, 0.9);
  prop(new THREE.BoxGeometry(1.6, 1.6, 1.6), crateMat, -7.8, 1.3, 3.6, 0.1);
  for (let i = 0; i < 3; i++) prop(new THREE.CylinderGeometry(0.55, 0.55, 1.5, 14), barrelMat, -6.8 + i * 1.25, 1.25, -5.8);
  for (let i = 0; i < 7; i++) {
    const a = -0.7 + i * 0.23;
    prop(new THREE.SphereGeometry(1.05, 10, 8), sandMat, Math.cos(a) * 8.6, 0.75, Math.sin(a) * 8.6)
      .scale.set(1.25, 0.62, 0.8);
  }
}

// ---------------------------------------------------------------- landscape
// Per-level biome scenery. Visual only (physics ground stays flat): sky/fog/
// light, hills or mountains, fields/parks/beach, river/lake/sea with splash
// zones, and the street grid the cars park and drive on.
function riverXFor(level) {
  if (level.biome === 'village') return level.dist - 20;
  if (level.biome === 'city') return level.dist + 20;
  return null;
}

function clearLandscape() {
  if (!G.landscape) return;
  G.landscape.traverse((o) => {
    if (o.isMesh) {
      o.geometry.dispose();
      if (o.material.map) o.material.map.dispose();
      o.material.dispose();
    }
  });
  G.scene.remove(G.landscape);
  G.landscape = null;
  G.waterMats = [];
  G.waterZones = [];
}

function buildLandscape(level) {
  clearLandscape();
  const biome = BIOMES[level.biome];
  const scene = G.scene;
  scene.background = new THREE.Color(biome.sky);
  scene.fog = new THREE.Fog(biome.fog, biome.fogNear, biome.fogFar);
  if (G.hemi) {
    G.hemi.color.set(biome.hemiSky);
    G.hemi.groundColor.set(biome.hemiGround);
    G.hemi.intensity = biome.hemiI;
  }
  if (G.sun) {
    G.sun.color.set(biome.sun);
    G.sun.intensity = biome.sunI;
  }
  if (G.groundMat) {
    const old = G.groundMat.map;
    G.groundMat.map = groundTexture(biome);
    G.groundMat.needsUpdate = true;
    if (old) old.dispose();
  }
  for (const c of G.clouds || []) c.material.color.set(biome.cloud);

  const grp = new THREE.Group();
  G.landscape = grp;
  scene.add(grp);
  const rng = mulberry32(level.seed * 3 + 77);
  const mat = (color, rough = 1) => new THREE.MeshStandardMaterial({ color, roughness: rough });
  const flat = (w, d, color, x, z, y = 0.03, rough = 1) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat(color, rough));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    grp.add(m);
    return m;
  };
  const box = (w, h, d, color, x, y, z, ry = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, 0.95));
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.castShadow = true; m.receiveShadow = true;
    grp.add(m);
    return m;
  };
  const water = (w, d, x, z, ellipse = false) => {
    const tex = waterTexture();
    tex.repeat.set(Math.max(1, w / 16), Math.max(1, d / 16));
    const m = new THREE.Mesh(
      ellipse ? new THREE.CircleGeometry(0.5, 36) : new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({
        color: biome.water, map: tex, transparent: true, opacity: 0.86,
        roughness: 0.14, metalness: 0.12,
      }),
    );
    if (ellipse) m.scale.set(w, d, 1);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.09, z);
    m.receiveShadow = true;
    grp.add(m);
    G.waterMats.push(tex);
    G.waterZones.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 });
    return m;
  };

  // hills / mountains backdrop (both flanks, denser behind the city)
  const hillMat = new THREE.MeshStandardMaterial({ color: biome.hill, roughness: 1, flatShading: true });
  const farMat = new THREE.MeshStandardMaterial({ color: biome.hillFar, roughness: 1, flatShading: true });
  const mountain = level.biome === 'capital';
  const snowMat = mat(0xf2f5fa, 0.9);
  const hillCount = mountain ? 22 : 16;
  for (let i = 0; i < hillCount; i++) {
    const back = i % 3 !== 2;
    const h = mountain ? 26 + rng() * 44 : 10 + rng() * 22;
    const r = (mountain ? 42 : 34) + rng() * 48;
    const hill = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), back ? farMat : hillMat);
    hill.position.set(
      -110 + rng() * 430, h / 2 - 2,
      back ? -(125 + rng() * 70) : (150 + rng() * 60),
    );
    if (level.biome === 'coast' && !back) hill.position.z = -(150 + rng() * 50); // sea side stays open
    grp.add(hill);
    if (mountain) {
      const capH = h * 0.34;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.34, capH, 7), snowMat);
      cap.position.set(hill.position.x, h - capH / 2 - 2, hill.position.z);
      grp.add(cap);
    }
  }

  // street grid: two avenues between the building rows + cross streets
  const roadTex = roadTexture();
  const road = (len, x, z, alongX = true) => {
    const tex = roadTex.clone();
    tex.needsUpdate = true;
    tex.repeat.set(len / 11, 1);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(len, 7),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.96 }),
    );
    m.rotation.x = -Math.PI / 2;
    if (!alongX) m.rotation.z = Math.PI / 2;
    m.position.set(x, 0.045, z);
    m.receiveShadow = true;
    grp.add(m);
  };
  const roadX0 = -16, roadX1 = level.dist + 60;
  road(roadX1 - roadX0, (roadX0 + roadX1) / 2, -8.5);
  road(roadX1 - roadX0, (roadX0 + roadX1) / 2, 8.5);
  road(62, level.dist + 4, 0, false);
  road(62, level.dist + 40, 0, false);
  // pavements / city apron under the blocks
  flat(66, 56, level.biome === 'capital' ? 0xb9c2cf : 0x9d9887, level.dist + 22, 0, 0.025);

  G.riverX = riverXFor(level);
  if (G.riverX !== null) {
    // river across the range + sandy banks; bridges are physics (buildCity)
    flat(16.5, 340, level.biome === 'village' ? 0xcbb98a : 0x8f8a76, G.riverX, 0, 0.035);
    water(13, 340, G.riverX, 0);
    for (const bz of [-8.5, 8.5]) {
      for (const side of [-1, 1]) {
        const ramp = box(7.5, 0.5, 6.4, 0x55555a, G.riverX + side * 14.2, 1.55, bz);
        ramp.rotation.z = -side * 0.42;
      }
    }
  }
  if (level.biome === 'village') {
    // patchwork fields + hedgerows on the approach
    const fieldColors = [0xd9b95e, 0x86b457, 0x9a7a4a, 0x74a84e, 0xc7a94f];
    for (let i = 0; i < 9; i++) {
      const fx = 2 + rng() * 30, fz = (i % 2 ? 1 : -1) * (26 + rng() * 38);
      flat(20 + rng() * 16, 15 + rng() * 12, fieldColors[i % fieldColors.length], fx, fz, 0.02 + i * 0.001);
    }
    for (let i = 0; i < 14; i++) {
      box(5 + rng() * 7, 0.65, 1.3, 0x4e7038, rng() * 44 - 4, 0.45, (i % 2 ? 1 : -1) * (19 + rng() * 30), rng() * 0.7);
    }
  } else if (level.biome === 'plains') {
    water(34, 21, level.dist + 16, 46, true); // lake
    flat(38, 25, 0xcbb98a, level.dist + 16, 46, 0.02);
    for (let i = 0; i < 7; i++) {
      flat(22 + rng() * 18, 14 + rng() * 10, [0xc2a95c, 0xa8a052, 0x8f9a4e][i % 3],
        rng() * 52 - 6, (i % 2 ? 1 : -1) * (34 + rng() * 36), 0.02 + i * 0.001);
    }
  } else if (level.biome === 'city') {
    // parks between blocks
    for (const [px, pz] of [[level.dist + 8, -27], [level.dist + 38, 27], [level.dist + 40, -27]]) {
      flat(17, 13, 0x5d8a48, px, pz, 0.04);
      flat(15, 1.6, 0xb5a888, px, pz, 0.05);
      flat(1.6, 11, 0xb5a888, px, pz, 0.051);
    }
  } else if (level.biome === 'coast') {
    flat(430, 15, 0xe3cd96, 95, 47, 0.04); // beach
    flat(430, 11, 0x8f8c84, 95, 34.5, 0.05); // port quay
    water(430, 120, 95, 112); // the sea (foreground)
    box(26, 1.1, 7, 0x7d7a72, level.dist + 34, 0.55, 58); // lighthouse pier
    for (let i = 0; i < 16; i++) { // breakwater rocks
      const rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.9 + rng() * 1.3),
        mat(0x77726a, 1),
      );
      rock.position.set(level.dist - 30 + i * 6.5 + rng() * 3, 0.4, 55 + rng() * 2.5);
      rock.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      rock.castShadow = true;
      grp.add(rock);
    }
  } else if (level.biome === 'capital') {
    for (let i = 0; i < 20; i++) { // rocky outcrops in the snow
      const rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(1 + rng() * 2.6),
        mat(0x8b94a6, 1),
      );
      rock.position.set(-14 + rng() * (level.dist + 70), 0.5, (i % 2 ? 1 : -1) * (30 + rng() * 46));
      rock.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      rock.castShadow = true;
      grp.add(rock);
    }
    water(30, 17, level.dist + 8, -44, true); // frozen lake (splashes still count)
  }
}

// ---------------------------------------------------------------- models
// Models are embedded base64 (models-data.js): parsing cannot 404, hang on a
// slow connection, or need a WASM decoder.
async function loadModels() {
  const loader = new GLTFLoader();
  let done = 0;
  splashStatus(`Loading models… 0/${MODEL_NAMES.length}`, 'models');
  const loadOne = async (name) => {
    const b64 = MODEL_DATA[name];
    if (!b64) throw new Error(`missing embedded model ${name}`);
    const bin = atob(b64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return loader.parseAsync(buf.buffer, '');
  };
  await Promise.all(MODEL_NAMES.map(async (name) => {
    const gltf = await loadOne(name);
    done += 1;
    splashStatus(`Loading models… ${done}/${MODEL_NAMES.length}`, 'models');
    gltf.scene.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true; o.receiveShadow = true;
        const m = o.material;
        if (m && m.transparent) { m.depthWrite = true; }
        if (m && m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.05) {
          m.emissiveIntensity = name === 'icbm' ? 2.6 : 1.9;
        }
      }
    });
    G.models[name] = gltf.scene;
  }));
}

function nodeByName(root, name) {
  let found = null;
  root.traverse((o) => { if (o.name === name) found = o; });
  return found;
}

// Weapon rigs: group at platform, moving-part pivots per model convention
// (sculta x fwd / z up -> three x fwd / y up, lateral mirrored).
const RIG_DEF = {
  catapult: { pivots: { arm: [0, 1.35, 0], stone: [0, 1.35, 0] } },
  trebuchet: { pivots: { arm: [0, 5.0, 0], counterweight: [0, 5.0, 0], stone: [0, 5.0, 0] } },
  cannon: { pivots: { barrel: [0.1, 1.05, 0] } },
  mortar: { pivots: { tube: [0, 0.6, 0] } },
  howitzer: { pivots: { barrel: [0.3, 1.2, 0] } },
  mlrs: { pivots: { pod: [-1.1, 2.05, 0] } },
  cruise: { pivots: { canisters: [-0.9, 2.1, 0] } },
  icbm: { pivots: {} },
};

function buildWeaponRigs() {
  WEAPONS.forEach((w, i) => {
    const group = new THREE.Group();
    const model = G.models[w.id].clone(true);
    group.add(model);
    group.scale.setScalar(w.scale);
    group.position.set(0, 0.5, 0);
    group.visible = false;
    const parts = {};
    for (const [partName, pos] of Object.entries(RIG_DEF[w.id].pivots)) {
      const node = nodeByName(model, partName);
      if (node) { node.position.set(...pos); parts[partName] = node; }
    }
    if (w.id === 'cruise') parts.missile = nodeByName(model, 'missile');
    if (w.id === 'icbm') { parts.missile = nodeByName(model, 'missile'); parts.engine = nodeByName(model, 'engine'); }
    G.scene.add(group);
    G.weaponRigs.push({ group, model, parts, anim: null, recoil: 0 });
  });
}

function setWeaponPose(idx) {
  const w = WEAPONS[idx];
  const rig = G.weaponRigs[idx];
  if (!rig) return; // rigs not built yet (menu-first boot)
  const ang = G.angle * DEG;
  // Traverse: yaw the whole rig so the model (and its moving part) faces
  // the aim direction. Rotating +X toward +Z is a negative Y rotation.
  rig.group.rotation.y = -G.azimuth * DEG;
  const p = rig.parts;
  if (w.id === 'catapult' && p.arm) {
    if (!rig.anim) { p.arm.rotation.z = -2.45; if (p.stone) { p.stone.rotation.z = -2.45; p.stone.visible = true; } }
  } else if (w.id === 'trebuchet' && p.arm) {
    if (!rig.anim) {
      p.arm.rotation.z = -0.52;
      if (p.counterweight) p.counterweight.rotation.z = 0.45;
      if (p.stone) { p.stone.rotation.z = -0.52; p.stone.visible = true; }
    }
  } else if (w.id === 'cannon' && p.barrel) {
    p.barrel.rotation.z = ang;
    p.barrel.position.set(0.1 - Math.cos(ang) * rig.recoil, 1.05 - Math.sin(ang) * rig.recoil, 0);
  } else if (w.id === 'mortar' && p.tube) {
    p.tube.rotation.z = ang;
    p.tube.position.set(-Math.cos(ang) * rig.recoil, 0.6 - Math.sin(ang) * rig.recoil, 0);
  } else if (w.id === 'howitzer' && p.barrel) {
    p.barrel.rotation.z = ang;
    p.barrel.position.set(0.3 - Math.cos(ang) * rig.recoil, 1.2 - Math.sin(ang) * rig.recoil, 0);
  } else if (w.id === 'mlrs' && p.pod) {
    p.pod.rotation.z = ang * 0.92 + rig.recoil * 0.05;
  } else if (w.id === 'cruise' && p.canisters) {
    p.canisters.rotation.z = 0.66;
    if (p.missile && !rig.anim) p.missile.visible = false;
  } else if (w.id === 'icbm' && p.missile) {
    if (!rig.anim) {
      p.missile.position.set(-0.7, 3.15, 0);
      p.missile.rotation.z = 0.16;
      p.missile.visible = true;
      if (p.engine) {
        p.engine.position.copy(p.missile.position);
        p.engine.rotation.z = 0.16;
        p.engine.visible = true;
      }
    }
  }
}

// ---------------------------------------------------------------- city
const GROUP_GROUND = 0x0001, GROUP_ARCH = 0x0002, GROUP_DEBRIS = 0x0004;
const groups = (membership, filter) => (membership << 16) | filter;

function clearCity() {
  for (const p of G.pieces) {
    if (!p.destroyed) { G.world.removeRigidBody(p.body); G.scene.remove(p.mesh); }
  }
  for (const d of G.debris) { G.world.removeRigidBody(d.body); G.scene.remove(d.mesh); }
  for (const s of G.scorches) G.scene.remove(s.mesh);
  for (const pr of G.projectiles) removeProjectile(pr, true);
  G.pieces = []; G.debris = []; G.scorches = []; G.projectiles = [];
  G.drivers = []; G.spinners = []; G.pendingBooms = []; G.burnZones = [];
  G.combo = { count: 0, value: 0, until: 0 };
  if (G.colliderMap) G.colliderMap.clear();
  G.pendingLaunches = [];
  G.vfx.clearAll();
  G.destroyedValue = 0; G.totalValue = 0;
}

let pieceSeq = 0;
function spawnPiece(type, x, y, z, rotY = 0, opts = {}) {
  const def = PIECES[type];
  const mesh = G.models[type].clone(true);
  mesh.position.set(x, y, z);
  mesh.rotation.y = rotY;
  if (opts.scale) mesh.scale.set(...opts.scale);
  G.scene.add(mesh);
  const body = G.world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed()
      .setTranslation(x, y, z)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY)),
  );
  const half = opts.half || def.half;
  const collider = G.world.createCollider(
    RAPIER.ColliderDesc.cuboid(half[0], half[1], half[2])
      .setDensity(def.density).setFriction(0.85).setRestitution(0.04)
      .setCollisionGroups(groups(GROUP_ARCH, 0xffff))
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(5200),
    body,
  );
  const piece = {
    id: pieceSeq++, type, mesh, body, collider, half,
    health: def.health * (opts.healthMul || 1), maxHealth: def.health, dynamic: false,
    value: def.value, destroyed: false, landmark: opts.landmark || null,
    kind: opts.kind || type, explosive: opts.explosive || null,
    flammable: !!opts.flammable, exploded: false, primed: false,
    contactCooldownUntil: 0,
  };
  collider.userData = piece;
  G.colliderMap.set(collider.handle, piece);
  G.pieces.push(piece);
  G.totalValue += piece.value;
  return piece;
}

// Multi-part ground-origin model as one physics piece. partNames null = all
// parts. cy = body centre height; opts.offset [ox,oz] shifts the collider
// centre from the model origin (asymmetric models like house+garage);
// opts.tint {materialName: hex} recolours a cloned material per instance.
const CAR_COLORS = [0xb8302a, 0x2a62a0, 0xe8e4da, 0x2e2e33, 0xe89e1e, 0x3a7a4a, 0x7a3a8c, 0xc0c6cc, 0xd96a2a, 0x2a8a8c];
const WALL_COLORS = [0xe8d9b0, 0xd9b48c, 0xc98a6a, 0xb8c4a8, 0xe3c8c8, 0xaec6d9, 0xf0e6d2, 0xd9a86a];
const ROOF_COLORS = [0x8c4230, 0x5c4a3a, 0x46536b, 0x7a3a2e, 0x3f5c4a, 0x6b3a4a];
const CANOPY_COLORS = [0x4a7a3a, 0x5c8a3a, 0x3a6b34, 0x7a9a3a, 0xa87a2e, 0x2e5c42];
const CONTAINER_COLORS = [0x33739e, 0xb84a2a, 0x3a7a52, 0xc78a2a, 0x6a4a8c, 0x8c9299];

function spawnModelPiece(model, partNames, x, cy, z, rotY, half, health, value, opts = {}) {
  const src = G.models[model];
  const grp = new THREE.Group();
  const names = partNames || src.children.map((c) => c.name);
  for (const n of names) {
    const node = nodeByName(src, n);
    if (node) grp.add(node.clone(true));
  }
  const [ox, oz] = opts.offset || [0, 0];
  grp.children.forEach((c) => { c.position.x -= ox; c.position.y -= cy; c.position.z -= oz; });
  if (opts.tint) {
    grp.traverse((o) => {
      if (o.isMesh && o.material && opts.tint[o.material.name] !== undefined) {
        o.material = o.material.clone();
        o.material.color.set(opts.tint[o.material.name]);
      }
    });
  }
  const wx = x + ox * Math.cos(rotY) + oz * Math.sin(rotY);
  const wz = z - ox * Math.sin(rotY) + oz * Math.cos(rotY);
  grp.position.set(wx, cy, wz);
  grp.rotation.y = rotY;
  G.scene.add(grp);
  const body = G.world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(wx, cy, wz)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY)),
  );
  const collider = G.world.createCollider(
    RAPIER.ColliderDesc.cuboid(half[0], half[1], half[2])
      .setDensity(opts.density || 0.6).setFriction(0.85).setRestitution(0.04)
      .setCollisionGroups(groups(GROUP_ARCH, 0xffff))
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(5200),
    body,
  );
  const piece = {
    id: pieceSeq++, type: model, mesh: grp, body, collider, half,
    health, maxHealth: health, value, destroyed: false,
    landmark: opts.landmark || null, dynamic: false,
    kind: opts.kind || model, explosive: opts.explosive || null,
    flammable: !!opts.flammable, exploded: false, primed: false,
    contactCooldownUntil: 0,
  };
  collider.userData = piece;
  G.colliderMap.set(collider.handle, piece);
  G.pieces.push(piece);
  G.totalValue += value;
  return piece;
}

// Landmark structures: multi-part, ground-origin models, custom bodies.
function spawnLandmark(kind, x, z, rotY) {
  const mk = (partNames, cy, half, health, value, label) =>
    spawnModelPiece(kind, partNames, x, cy, z, rotY, half, health, value, { landmark: label, density: 0.85 });
  if (kind === 'water_tower') {
    mk(['legs'], 2.9, [1.75, 2.35, 1.75], 150, 420, 'Water Tower');
    mk(['tank'], 7.0, [1.85, 1.75, 1.85], 190, 650, 'Water Tower Tank');
  } else if (kind === 'clock_tower') {
    mk(['tower', 'clock', 'hands'], 6.5, [1.9, 6.5, 1.9], 420, 900, 'Clock Tower');
    mk(['roof'], 14.8, [1.95, 1.8, 1.95], 170, 600, 'Clock Tower Roof');
  } else if (kind === 'dome') {
    mk(['drum'], 0.65, [2.55, 0.65, 2.55], 220, 500, 'Dome Drum');
    mk(['dome'], 3.0, [2.45, 1.7, 2.45], 240, 800, 'Great Dome');
  }
}

// Whole-building spawners (cottage / house+garage / shop / church /
// warehouse): body piece + roof piece, so roofs slide off as walls fail.
function spawnCottage(x, z, rotY, rng) {
  const tint = {
    cottage_wall: WALL_COLORS[Math.floor(rng() * WALL_COLORS.length)],
    cottage_roof: ROOF_COLORS[Math.floor(rng() * ROOF_COLORS.length)],
  };
  spawnModelPiece('cottage', ['walls', 'glass', 'trim'], x, 1.45, z, rotY,
    [3.2, 1.45, 2.6], 72, 270, { tint, flammable: true, kind: 'cottage' });
  spawnModelPiece('cottage', ['roof'], x, 3.95, z, rotY,
    [3.55, 1.05, 3.0], 38, 155, { tint, flammable: true, kind: 'cottage' });
}
function spawnHouseGarage(x, z, rotY, rng) {
  const tint = {
    house_wall: WALL_COLORS[Math.floor(rng() * WALL_COLORS.length)],
    house_roof: ROOF_COLORS[Math.floor(rng() * ROOF_COLORS.length)],
  };
  spawnModelPiece('house_garage', ['walls', 'glass', 'trim'], x, 2.85, z, rotY,
    [3.5, 2.85, 3.2], 130, 430, { tint, offset: [0, 1.2], flammable: true, kind: 'house_garage' });
  spawnModelPiece('house_garage', ['roof'], x, 6.95, z, rotY,
    [3.95, 1.25, 3.55], 50, 210, { tint, offset: [0, 1.2], flammable: true, kind: 'house_garage' });
  spawnModelPiece('house_garage', ['garage'], x, 1.45, z, rotY,
    [2.8, 1.45, 2.2], 75, 240, { offset: [-0.4, -4.15], kind: 'house_garage' });
}
function spawnShop(x, z, rotY, rng) {
  const awningColors = [0xb83830, 0x2a7a6b, 0xe89e1e, 0x2a62a0, 0x8c3a6b];
  const tint = { shop_awning: awningColors[Math.floor(rng() * awningColors.length)] };
  spawnModelPiece('shop', ['walls', 'glass', 'trim'], x, 2.1, z, rotY,
    [4.2, 2.1, 3.2], 118, 400, { tint, kind: 'shop' });
  spawnModelPiece('shop', ['awning', 'sign'], x, 3.55, z, rotY,
    [1.05, 0.85, 2.9], 36, 170, { tint, offset: [-4.85, 0.7], flammable: true, kind: 'shop' });
}
function spawnChurch(x, z, rotY) {
  spawnModelPiece('church', ['nave', 'glass', 'trim'], x, 2.6, z, rotY,
    [5.5, 2.6, 3.2], 210, 700, { offset: [1.2, 0], landmark: 'Church', kind: 'church' });
  spawnModelPiece('church', ['roof'], x, 6.7, z, rotY,
    [5.95, 1.5, 3.55], 75, 380, { offset: [1.2, 0], flammable: true, kind: 'church' });
  spawnModelPiece('church', ['tower'], x, 5.3, z, rotY,
    [1.7, 5.3, 1.7], 280, 850, { offset: [-5.2, 0], landmark: 'Church Tower', kind: 'church' });
  spawnModelPiece('church', ['spire'], x, 13.1, z, rotY,
    [1.6, 2.2, 1.6], 105, 520, { offset: [-5.2, 0], landmark: 'Church Spire', kind: 'church' });
}
function spawnWarehouse(x, z, rotY) {
  spawnModelPiece('warehouse', ['walls', 'glass'], x, 2.45, z, rotY,
    [6.5, 2.45, 4.5], 185, 560, { kind: 'warehouse' });
  spawnModelPiece('warehouse', ['roof', 'trim'], x, 5.75, z, rotY,
    [6.85, 0.9, 4.85], 68, 300, { kind: 'warehouse' });
}
function spawnGasStation(x, z, rotY, rng) {
  spawnModelPiece('gas_canopy', null, x, 2.45, z, rotY,
    [5.0, 2.45, 3.8], 95, 430, { kind: 'gas_station', landmark: 'Gas Station' });
  const c = Math.cos(rotY), sn = Math.sin(rotY);
  const local = (lx, lz) => [x + lx * c + lz * sn, z - lx * sn + lz * c];
  const [tx, tz] = local(9.5, 0);
  spawnFuelTank(tx, tz, rotY);
  for (let i = 0; i < 5; i++) {
    const [bx, bz] = local(6.8 + (i % 3) * 1.15, -3.4 + Math.floor(i / 3) * 1.15);
    spawnBarrel(bx, bz);
  }
  for (let i = 0; i < 3; i++) {
    const [cx, cz] = local(-6.2, -2.6 + i * 2.6);
    spawnCone(cx, cz);
  }
}
function spawnFuelTank(x, z, rotY) {
  return spawnModelPiece('fuel_tank', null, x, 1.95, z, rotY,
    [3.4, 1.65, 1.4], 125, 520, {
      kind: 'fuel_tank', landmark: 'Fuel Tank', flammable: true,
      explosive: { r: 13, dmg: 275, impulse: 16, delay: 0.35 },
    });
}
function spawnBarrel(x, z) {
  return spawnModelPiece('fuel_barrel', null, x, 0.59, z, Math.random() * 3,
    [0.44, 0.59, 0.44], 16, 90, {
      kind: 'fuel_barrel', flammable: true,
      explosive: { r: 6.5, dmg: 98, impulse: 10, delay: 0.16 },
    });
}
function spawnCone(x, z) {
  return spawnModelPiece('traffic_cone', null, x, 0.48, z, Math.random() * 3,
    [0.36, 0.48, 0.36], 8, 10, { kind: 'traffic_cone', density: 0.3 });
}
function spawnVehicle(kind, x, z, rotY, rng, groundY = 0) {
  const def = PIECES[kind];
  const tint = { car_paint: CAR_COLORS[Math.floor(rng() * CAR_COLORS.length)] };
  return spawnModelPiece(kind, null, x, groundY + def.half[1], z, rotY,
    def.half, def.health, def.value, {
      tint, kind, flammable: true, density: def.density,
      explosive: { r: kind === 'bus' ? 7.5 : 5.5, dmg: kind === 'bus' ? 95 : 68, impulse: 9, delay: 0.28 },
    });
}
function spawnTree(x, z, rng, pine = false) {
  const kind = pine ? 'tree_pine' : 'tree';
  const def = PIECES[kind];
  const tint = { canopy: CANOPY_COLORS[Math.floor(rng() * CANOPY_COLORS.length)] };
  const scale = 0.85 + rng() * 0.45;
  const piece = spawnModelPiece(kind, null, x, def.half[1] * scale, z, rng() * Math.PI * 2,
    [def.half[0] * scale, def.half[1] * scale, def.half[2] * scale],
    def.health, def.value, { tint, kind, flammable: true, density: def.density });
  piece.mesh.scale.setScalar(scale);
  return piece;
}
function spawnStreetlight(x, z, rotY) {
  return spawnModelPiece('streetlight', null, x, 2.7, z, rotY,
    [0.95, 2.7, 0.4], 42, 55, { kind: 'streetlight', offset: [0.7, 0] });
}
function spawnWindmill(x, z, rotY) {
  const piece = spawnModelPiece('windmill', null, x, 4.6, z, rotY,
    [2.3, 4.6, 2.3], 200, 700, { kind: 'windmill', landmark: 'Windmill', flammable: true });
  const blades = G.models.windmill_blades.clone(true);
  blades.position.set(-2.05, 8.6 - 4.6, 0);
  blades.rotation.x = 0.6;
  piece.mesh.add(blades);
  G.spinners.push({ obj: blades, piece, speed: 0.55 });
  return piece;
}
function spawnLighthouse(x, z) {
  spawnModelPiece('lighthouse', ['tower', 'bands'], x, 4.6, z, 0,
    [1.95, 4.6, 1.95], 260, 800, { kind: 'lighthouse', landmark: 'Lighthouse', density: 0.85 });
  spawnModelPiece('lighthouse', ['gallery', 'lamp', 'roof'], x, 11.2, z, 0,
    [1.7, 1.9, 1.7], 125, 700, { kind: 'lighthouse', landmark: 'Lighthouse Lamp' });
}
function spawnCrane(x, z, rotY) {
  spawnModelPiece('crane', ['legs'], x, 5.0, z, rotY,
    [3.7, 5.0, 3.5], 220, 650, { kind: 'crane', landmark: 'Port Crane' });
  spawnModelPiece('crane', ['jib', 'cable'], x, 10.2, z, rotY,
    [8.2, 1.6, 1.1], 150, 550, { kind: 'crane', offset: [1.2, 0] });
}
function spawnContainer(x, y, z, rotY, rng) {
  const tint = { container_paint: CONTAINER_COLORS[Math.floor(rng() * CONTAINER_COLORS.length)] };
  return spawnModelPiece('container', null, x, y + 1.3, z, rotY,
    [3.05, 1.3, 1.3], 155, 190, { tint, kind: 'container' });
}
function spawnBridge(riverX, bz) {
  for (let i = -1; i <= 1; i++) {
    spawnModelPiece('bridge_span', null, riverX + i * 7.2, 3.85, bz, 0,
      [3.6, 0.72, 2.8], 110, 150, { kind: 'bridge', density: 0.8 });
  }
  for (const px of [riverX - 7.2, riverX, riverX + 7.2]) {
    spawnModelPiece('bridge_pillar', null, px, 1.8, bz, 0,
      [0.85, 1.8, 2.6], 145, 120, { kind: 'bridge', density: 0.85 });
  }
}

const sideHalf = (type) => [1.72, 1.5, PIECES[type].half[2]];
function buildBuilding(kind, bx, bz, rng) {
  const F = 3; // floor height
  if (kind === 'house') {
    const W = rng() < 0.45 ? 2 : 1, floors = 2;
    const wallType = rng() < 0.55 ? 'wall_wood' : 'wall_window';
    for (let f = 0; f < floors; f++) {
      for (let i = 0; i < W; i++) {
        const cx = bx + (i - (W - 1) / 2) * 4;
        spawnPiece(f === 0 && i === 0 ? 'door_panel' : wallType, cx, f * F + 1.5, bz - 1.875);
        spawnPiece(wallType, cx, f * F + 1.5, bz + 1.875);
      }
      spawnPiece(wallType, bx - W * 2 + 0.125, f * F + 1.5, bz, Math.PI / 2, { half: sideHalf(wallType) });
      spawnPiece(wallType, bx + W * 2 - 0.125, f * F + 1.5, bz, Math.PI / 2, { half: sideHalf(wallType) });
      spawnPiece('slab', bx, f * F + 2.85, bz, 0, {
        scale: [W, 1, 1], half: [W * 2 - 0.35, 0.15, 1.65],
      });
    }
    for (let i = 0; i < W; i++) {
      const cx = bx + (i - (W - 1) / 2) * 4;
      spawnPiece('roof', cx, floors * F + 0.95, bz);
    }
    if (rng() < 0.8) spawnPiece('chimney', bx + (rng() - 0.5) * 2, floors * F + 2.78, bz + (rng() - 0.5) * 2);
  } else if (kind === 'apartment') {
    const W = 2 + (rng() < 0.4 ? 1 : 0), D = rng() < 0.4 ? 2 : 1;
    const floors = 4 + Math.floor(rng() * 3);
    const wallType = rng() < 0.6 ? 'wall_window' : 'wall_plain';
    for (let f = 0; f < floors; f++) {
      for (let i = 0; i < W; i++) {
        const cx = bx + (i - (W - 1) / 2) * 4;
        spawnPiece(f === 0 && i === 0 ? 'door_panel' : wallType, cx, f * F + 1.5, bz - D * 2 + 0.125);
        spawnPiece(wallType, cx, f * F + 1.5, bz + D * 2 - 0.125);
      }
      for (let j = 0; j < D; j++) {
        const cz = bz + (j - (D - 1) / 2) * 4;
        spawnPiece(wallType, bx - W * 2 + 0.125, f * F + 1.5, cz, Math.PI / 2, { half: sideHalf(wallType) });
        spawnPiece(wallType, bx + W * 2 - 0.125, f * F + 1.5, cz, Math.PI / 2, { half: sideHalf(wallType) });
      }
      spawnPiece('slab', bx, f * F + 2.85, bz, 0, {
        scale: [W, 1, D], half: [W * 2 - 0.35, 0.15, D * 2 - 0.35],
      });
    }
    const topY = floors * F;
    for (let i = 0; i < W; i++) {
      const cx = bx + (i - (W - 1) / 2) * 4;
      spawnPiece('beam', cx, topY + 0.27, bz - D * 2 + 0.2);
      spawnPiece('beam', cx, topY + 0.27, bz + D * 2 - 0.2);
    }
    if (rng() < 0.5) spawnPiece('chimney', bx + (rng() - 0.5) * 3, topY + 0.9, bz);
  } else if (kind === 'office') {
    const W = 2, D = 2, floors = 7 + Math.floor(rng() * 4);
    for (let f = 0; f < floors; f++) {
      for (let i = 0; i < W; i++) {
        const cx = bx + (i - (W - 1) / 2) * 4;
        spawnPiece('wall_glass', cx, f * F + 1.5, bz - D * 2 + 0.1);
        spawnPiece('wall_glass', cx, f * F + 1.5, bz + D * 2 - 0.1);
      }
      for (let j = 0; j < D; j++) {
        const cz = bz + (j - (D - 1) / 2) * 4;
        spawnPiece('wall_glass', bx - W * 2 + 0.1, f * F + 1.5, cz, Math.PI / 2, { half: sideHalf('wall_glass') });
        spawnPiece('wall_glass', bx + W * 2 - 0.1, f * F + 1.5, cz, Math.PI / 2, { half: sideHalf('wall_glass') });
      }
      spawnPiece('slab', bx, f * F + 2.85, bz, 0, {
        scale: [W, 1, D], half: [W * 2 - 0.35, 0.15, D * 2 - 0.35],
      });
      if (f % 3 === 0) {
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          spawnPiece('column', bx + sx * (W * 2 - 0.58), f * F + 1.5, bz + sz * (D * 2 - 0.58));
        }
      }
    }
    const topY = floors * F;
    for (let i = 0; i < W; i++) {
      const cx = bx + (i - (W - 1) / 2) * 4;
      spawnPiece('beam', cx, topY + 0.27, bz - D * 2 + 0.2);
      spawnPiece('beam', cx, topY + 0.27, bz + D * 2 - 0.2);
    }
  } else if (kind === 'domehall') {
    const W = 2, D = 2, floors = 4;
    for (let f = 0; f < floors; f++) {
      for (let i = 0; i < W; i++) {
        const cx = bx + (i - (W - 1) / 2) * 4;
        spawnPiece(f === 0 && i === 0 ? 'door_panel' : 'wall_plain', cx, f * F + 1.5, bz - D * 2 + 0.125);
        spawnPiece('wall_plain', cx, f * F + 1.5, bz + D * 2 - 0.125);
      }
      for (let j = 0; j < D; j++) {
        const cz = bz + (j - (D - 1) / 2) * 4;
        spawnPiece('wall_plain', bx - W * 2 + 0.125, f * F + 1.5, cz, Math.PI / 2, { half: sideHalf('wall_plain') });
        spawnPiece('wall_plain', bx + W * 2 - 0.125, f * F + 1.5, cz, Math.PI / 2, { half: sideHalf('wall_plain') });
      }
      spawnPiece('slab', bx, f * F + 2.85, bz, 0, {
        scale: [W, 1, D], half: [W * 2 - 0.35, 0.15, D * 2 - 0.35],
      });
    }
    // dome sits on the roof slab
    const domePieces = [];
    const before = G.pieces.length;
    spawnLandmark('dome', bx, bz, 0);
    for (let i = before; i < G.pieces.length; i++) {
      const p = G.pieces[i];
      const t = p.body.translation();
      p.body.setTranslation({ x: t.x, y: t.y + floors * F, z: t.z }, true);
      p.mesh.position.y += floors * F;
      domePieces.push(p);
    }
  }
}

function buildCity(level) {
  const rng = mulberry32(level.seed);
  const riverX = riverXFor(level);
  const kinds = [];
  for (const k of ['house', 'cottage', 'house_garage', 'shop', 'church', 'warehouse', 'apartment', 'office']) {
    for (let i = 0; i < (level.mix[k] || 0); i++) kinds.push(k);
  }
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  const rows = [-17, 0, 17];
  const placed = [];
  const clearOfRiver = (x, gap = 12) => riverX === null || Math.abs(x - riverX) > gap;
  const tryPlace = (kind, minGap) => {
    for (let attempt = 0; attempt < 60; attempt++) {
      const x = level.dist + rng() * 44;
      const z = rows[Math.floor(rng() * rows.length)] + (rng() - 0.5) * 6;
      if (!clearOfRiver(x)) continue;
      if (placed.every((p) => Math.hypot(p.x - x, p.z - z) > minGap)) {
        placed.push({ x, z });
        const rotY = (rng() - 0.5) * 0.14;
        if (kind === 'water') spawnLandmark('water_tower', x, z, rng() * 0.6);
        else if (kind === 'clock') spawnLandmark('clock_tower', x, z, Math.PI);
        else if (kind === 'dome') buildBuilding('domehall', x, z, rng);
        else if (kind === 'cottage') spawnCottage(x, z, rotY, rng);
        else if (kind === 'house_garage') spawnHouseGarage(x, z, rotY, rng);
        else if (kind === 'shop') spawnShop(x, z, rotY, rng);
        else if (kind === 'church') spawnChurch(x, z, rotY);
        else if (kind === 'warehouse') spawnWarehouse(x, z, rotY);
        else buildBuilding(kind, x, z, rng);
        return true;
      }
    }
    return false;
  };
  for (const k of kinds) tryPlace(k, 15.5);
  if (level.mix.water) tryPlace('water', 14);
  if (level.mix.clock) tryPlace('clock', 15);
  if (level.mix.dome) tryPlace('dome', 16);

  // suburbs: cottages and houses flanking the city rows
  const suburbCount = [4, 4, 3, 2, 2][G.levelIdx];
  for (let i = 0; i < suburbCount; i++) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const x = level.dist - 4 + rng() * 54;
      const z = (i % 2 ? 1 : -1) * (29 + rng() * 5);
      if (!clearOfRiver(x, 11)) continue;
      if (level.biome === 'coast' && z > 20) continue; // port side
      if (placed.every((p) => Math.hypot(p.x - x, p.z - z) > 14)) {
        placed.push({ x, z });
        if (rng() < 0.55) spawnCottage(x, z, (rng() - 0.5) * 0.5, rng);
        else spawnHouseGarage(x, z, (rng() - 0.5) * 0.5, rng);
        break;
      }
    }
  }

  // bridges over the river (both avenues), with a car parked on one deck
  if (riverX !== null) {
    spawnBridge(riverX, -8.5);
    spawnBridge(riverX, 8.5);
    spawnVehicle('car_sedan', riverX - 3.4, 6.6, 0, rng, 4.42);
    for (const bz of [-8.5, 8.5]) {
      spawnCone(riverX - 12.6, bz - 2.6);
      spawnCone(riverX + 12.6, bz + 2.6);
    }
  }

  // gas station (chain-reaction playground) from Town up
  if (G.levelIdx >= 1) {
    const gz = level.biome === 'coast' ? -26 : (rng() < 0.5 ? -26 : 26);
    let gx = level.dist + 8 + rng() * 22;
    if (!clearOfRiver(gx, 17)) gx = riverX + 24;
    placed.push({ x: gx, z: gz });
    spawnGasStation(gx, gz, gz > 0 ? Math.PI : 0, rng);
  }
  // stray barrel clusters near the action
  const clusters = [1, 2, 2, 3, 3][G.levelIdx];
  for (let i = 0; i < clusters; i++) {
    const bx = level.dist + 2 + rng() * 42;
    const bz = (rng() < 0.5 ? -1 : 1) * (12.5 + rng() * 3);
    if (!clearOfRiver(bx, 10)) continue;
    const n = 3 + Math.floor(rng() * 3);
    for (let j = 0; j < n; j++) spawnBarrel(bx + (j % 3) * 1.1, bz + Math.floor(j / 3) * 1.1);
  }

  // parked traffic along both avenues
  const carCounts = [5, 8, 12, 14, 12];
  let carsPlaced = 0, carAttempts = 0;
  while (carsPlaced < carCounts[G.levelIdx] && carAttempts++ < 160) {
    const avenue = rng() < 0.5 ? -8.5 : 8.5;
    const lane = avenue + (rng() < 0.5 ? -2.15 : 2.15);
    const x = level.dist - 12 + rng() * 68;
    if (!clearOfRiver(x, 13.5)) continue;
    const roll = rng();
    const kind = roll < 0.62 ? 'car_sedan' : roll < 0.88 ? 'car_truck' : 'bus';
    const rotY = lane > avenue ? 0 : Math.PI;
    spawnVehicle(kind, x, lane, rotY + (rng() - 0.5) * 0.06, rng);
    carsPlaced++;
  }
  // a couple of cars actually drive the avenues (kinematic until disturbed)
  if (G.levelIdx >= 1) {
    const mkDriver = (kind, laneZ, dir, speed, x0) => {
      const piece = spawnVehicle(kind, x0, laneZ, dir > 0 ? 0 : Math.PI, rng);
      G.drivers.push({
        piece, dir, speed, laneZ, x: x0,
        x0: level.dist - 18, x1: level.dist + 58,
        cy: PIECES[kind].half[1],
      });
    };
    mkDriver('car_sedan', 8.5, 1, 7.5, level.dist - 6);
    mkDriver('car_truck', -8.5, -1, 6.2, level.dist + 34);
  }

  // trees lining the avenues + park clusters; pines in snow/village
  const piney = level.biome === 'capital';
  for (const tz of [-13.2, 13.2]) {
    for (let x = level.dist - 16; x < level.dist + 56; x += 10.5 + rng() * 5) {
      if (!clearOfRiver(x, 9.5)) continue;
      if (rng() < 0.22) continue;
      spawnTree(x + (rng() - 0.5) * 3, tz + (rng() - 0.5) * 1.6, rng, piney || rng() < 0.18);
    }
  }
  const parkTrees = level.biome === 'city' ? 12 : 7;
  for (let i = 0; i < parkTrees; i++) {
    const x = level.dist - 8 + rng() * 62;
    const z = (rng() < 0.5 ? -1 : 1) * (24 + rng() * 14);
    if (!clearOfRiver(x, 10)) continue;
    if (level.biome === 'coast' && z > 20) continue;
    spawnTree(x, z, rng, piney || rng() < 0.25);
  }
  // streetlights alternating along the avenues
  for (const [lz, rotY] of [[-12.4, -Math.PI / 2], [12.4, Math.PI / 2]]) {
    for (let x = level.dist - 10; x < level.dist + 54; x += 17) {
      if (!clearOfRiver(x, 9)) continue;
      spawnStreetlight(x, lz, rotY);
    }
  }

  // biome landmarks
  if (level.biome === 'village') {
    spawnWindmill(24, -31, 0.35);
    spawnTree(19, -25, rng); spawnTree(29, -36, rng);
    spawnVehicle('car_truck', 30, 10.6, 0, rng);
  } else if (level.biome === 'coast') {
    spawnLighthouse(level.dist + 34, 58);
    spawnCrane(level.dist + 10, 34.5, 0);
    spawnCrane(level.dist + 38, 34.5, Math.PI);
    for (let i = 0; i < 9; i++) {
      const cx = level.dist - 2 + i * 6.8 + rng() * 2;
      spawnContainer(cx, 0, 29.5 + (i % 2) * 3.1, (rng() - 0.5) * 0.08, rng);
      if (rng() < 0.55) spawnContainer(cx + 0.3, 2.72, 29.5 + (i % 2) * 3.1, (rng() - 0.5) * 0.1, rng);
    }
    for (let i = 0; i < 4; i++) spawnBarrel(level.dist + 16 + i * 1.15, 26.5);
  } else if (level.biome === 'capital') {
    for (let i = 0; i < 8; i++) {
      spawnTree(level.dist - 20 + rng() * 30, (i % 2 ? 1 : -1) * (34 + rng() * 22), rng, true);
    }
  }
}

// ---------------------------------------------------------------- damage
const debrisGeo = new THREE.BoxGeometry(0.55, 0.4, 0.45);
const debrisMats = {};
function debrisMat(color) {
  if (!debrisMats[color]) {
    debrisMats[color] = new THREE.MeshStandardMaterial({ color, roughness: 0.95 });
  }
  return debrisMats[color];
}

function makeDynamic(piece) {
  if (piece.destroyed || piece.dynamic) return;
  piece.dynamic = true;
  piece.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
  piece.body.setLinearDamping(0.04);
  piece.body.setAngularDamping(0.12);
}

function wakeNear(pos, radius) {
  const r2 = radius * radius;
  for (const p of G.pieces) {
    if (p.destroyed || p.dynamic) continue;
    const t = p.body.translation();
    const dx = t.x - pos.x, dy = t.y - pos.y, dz = t.z - pos.z;
    if (dx * dx + dy * dy + dz * dz < r2) makeDynamic(p);
  }
}

function destroyPiece(piece, causePos) {
  if (piece.destroyed) return;
  piece.destroyed = true;
  const t = piece.body.translation();
  const pos = new THREE.Vector3(t.x, t.y, t.z);
  G.colliderMap.delete(piece.collider.handle);
  G.world.removeRigidBody(piece.body);
  G.scene.remove(piece.mesh);
  G.destroyedValue += piece.value;
  G.score += piece.value;
  if (piece.landmark) popup(`💥 ${piece.landmark} down! +${piece.value}`);
  // combo: pieces destroyed in a rolling window pay a bonus when it closes
  G.combo.count++;
  G.combo.value += piece.value;
  G.combo.until = G.time + 2.6;
  // fuel cooks off: schedule the secondary explosion
  if (piece.explosive && !piece.exploded) {
    piece.exploded = true;
    G.pendingBooms.push({
      at: G.time + piece.explosive.delay,
      pos: pos.clone(), spec: piece.explosive, chain: (piece.chainDepth || 0) + 1,
    });
  }
  // debris rigid bodies
  const color = PIECES[piece.type]?.color ?? 0x9a8a76;
  const n = piece.landmark ? 7 : 4;
  for (let i = 0; i < n && G.debris.length < 130; i++) {
    const mesh = new THREE.Mesh(debrisGeo, debrisMat(color));
    mesh.castShadow = true;
    mesh.position.copy(pos).add(new THREE.Vector3(
      (Math.random() - 0.5) * 2.4, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 2.4,
    ));
    mesh.scale.setScalar(0.7 + Math.random() * 1.5);
    G.scene.add(mesh);
    const body = G.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(mesh.position.x, mesh.position.y, mesh.position.z)
        .setLinvel((Math.random() - 0.5) * 7, 2.5 + Math.random() * 5, (Math.random() - 0.5) * 7)
        .setAngvel({ x: (Math.random() - 0.5) * 9, y: (Math.random() - 0.5) * 9, z: (Math.random() - 0.5) * 9 })
        .setLinearDamping(0.08).setAngularDamping(0.25).setCanSleep(true),
    );
    G.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.3, 0.22, 0.25)
        .setDensity(0.7).setFriction(0.9).setRestitution(0.22)
        .setCollisionGroups(groups(GROUP_DEBRIS, GROUP_GROUND | GROUP_ARCH | GROUP_DEBRIS)),
      body,
    );
    G.debris.push({ mesh, body, born: G.time });
  }
  G.vfx.dustBurst(pos, piece.landmark ? 1.9 : piece.value > 220 ? 1.45 : 1.0);
  if (piece.kind.startsWith('car_') || piece.kind === 'bus' || piece.type === 'beam') {
    G.vfx.sparkShower(pos, 1.1);
  }
  sfx.rumble();
  wakeNear(pos, 8.5); // unsupported neighbours must fall
  updateHud();
}

function applyDamage(piece, dmg, pos) {
  if (piece.destroyed || dmg <= 0) return;
  piece.health -= dmg;
  if (piece.health <= 0) { destroyPiece(piece, pos); return; }
  if (dmg > 30) G.vfx.dustBurst(pos, 0.55);
  if ((piece.kind.startsWith('car_') || piece.kind === 'bus') && dmg > 14) {
    G.vfx.sparkShower(pos, 0.85);
  }
  // damaged fuel starts burning, then cooks off even if it survives the hit
  if (piece.explosive && !piece.primed && !piece.exploded
      && piece.health < piece.maxHealth * 0.45) {
    piece.primed = true;
    const t = piece.body.translation();
    const p = new THREE.Vector3(t.x, Math.max(0.7, t.y), t.z);
    G.vfx.fireStart(p, 0.95, 3.5);
    G.pendingBooms.push({
      at: G.time + 0.95, pos: p, spec: piece.explosive,
      chain: (piece.chainDepth || 0) + 1, piece,
    });
  }
}

const scorchGeo = new THREE.CircleGeometry(1, 24);
function addScorch(pos, radius) {
  const mesh = new THREE.Mesh(scorchGeo, new THREE.MeshBasicMaterial({
    color: 0x14100c, transparent: true, opacity: 0.55, depthWrite: false,
  }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(pos.x, 0.06 + G.scorches.length * 0.0015, pos.z);
  mesh.scale.setScalar(radius);
  G.scene.add(mesh);
  G.scorches.push({ mesh, born: G.time });
  if (G.scorches.length > 26) {
    const old = G.scorches.shift();
    G.scene.remove(old.mesh); old.mesh.material.dispose();
  }
}

function explode(pos, weapon, opts = {}) {
  G.lastExplosion = { x: +pos.x.toFixed(1), y: +pos.y.toFixed(1), z: +pos.z.toFixed(1), weapon: weapon.id };
  const R = weapon.blastR;
  const chain = opts.chain || 0;
  if (chain > 0) {
    const bonus = 120 * chain;
    G.score += bonus;
    popup(`⛽ Chain reaction ×${chain + 1}! +${bonus}`, 1500);
  }
  const inWater = pos.y < 6 && G.waterZones.some(
    (w) => pos.x >= w.x0 && pos.x <= w.x1 && pos.z >= w.z0 && pos.z <= w.z1);
  G.vfx.explosion(pos, (R / 7) * (inWater ? 0.72 : 1), 2400);
  if (inWater) G.vfx.splash(pos, clamp(R / 6.5, 0.7, 3.2));
  if (weapon.mushroom) {
    G.vfx.mushroom(pos, 1.15);
    G.vfx.shockwaveRing(pos, 46, 1.25);
  } else if (R >= 9) {
    G.vfx.shockwaveRing(pos, R * 2.1, 0.8);
  }
  sfx.boom(R);
  G.shake = Math.min(2.6, G.shake + (weapon.shake || 0.5) * 0.55);
  if (R >= 12) G.chromaPulse = Math.min(1, R / 26);
  if (pos.y < 4.5 && !inWater) addScorch(pos, R * 0.85);

  wakeNear(pos, R * 1.8);
  const damaged = [];
  const _invQ = new THREE.Quaternion();
  const _local = new THREE.Vector3();
  for (const p of G.pieces) {
    if (p.destroyed) continue;
    const t = p.body.translation();
    const dx = t.x - pos.x, dy = t.y - pos.y, dz = t.z - pos.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    // Surface distance: clamp the blast offset (in body-local space) to the
    // collider box; whatever sticks out is the gap to the nearest wall.
    let surfD = d;
    if (p.half) {
      const q = p.body.rotation();
      _invQ.set(q.x, q.y, q.z, q.w).invert();
      _local.set(-dx, -dy, -dz).applyQuaternion(_invQ);
      const gx = Math.max(0, Math.abs(_local.x) - p.half[0]);
      const gy = Math.max(0, Math.abs(_local.y) - p.half[1]);
      const gz = Math.max(0, Math.abs(_local.z) - p.half[2]);
      surfD = Math.sqrt(gx * gx + gy * gy + gz * gz);
    }
    if (surfD > R + 3) continue;
    const fall = Math.max(0, 1 - surfD / (R + 2));
    const dmg = weapon.blastDmg * Math.pow(fall, 1.25) + (surfD < R * 0.45 ? 26 : 0);
    if (dmg > 2) {
      if (p.explosive) p.chainDepth = Math.max(p.chainDepth || 0, chain);
      damaged.push([p, dmg, new THREE.Vector3(t.x, t.y, t.z)]);
    }
    // impulse: velocity kick away from blast, biased upward
    const inv = 1 / Math.max(0.6, d);
    const dv = weapon.impulse * fall * (p.type === 'wall_glass' || p.type === 'roof' ? 1.35 : 1);
    if (dv > 0.4) {
      const v = p.body.linvel();
      p.body.setLinvel({
        x: v.x + dx * inv * dv,
        y: v.y + Math.abs(dy * inv) * dv * 0.55 + dv * 0.38,
        z: v.z + dz * inv * dv,
      }, true);
      p.body.setAngvel({
        x: (Math.random() - 0.5) * dv * 0.22,
        y: (Math.random() - 0.5) * dv * 0.16,
        z: (Math.random() - 0.5) * dv * 0.22,
      }, true);
    }
  }
  for (const [p, dmg, ppos] of damaged) applyDamage(p, dmg, ppos);
  // lingering fires on the wreckage + a burn zone that spreads to
  // flammable neighbours (wood, roofs, trees, vehicles, fuel)
  if (weapon.fire || R >= 10 || chain > 0) {
    if (G.burnZones.length < 9) {
      G.burnZones.push({
        pos: pos.clone(), radius: Math.max(4.5, R * 0.55),
        until: G.time + (weapon.mushroom ? 22 : 13),
      });
    }
    const fires = weapon.mushroom ? 4 : 2;
    for (let i = 0; i < fires; i++) {
      G.vfx.fireStart(new THREE.Vector3(
        pos.x + (Math.random() - 0.5) * R * 0.9,
        Math.max(0.8, pos.y * 0.5),
        pos.z + (Math.random() - 0.5) * R * 0.9,
      ), weapon.mushroom ? 2.2 : 1.15, weapon.mushroom ? 26 : 16);
    }
  }
  checkLevelEndSoon();
}

// ------------------------------------------------- living systems
// Chain explosions, fire spread, combo payout, driving cars, windmill,
// water flow and wind gusts. All cheap, all pooled/capped.
function updateSystems(dt) {
  // scheduled secondary explosions (fuel cook-off)
  for (let i = G.pendingBooms.length - 1; i >= 0; i--) {
    const b = G.pendingBooms[i];
    if (G.time < b.at) continue;
    G.pendingBooms.splice(i, 1);
    if (b.piece && !b.piece.destroyed) {
      b.piece.exploded = true;
      const t = b.piece.body.translation();
      b.pos = new THREE.Vector3(t.x, Math.max(0.7, t.y), t.z);
      destroyPiece(b.piece, b.pos);
    }
    explode(b.pos, {
      id: 'chain', blastR: b.spec.r, blastDmg: b.spec.dmg,
      impulse: b.spec.impulse, shake: 0.65, fire: true,
    }, { chain: b.chain });
  }
  // fire spread: burn zones scorch flammable neighbours and can jump
  if (G.time >= G.burnTickAt) {
    G.burnTickAt = G.time + 0.45;
    for (let i = G.burnZones.length - 1; i >= 0; i--) {
      const zone = G.burnZones[i];
      if (G.time > zone.until) { G.burnZones.splice(i, 1); continue; }
      for (const piece of G.pieces) {
        if (piece.destroyed) continue;
        const flammable = piece.flammable || piece.type === 'wall_wood' || piece.type === 'roof';
        if (!flammable) continue;
        const t = piece.body.translation();
        const d = Math.hypot(t.x - zone.pos.x, t.z - zone.pos.z);
        if (d > zone.radius || Math.abs(t.y - zone.pos.y) > 9) continue;
        applyDamage(piece, 7, new THREE.Vector3(t.x, t.y, t.z));
        if (Math.random() < 0.16 && G.burnZones.length < 9) {
          const p = new THREE.Vector3(t.x, Math.max(0.8, t.y), t.z);
          G.vfx.fireStart(p, 0.9, 9);
          G.burnZones.push({ pos: p, radius: 4.2, until: G.time + 9 });
        }
      }
    }
  }
  // combo payout when the destruction window closes
  if (G.combo.count > 0 && G.time > G.combo.until) {
    if (G.combo.count >= 10) {
      const bonus = G.combo.count * 25;
      G.score += bonus;
      popup(`🔥 Combo ×${G.combo.count} pieces! +${bonus}`, 1900);
      updateHud();
    }
    G.combo = { count: 0, value: 0, until: 0 };
  }
  // driving cars: kinematic along the avenue, over the bridge deck;
  // once blasted/dynamic they stop being drivers and obey physics
  for (let i = G.drivers.length - 1; i >= 0; i--) {
    const d = G.drivers[i];
    if (d.piece.destroyed || d.piece.dynamic) { G.drivers.splice(i, 1); continue; }
    d.x += d.dir * d.speed * dt;
    if (d.x > d.x1) d.x = d.x0;
    if (d.x < d.x0) d.x = d.x1;
    let groundY = 0;
    if (G.riverX !== null) {
      const ad = Math.abs(d.x - G.riverX);
      if (ad < 10.8) groundY = 4.42;
      else if (ad < 17.5) groundY = 4.42 * (1 - (ad - 10.8) / 6.7);
    }
    const y = groundY + d.cy;
    d.piece.mesh.position.set(d.x, y, d.laneZ);
    d.piece.body.setTranslation({ x: d.x, y, z: d.laneZ }, false);
  }
  for (const sp of G.spinners) {
    if (!sp.piece.destroyed) sp.obj.rotation.x += dt * sp.speed * (1 + Math.abs(G.wind) * 0.12);
  }
  for (const tex of G.waterMats) { tex.offset.x += dt * 0.018; tex.offset.y += dt * 0.006; }
  // wind gusts on higher levels: the wind re-rolls between shots
  if (G.gustAt && G.time >= G.gustAt && G.playing) {
    G.gustAt = 0;
    const level = LEVELS[G.levelIdx];
    const next = clamp(G.wind + (Math.random() - 0.5) * level.wind * 1.7,
      -level.wind - 2, level.wind + 2);
    if (Math.abs(next - G.wind) > 1.4) {
      popup(`🌬 Gust! Wind ${next > 0 ? '→' : '←'} ${Math.abs(next).toFixed(1)} m/s`, 1500);
    }
    G.windTarget = next;
  }
  if (Math.abs(G.windTarget - G.wind) > 0.005) {
    G.wind = lerp(G.wind, G.windTarget, Math.min(1, dt * 0.55));
    updateHud();
    updatePreview();
  }
}


// ---------------------------------------------------------------- projectiles
const projGeos = {
  stone: () => new THREE.Mesh(new THREE.SphereGeometry(0.52, 14, 12),
    new THREE.MeshStandardMaterial({ color: 0x74747a, roughness: 1 })),
  firepot: () => new THREE.Mesh(new THREE.SphereGeometry(0.58, 14, 12),
    new THREE.MeshStandardMaterial({ color: 0x8c3d14, roughness: 0.8, emissive: 0xd94f08, emissiveIntensity: 1.7 })),
  ball: () => new THREE.Mesh(new THREE.SphereGeometry(0.42, 14, 12),
    new THREE.MeshStandardMaterial({ color: 0x232327, roughness: 0.5, metalness: 0.7 })),
  shell: () => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.15, 12),
      new THREE.MeshStandardMaterial({ color: 0x5c6b42, roughness: 0.5, metalness: 0.4 }));
    body.rotation.z = Math.PI / 2;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.55, 12),
      new THREE.MeshStandardMaterial({ color: 0x3d4a2c, roughness: 0.5, metalness: 0.4 }));
    tip.rotation.z = -Math.PI / 2; tip.position.x = 0.85;
    g.add(body, tip);
    return g;
  },
  rocket: () => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 2.1, 12),
      new THREE.MeshStandardMaterial({ color: 0x6b7a52, roughness: 0.55, metalness: 0.35 }));
    body.rotation.z = Math.PI / 2;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.6, 12),
      new THREE.MeshStandardMaterial({ color: 0x8c3d14, roughness: 0.6 }));
    tip.rotation.z = -Math.PI / 2; tip.position.x = 1.35;
    g.add(body, tip);
    for (let i = 0; i < 4; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, 0.06),
        new THREE.MeshStandardMaterial({ color: 0x4d5c3a, roughness: 0.6 }));
      fin.position.x = -0.95;
      fin.rotation.x = (i * Math.PI) / 2;
      fin.position.y = Math.cos(fin.rotation.x) * 0.3;
      fin.position.z = Math.sin(fin.rotation.x) * 0.3;
      g.add(fin);
    }
    return g;
  },
};

// Rotate a weapon-local offset (x forward, z lateral) into world space by
// the current azimuth, so muzzles/launch points track the traversed rig.
function aimOffset(x, y, z) {
  const az = G.azimuth * DEG;
  const c = Math.cos(az), s = Math.sin(az);
  return new THREE.Vector3(x * c - z * s, y, x * s + z * c);
}
// Unit vectors of the aim frame: forward (horizontal) and right (lateral).
function aimForward() {
  const az = G.azimuth * DEG;
  return new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
}
function aimRight() {
  const az = G.azimuth * DEG;
  return new THREE.Vector3(-Math.sin(az), 0, Math.cos(az));
}

function muzzlePos(weapon) {
  return aimOffset(2.4 * weapon.scale, 0.5 + weapon.muzzleH * weapon.scale * 0.72, 0);
}

function spawnProjectile(weapon, pos, vel, opts = {}) {
  let mesh;
  if (weapon.proj === 'cruise') {
    mesh = G.models.cruise.clone(true);
    const m = nodeByName(mesh, 'missile');
    mesh = new THREE.Group(); if (m) mesh.add(m);
    mesh.scale.setScalar(1.35);
  } else if (weapon.proj === 'icbm') {
    mesh = new THREE.Group();
    const src = G.models.icbm;
    const m = nodeByName(src, 'missile'); if (m) mesh.add(m.clone(true));
    const e = nodeByName(src, 'engine'); if (e) mesh.add(e.clone(true));
    mesh.scale.setScalar(1.25);
  } else {
    mesh = projGeos[weapon.proj]();
  }
  mesh.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  mesh.position.copy(pos);
  G.scene.add(mesh);
  let trail = null;
  if (weapon.trail === 'flame') trail = G.vfx.trailStart({ rate: 40, flameRate: 130, scale: 1.15 });
  else if (weapon.trail === 'smoke-light') trail = G.vfx.trailStart({ rate: 52, flameRate: 0, scale: 0.85 });
  else if (weapon.trail === 'rocket') trail = G.vfx.trailStart({ rate: 130, flameRate: 150, scale: 1.1 });
  else if (weapon.trail === 'icbm') trail = G.vfx.trailStart({ rate: 170, flameRate: 200, scale: 2.7 });
  const pr = {
    weapon, mesh, pos: pos.clone(), vel: vel.clone(), trail,
    born: G.time, pierce: weapon.pierce || 0, target: opts.target || null,
    boostUntil: G.time + (opts.boost || 0), guided: !!weapon.guided,
    dead: false, lastHitAt: 0,
  };
  G.projectiles.push(pr);
  return pr;
}

function removeProjectile(pr, silent = false) {
  if (pr.dead) return;
  pr.dead = true;
  if (pr.trail) pr.trail.stop();
  G.scene.remove(pr.mesh);
  const i = G.projectiles.indexOf(pr);
  if (i >= 0) G.projectiles.splice(i, 1);
  if (!silent) checkLevelEndSoon();
}

const _ray = () => new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
function castSegment(from, to) {
  const dir = to.clone().sub(from);
  const len = dir.length();
  if (len < 1e-6) return null;
  dir.normalize();
  const ray = _ray();
  ray.origin.x = from.x; ray.origin.y = from.y; ray.origin.z = from.z;
  ray.dir.x = dir.x; ray.dir.y = dir.y; ray.dir.z = dir.z;
  const hit = G.world.castRay(ray, len, true, undefined,
    groups(0xffff, GROUP_GROUND | GROUP_ARCH));
  if (!hit) return null;
  const point = from.clone().addScaledVector(dir, hit.timeOfImpact);
  return { point, collider: hit.collider, toi: hit.timeOfImpact };
}

function updateProjectiles(dt) {
  for (let i = G.projectiles.length - 1; i >= 0; i--) {
    const pr = G.projectiles[i];
    const w = pr.weapon;
    const speed = pr.vel.length();
    const steps = clamp(Math.ceil((speed * dt) / 1.6), 1, 10);
    const sdt = dt / steps;
    let exploded = false;
    for (let s = 0; s < steps && !exploded; s++) {
      const prev = pr.pos.clone();
      // forces
      if (pr.guided && G.time > pr.boostUntil && pr.target) {
        const toTarget = pr.target.clone().sub(pr.pos);
        const dist = toTarget.length();
        if (dist < 3) { explode(pr.pos.clone(), w); exploded = true; break; }
        const desired = toTarget.normalize().multiplyScalar(47);
        // climb first, then dive: bias desired velocity upward while far
        if (dist > 42 && pr.pos.y < 30) desired.y += 13;
        const turn = 1.25 * sdt;
        const cur = pr.vel.clone().normalize();
        const want = desired.clone().normalize();
        const angle = cur.angleTo(want);
        if (angle > 1e-4) {
          const axis = new THREE.Vector3().crossVectors(cur, want).normalize();
          cur.applyAxisAngle(axis, Math.min(angle, turn));
        }
        pr.vel.copy(cur.multiplyScalar(lerp(pr.vel.length(), 47, Math.min(1, sdt * 1.6))));
      } else if (w.proj === 'rocket' && G.time < pr.boostUntil) {
        pr.vel.addScaledVector(pr.vel.clone().normalize(), 26 * sdt);
        pr.vel.y -= 9.81 * sdt;
      } else if (w.proj === 'icbm' && G.time < pr.boostUntil) {
        pr.vel.addScaledVector(pr.vel.clone().normalize(), 8 * sdt);
        pr.vel.y -= 9.81 * 0.55 * sdt;
      } else if (pr.guided && G.time <= pr.boostUntil) {
        pr.vel.addScaledVector(pr.vel.clone().normalize(), 40 * sdt);
        pr.vel.y -= 9.81 * 0.4 * sdt;
      } else {
        pr.vel.y -= 9.81 * sdt;
        pr.vel.x += G.wind * w.windF * sdt;
      }
      pr.pos.addScaledVector(pr.vel, sdt);
      // collision (skip the first moments near the muzzle)
      if (G.time - pr.born > 0.14) {
        const hit = castSegment(prev, pr.pos);
        if (hit) {
          const piece = hit.collider.userData;
          if (pr.pierce > 0 && piece && !piece.destroyed) {
            pr.pierce--;
            makeDynamic(piece);
            applyDamage(piece, 95, hit.point);
            G.vfx.dustBurst(hit.point, 0.8);
            sfx.rumble();
            pr.vel.multiplyScalar(0.55);
            pr.pos.copy(hit.point).addScaledVector(pr.vel.clone().normalize(), 0.6);
          } else {
            explode(hit.point, w);
            exploded = true;
            break;
          }
        } else if (pr.pos.y <= 0.25 && pr.vel.y < 0) {
          explode(new THREE.Vector3(pr.pos.x, 0.4, pr.pos.z), w);
          exploded = true;
          break;
        }
      }
      if (pr.pos.y < -4 || pr.pos.x > 420 || pr.pos.x < -90 || Math.abs(pr.pos.z) > 240 || G.time - pr.born > 26) {
        exploded = true; // lost shot, no explosion
        break;
      }
    }
    if (exploded) { removeProjectile(pr); continue; }
    pr.mesh.position.copy(pr.pos);
    if (pr.vel.lengthSq() > 1) {
      const look = pr.pos.clone().add(pr.vel);
      pr.mesh.lookAt(look);
      pr.mesh.rotateY(Math.PI / 2); // model forward is +X, lookAt faces +Z
    }
    if (pr.trail) {
      const back = pr.vel.clone().normalize().multiplyScalar(
        pr.weapon.proj === 'icbm' ? -8.2 : pr.weapon.proj === 'cruise' ? -3.4 : -1.2,
      );
      pr.trail.move(pr.pos.clone().add(back));
    }
  }
}

// ---------------------------------------------------------------- firing
function aimVelocity(weapon) {
  const speed = lerp(weapon.speed[0], weapon.speed[1], (G.power - 10) / 90);
  const a = G.angle * DEG; // elevation
  const az = G.azimuth * DEG; // traverse
  const horiz = Math.cos(a) * speed;
  return new THREE.Vector3(horiz * Math.cos(az), Math.sin(a) * speed, horiz * Math.sin(az));
}

function trajectoryPoints(weapon) {
  const pos = muzzlePos(weapon);
  const vel = aimVelocity(weapon);
  if (weapon.proj === 'icbm') vel.multiplyScalar(0.6);
  const pts = [];
  const dt = 0.14;
  let p = pos.clone(), v = vel.clone();
  for (let i = 0; i < 90; i++) {
    pts.push(p.clone());
    if (weapon.proj === 'rocket' && i * dt < 0.8) v.addScaledVector(v.clone().normalize(), 26 * dt);
    if (weapon.proj === 'icbm' && i * dt < 2.2) v.addScaledVector(v.clone().normalize(), 8 * dt);
    v.y -= 9.81 * dt * (weapon.proj === 'icbm' && i * dt < 2.2 ? 0.55 : 1);
    v.x += G.wind * weapon.windF * dt; // wind blows along the range axis
    p = p.clone().addScaledVector(v, dt);
    if (p.y <= 0.3 && v.y < 0) { pts.push(new THREE.Vector3(p.x, 0.3, p.z)); break; }
    if (p.x > 400 || Math.abs(p.z) > 300) break;
  }
  return pts;
}

function fire() {
  if (!G.playing || G.levelOver) return false;
  if (G.shotsLeft <= 0) { popup('No shots left!'); return false; }
  if (G.time < G.fireLockUntil) return false;
  const w = WEAPONS[G.weaponIdx];
  const rig = G.weaponRigs[G.weaponIdx];
  G.shotsLeft--;
  if (G.levelIdx >= 2) G.gustAt = G.time + 3.2; // gusts re-roll between shots
  updateHud();
  sfx.ensure();
  const vel = aimVelocity(w);
  const dir = vel.clone().normalize();
  const mPos = muzzlePos(w);
  const launch = (delay, fn) => G.pendingLaunches.push({ at: G.time + delay, fn });

  if (w.id === 'catapult') {
    rig.anim = { kind: 'catapult', t: 0 };
    G.fireLockUntil = G.time + 0.75;
    launch(0.24, () => {
      if (rig.parts.stone) rig.parts.stone.visible = false;
      sfx.launch(w.proj);
      spawnProjectile(w, mPos, vel);
    });
  } else if (w.id === 'trebuchet') {
    rig.anim = { kind: 'trebuchet', t: 0 };
    G.fireLockUntil = G.time + 0.95;
    launch(0.42, () => {
      if (rig.parts.stone) rig.parts.stone.visible = false;
      sfx.launch(w.proj);
      spawnProjectile(w, mPos, vel);
    });
  } else if (w.id === 'mlrs') {
    rig.recoil = 0.5;
    G.fireLockUntil = G.time + 1.35;
    const salvoFwd = aimForward(), salvoRight = aimRight();
    for (let i = 0; i < w.salvo; i++) {
      launch(i * 0.11, () => {
        // Salvo spread around the aim point, in the aim frame: range,
        // elevation and lateral jitter relative to the traversed direction.
        const spd = vel.length();
        const v = vel.clone()
          .addScaledVector(salvoFwd, (Math.random() - 0.5) * 0.045 * spd)
          .addScaledVector(salvoRight, (Math.random() - 0.5) * 0.06 * spd);
        v.y += (Math.random() - 0.5) * 0.05 * spd;
        const p = mPos.clone()
          .addScaledVector(salvoRight, (Math.floor(i / 2) - 1.5) * 0.62);
        p.y += (i % 2) * 0.9 - 0.45;
        G.vfx.muzzle(p, dir, 1.15);
        sfx.launch('rocket');
        spawnProjectile(w, p, v, { boost: 0.8 });
      });
    }
  } else if (w.id === 'cruise') {
    rig.anim = { kind: 'cruise', t: 0 };
    G.fireLockUntil = G.time + 1.1;
    const pts = trajectoryPoints(w);
    const target = pts[pts.length - 1].clone(); target.y = Math.max(1.2, target.y);
    const start = aimOffset(-0.4, 4.9, 0);
    const launchDir = aimForward().multiplyScalar(Math.cos(0.66));
    launchDir.y = Math.sin(0.66);
    launch(0.12, () => {
      G.vfx.muzzle(start, launchDir, 1.5);
      sfx.launch('cruise');
      spawnProjectile(w, start, launchDir.multiplyScalar(21), { target, boost: 0.75 });
    });
  } else if (w.id === 'icbm') {
    rig.anim = { kind: 'icbm', t: 0 };
    G.fireLockUntil = G.time + 2.2;
    const start = aimOffset(-3.4, 7.6, 0);
    const exhaustDir = aimForward().multiplyScalar(0.25); exhaustDir.y = 1;
    const dustPos = aimOffset(-3.4, 1.4, 0);
    launch(1.25, () => {
      if (rig.parts.missile) rig.parts.missile.visible = false;
      if (rig.parts.engine) rig.parts.engine.visible = false;
      G.vfx.muzzle(start.clone().setY(1.2), exhaustDir.normalize(), 3.4);
      G.vfx.dustBurst(dustPos, 3.2);
      sfx.launch('icbm');
      G.shake = Math.min(2.6, G.shake + 1.1);
      spawnProjectile(w, start, vel.clone().multiplyScalar(0.6), { boost: 2.2 });
    });
  } else {
    // cannon / mortar / howitzer: instant + recoil
    rig.recoil = w.id === 'howitzer' ? 0.42 : 0.3;
    G.fireLockUntil = G.time + 0.6;
    G.vfx.muzzle(mPos, dir, w.id === 'howitzer' ? 1.7 : 1.25);
    sfx.launch(w.proj);
    spawnProjectile(w, mPos, vel);
  }
  return true;
}

function updateWeaponAnims(dt) {
  WEAPONS.forEach((w, i) => {
    const rig = G.weaponRigs[i];
    if (!rig) return; // rigs not built yet (menu-first boot)
    if (rig.recoil > 0) rig.recoil = Math.max(0, rig.recoil - dt * 1.9);
    if (!rig.anim) return;
    const a = rig.anim;
    a.t += dt;
    const p = rig.parts;
    if (a.kind === 'catapult' && p.arm) {
      const k = Math.min(1, a.t / 0.3);
      const ease = k * k;
      const ang = lerp(-2.45, 0.95, ease);
      p.arm.rotation.z = ang;
      if (p.stone && p.stone.visible) p.stone.rotation.z = ang;
      if (a.t > 1.15) { rig.anim = null; setWeaponPose(i); }
    } else if (a.kind === 'trebuchet' && p.arm) {
      const k = Math.min(1, a.t / 0.55);
      const ease = k * k * (3 - 2 * k);
      const ang = lerp(-0.52, 2.25, ease);
      p.arm.rotation.z = ang;
      if (p.counterweight) p.counterweight.rotation.z = lerp(0.45, -2.0, ease);
      if (p.stone && p.stone.visible) p.stone.rotation.z = ang;
      if (a.t > 1.5) { rig.anim = null; setWeaponPose(i); }
    } else if (a.kind === 'cruise') {
      if (a.t > 0.9) { rig.anim = null; setWeaponPose(i); }
    } else if (a.kind === 'icbm' && p.missile) {
      const k = Math.min(1, a.t / 1.2);
      const ease = k * k * (3 - 2 * k);
      const ang = lerp(0.16, 1.42, ease);
      p.missile.rotation.z = ang;
      p.missile.position.set(lerp(-0.7, -3.4, ease), lerp(3.15, 7.6, ease), 0);
      if (p.engine) {
        p.engine.rotation.z = ang;
        p.engine.position.copy(p.missile.position);
      }
      if (a.t > 2.6) { rig.anim = null; setWeaponPose(i); }
    }
  });
  setWeaponPose(G.weaponIdx);
}

// ---------------------------------------------------------------- HUD / UI
let popupTimer = null;
function popup(text, ms = 1700) {
  const el = $('popup');
  el.textContent = text;
  el.style.opacity = '1';
  clearTimeout(popupTimer);
  popupTimer = setTimeout(() => { el.style.opacity = '0'; }, ms);
}

function updateHud() {
  const level = LEVELS[G.levelIdx];
  $('level-name').textContent = `Level ${G.levelIdx + 1} · ${level.name}`;
  $('score-line').textContent = `Score ${G.score.toLocaleString()}`;
  const pct = destructionPct();
  $('dest-fill').style.width = `${clamp(pct, 0, 100)}%`;
  $('dest-target').style.left = `${level.target}%`;
  $('dest-pct').textContent = `${pct < 10 ? pct.toFixed(1) : pct.toFixed(0)}% / ${level.target}%`;
  $('shots-line').textContent = `🎯 ${G.shotsLeft} shot${G.shotsLeft === 1 ? '' : 's'} left`;
  const w = G.wind;
  $('wind-line').textContent = Math.abs(w) < 0.6
    ? 'Wind calm'
    : `Wind ${w > 0 ? '→' : '←'} ${Math.abs(w).toFixed(1)} m/s`;
  $('fire-btn').disabled = !G.playing || G.levelOver || G.shotsLeft <= 0;
}

function buildWeaponBar() {
  const bar = $('weapon-bar');
  bar.innerHTML = '';
  WEAPONS.forEach((w, i) => {
    const btn = document.createElement('button');
    btn.className = 'weapon-btn' + (i === G.weaponIdx ? ' sel' : '') + (i >= G.unlockedWeapons ? ' locked' : '');
    btn.innerHTML = `<span class="wname">${i >= G.unlockedWeapons ? '🔒 ' : ''}${w.name}</span><span class="wera">${w.era}</span>`;
    btn.onclick = () => { sfx.click(); selectWeapon(i); };
    bar.appendChild(btn);
  });
}

function selectWeapon(i) {
  if (i >= G.unlockedWeapons) {
    popup(`🔒 ${WEAPONS[i].name} unlocks by completing Level ${UNLOCK_AFTER_LEVEL.findIndex((u) => u > i) + 1}`);
    return;
  }
  if (i !== G.weaponIdx) {
    G.aimByWeapon[G.weaponIdx] = { angle: G.angle, power: G.power, azimuth: G.azimuth };
  }
  G.weaponIdx = i;
  const w = WEAPONS[i];
  G.angle = clamp(G.aimByWeapon[i].angle, w.angle[0], w.angle[1]);
  G.power = G.aimByWeapon[i].power;
  G.azimuth = clamp(G.aimByWeapon[i].azimuth || 0, -AZIMUTH_MAX, AZIMUTH_MAX);
  G.weaponRigs.forEach((rig, j) => { rig.group.visible = j === i; });
  const angleEl = $('angle');
  angleEl.min = w.angle[0]; angleEl.max = w.angle[1]; angleEl.value = G.angle;
  $('power').value = G.power;
  $('azimuth').value = G.azimuth;
  $('weapon-title').textContent = `${w.name} · ${w.era}`;
  $('weapon-desc').textContent = w.desc;
  syncAimOutputs();
  setWeaponPose(i);
  updatePreview();
  buildWeaponBar();
}

function syncAimOutputs() {
  $('angle-out').textContent = `${Math.round(G.angle)}°`;
  $('power-out').textContent = `${Math.round(G.power)}%`;
  const az = Math.round(G.azimuth);
  $('azimuth-out').textContent = az === 0 ? '0°' : `${Math.abs(az)}° ${az > 0 ? 'R' : 'L'}`;
}

function setAim(angle, power, azimuth = G.azimuth) {
  const w = WEAPONS[G.weaponIdx];
  G.angle = clamp(angle, w.angle[0], w.angle[1]);
  G.power = clamp(power, 10, 100);
  G.azimuth = clamp(azimuth, -AZIMUTH_MAX, AZIMUTH_MAX);
  if (Math.abs(G.azimuth) < 0.6) G.azimuth = 0; // centre detent
  $('angle').value = G.angle;
  $('power').value = G.power;
  $('azimuth').value = G.azimuth;
  syncAimOutputs();
  setWeaponPose(G.weaponIdx);
  updatePreview();
}

// trajectory preview dots + target ring
let previewPoints = null, previewRing = null;
function buildPreview() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(96 * 3), 3));
  previewPoints = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xffc94d, size: 0.85, sizeAttenuation: true, transparent: true,
    opacity: 0.9, depthWrite: false,
  }));
  previewPoints.frustumCulled = false;
  G.scene.add(previewPoints);
  previewRing = new THREE.Mesh(
    new THREE.RingGeometry(1.5, 1.95, 36),
    new THREE.MeshBasicMaterial({
      color: 0xffc94d, transparent: true, opacity: 0.85,
      side: THREE.DoubleSide, depthWrite: false,
    }),
  );
  previewRing.rotation.x = -Math.PI / 2;
  G.scene.add(previewRing);
}

function updatePreview() {
  if (!previewPoints) return;
  const w = WEAPONS[G.weaponIdx];
  const pts = trajectoryPoints(w);
  const attr = previewPoints.geometry.getAttribute('position');
  const stride = Math.max(1, Math.floor(pts.length / 44));
  let n = 0;
  for (let i = 0; i < pts.length && n < 96; i += stride) {
    attr.setXYZ(n++, pts[i].x, pts[i].y, pts[i].z);
  }
  previewPoints.geometry.setDrawRange(0, n);
  attr.needsUpdate = true;
  const last = pts[pts.length - 1];
  previewRing.position.set(last.x, 0.18, last.z);
  G.aimTarget = { x: +last.x.toFixed(1), z: +last.z.toFixed(1) };
  // Ease the camera toward the flank being aimed at so the weapon and the
  // landing ring both stay readable at extreme traverse.
  G.aimCamZ = clamp(last.z * 0.45, -17, 17);
  const show = G.playing && !G.levelOver;
  previewPoints.visible = show;
  previewRing.visible = show;
}

// ---------------------------------------------------------------- level flow
function frameCameraForLevel() {
  const level = LEVELS[G.levelIdx];
  G.camTarget.set(level.dist * 0.60, 8, 0);
  const aspect = innerWidth / Math.max(1, innerHeight);
  const vfov = G.camera.fov * DEG;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
  const widthNeeded = level.dist + 98;
  G.camDist = clamp((widthNeeded / 2) / Math.tan(hfov / 2), 62, 470);
  G.camYaw = 0.15; G.camPitch = 0.25;
  if (G.sun) {
    const sp = BIOMES[level.biome].sunPos;
    G.sun.position.set(level.dist * 0.55 + sp[0], sp[1], sp[2]);
    G.sun.target.position.set(level.dist * 0.55, 0, 0);
  }
}

function startLevel(idx) {
  if (!G.ready) { popup('Still loading the arsenal…'); return; }
  G.levelIdx = idx;
  const level = LEVELS[idx];
  clearCity();
  buildLandscape(level);
  buildCity(level);
  const rng = mulberry32(level.seed * 7 + 13);
  G.wind = (rng() * 2 - 1) * level.wind;
  G.windTarget = G.wind;
  G.gustAt = 0;
  G.shotsLeft = level.shots;
  G.score = 0;
  G.lastExplosion = null;
  G.playing = true;
  G.levelOver = false;
  G.endTimer = null;
  G.contactGraceUntil = G.time + 1.6;
  G.shake = 0;
  frameCameraForLevel();
  G.vfx.startAmbientKind(BIOMES[level.biome].ambient,
    new THREE.Vector3(level.dist * 0.55, 7, level.biome === 'coast' ? 18 : 0), 88);
  $('menu-overlay').classList.add('hidden');
  $('result-overlay').classList.add('hidden');
  selectWeapon(Math.min(G.weaponIdx, G.unlockedWeapons - 1));
  updateHud();
  updatePreview();
  popup(`Level ${idx + 1} · ${level.name} — destroy ${level.target}%`, 2100);
}

function checkLevelEndSoon() {
  if (!G.playing || G.levelOver) return;
  const level = LEVELS[G.levelIdx];
  if (destructionPct() >= level.target) {
    if (!G.endTimer) G.endTimer = { at: G.time + 1.7, win: true };
  } else if (G.shotsLeft <= 0 && G.projectiles.length === 0 && G.pendingLaunches.length === 0) {
    if (!G.endTimer) G.endTimer = { at: G.time + 2.4, win: false };
  }
}

function endLevel(win) {
  G.levelOver = true;
  G.playing = false;
  const level = LEVELS[G.levelIdx];
  const pct = destructionPct();
  let stars = 0;
  if (win) {
    stars = 1 + (pct >= level.target + 13 ? 1 : 0) + (pct >= level.target + 24 ? 1 : 0);
    G.score += G.shotsLeft * 150;
    G.stars[G.levelIdx] = Math.max(G.stars[G.levelIdx] || 0, stars);
    G.best[G.levelIdx] = Math.max(G.best[G.levelIdx] || 0, G.score);
    G.unlockedLevel = Math.max(G.unlockedLevel, Math.min(LEVELS.length - 1, G.levelIdx + 1));
    const before = G.unlockedWeapons;
    G.unlockedWeapons = Math.max(G.unlockedWeapons, UNLOCK_AFTER_LEVEL[G.levelIdx]);
    if (G.unlockedWeapons > before) {
      const names = WEAPONS.slice(before, G.unlockedWeapons).map((w) => w.name).join(' + ');
      setTimeout(() => popup(`🔓 Unlocked: ${names}!`, 2600), 600);
    }
    save({
      unlockedWeapons: G.unlockedWeapons, unlockedLevel: G.unlockedLevel,
      stars: G.stars, best: G.best,
    });
  }
  sfx.jingle(win);
  $('result-title').textContent = win
    ? (G.levelIdx === LEVELS.length - 1 ? '🏆 Capital Flattened!' : 'Level Complete!')
    : 'Out of Shots';
  $('result-stars').textContent = win ? '★'.repeat(stars) + '☆'.repeat(3 - stars) : '☆☆☆';
  $('result-lines').innerHTML =
    `Destruction <b>${pct.toFixed(1)}%</b> (target ${level.target}%)<br/>` +
    `Score <b>${G.score.toLocaleString()}</b>` +
    (win ? `<br/>Unused-shot bonus +${G.shotsLeft * 150}` : `<br/>Tip: aim for slabs and landmarks — collapses chain.`);
  $('result-next').style.display = win && G.levelIdx < LEVELS.length - 1 ? '' : 'none';
  $('result-overlay').classList.remove('hidden');
  buildWeaponBar();
  updateHud();
  updatePreview();
}

function buildLevelCards() {
  const wrap = $('level-cards');
  wrap.innerHTML = '';
  LEVELS.forEach((level, i) => {
    const locked = i > G.unlockedLevel || !G.ready;
    const card = document.createElement('button');
    card.className = 'level-card' + (locked ? ' locked' : '');
    card.disabled = locked;
    const stars = G.stars[i] || 0;
    const unlockNames = WEAPONS.slice(
      i === 0 ? 1 : UNLOCK_AFTER_LEVEL[i - 1], UNLOCK_AFTER_LEVEL[i],
    ).map((w) => w.name).join(' + ');
    card.innerHTML =
      `<div class="lname">${locked ? '🔒 ' : ''}${i + 1}. ${level.name}</div>` +
      `<div class="ldesc">${level.desc}<br/>Range ${level.dist}m · ${level.shots} shots · target ${level.target}%</div>` +
      `<div class="lstars">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</div>` +
      (unlockNames ? `<div class="lunlock">Win unlocks: ${unlockNames}</div>` : '');
    card.onclick = () => { if (!locked) { sfx.click(); startLevel(i); } };
    wrap.appendChild(card);
  });
}

function showMenu() {
  G.playing = false;
  buildLevelCards();
  $('result-overlay').classList.add('hidden');
  $('menu-overlay').classList.remove('hidden');
  updateHud();
  updatePreview();
}

// ---------------------------------------------------------------- input
function bindInput() {
  const canvas = G.renderer.domElement;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  const pointers = new Map();
  let dragStart = null, pinchDist = 0;
  canvas.addEventListener('pointerdown', (e) => {
    sfx.ensure();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
    if (pointers.size === 1) {
      dragStart = {
        x: e.clientX, y: e.clientY, angle: G.angle, power: G.power, azimuth: G.azimuth,
        yaw: G.camYaw, pitch: G.camPitch, orbit: e.button === 2 || e.button === 1,
      };
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      dragStart = null;
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist > 0) G.camDist = clamp(G.camDist * (pinchDist / d), 34, 240);
      pinchDist = d;
      return;
    }
    if (!dragStart) return;
    const dx = e.clientX - dragStart.x, dy = e.clientY - dragStart.y;
    if (dragStart.orbit) {
      G.camYaw = clamp(dragStart.yaw - dx * 0.005, -1.15, 1.15);
      G.camPitch = clamp(dragStart.pitch + dy * 0.004, 0.06, 1.15);
    } else if (G.playing) {
      // Drag ↕ = elevation, drag ↔ = direction (traverse across the city).
      setAim(dragStart.angle - dy * 0.14, G.power, dragStart.azimuth + dx * 0.1);
    }
  });
  const release = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 0) dragStart = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    G.camDist = clamp(G.camDist * (e.deltaY > 0 ? 1.09 : 0.92), 34, 240);
  }, { passive: false });

  $('angle').addEventListener('input', (e) => setAim(parseFloat(e.target.value), G.power));
  $('power').addEventListener('input', (e) => setAim(G.angle, parseFloat(e.target.value)));
  $('azimuth').addEventListener('input', (e) => setAim(G.angle, G.power, parseFloat(e.target.value)));
  $('fire-btn').addEventListener('click', () => { sfx.ensure(); fire(); });
  $('menu-btn').addEventListener('click', () => { sfx.click(); showMenu(); });
  $('mute-btn').addEventListener('click', (e) => {
    G.muted = !G.muted;
    sfx.ensure(); sfx.setMuted(G.muted);
    e.currentTarget.textContent = G.muted ? '🔇' : '🔊';
  });
  $('follow-btn').addEventListener('click', (e) => {
    G.followCam = !G.followCam;
    e.currentTarget.classList.toggle('on', G.followCam);
  });
  $('quality-btn').addEventListener('click', (e) => {
    G.quality = 'manual';
    G.fxOn = !G.fxOn;
    if (G.fxOn) ensureComposer();
    e.currentTarget.classList.toggle('on', G.fxOn);
    popup(G.fxOn ? '✨ Bloom FX on' : 'Bloom FX off (performance)');
  });
  $('quality-btn').classList.toggle('on', G.fxOn);
  $('result-menu').addEventListener('click', () => { sfx.click(); showMenu(); });
  $('result-retry').addEventListener('click', () => { sfx.click(); startLevel(G.levelIdx); });
  $('result-next').addEventListener('click', () => {
    sfx.click();
    startLevel(Math.min(LEVELS.length - 1, G.levelIdx + 1));
  });

  addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 5 : 1; // Shift = coarse traverse/elevation
    if (e.code === 'Space') { e.preventDefault(); sfx.ensure(); fire(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAim(G.angle + step, G.power); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAim(G.angle - step, G.power); }
    else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      e.preventDefault(); setAim(G.angle, G.power, G.azimuth + step);
    } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      e.preventDefault(); setAim(G.angle, G.power, G.azimuth - step);
    } else if (e.key === 'w' || e.key === 'W') setAim(G.angle, G.power + 2);
    else if (e.key === 's' || e.key === 'S') setAim(G.angle, G.power - 2);
    else if (/^[1-8]$/.test(e.key)) selectWeapon(parseInt(e.key, 10) - 1);
  });
  addEventListener('resize', onResize);
}

function onResize() {
  const w = innerWidth, h = innerHeight;
  G.camera.aspect = w / h;
  G.camera.updateProjectionMatrix();
  G.renderer.setSize(w, h);
  if (G.composer) G.composer.setSize(w, h);
}

// ---------------------------------------------------------------- physics step
let physAcc = 0;
function stepPhysics(dt) {
  physAcc += dt;
  const step = 1 / 60;
  let n = 0;
  while (physAcc >= step && n < 6) {
    G.world.timestep = step;
    G.world.step(G.eventQueue);
    physAcc -= step;
    n++;
    if (G.time > G.contactGraceUntil) {
      G.eventQueue.drainContactForceEvents((event) => {
        const force = event.totalForceMagnitude();
        if (force < 5600) return;
        const dmg = clamp((force - 5600) / 620, 0, 58);
        for (const handle of [event.collider1(), event.collider2()]) {
          const piece = G.colliderMap.get(handle);
          if (!piece || piece.destroyed) continue;
          makeDynamic(piece);
          if (G.time < piece.contactCooldownUntil) continue;
          piece.contactCooldownUntil = G.time + 0.3;
          const t = piece.body.translation();
          applyDamage(piece, dmg, new THREE.Vector3(t.x, t.y, t.z));
        }
      });
    } else {
      G.eventQueue.drainContactForceEvents(() => {});
    }
  }
  if (physAcc > step * 6) physAcc = 0;
}

function syncBodies() {
  for (const p of G.pieces) {
    if (p.destroyed || !p.dynamic || p.body.isSleeping()) continue;
    const t = p.body.translation(), r = p.body.rotation();
    p.mesh.position.set(t.x, t.y, t.z);
    p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
  }
  for (let i = G.debris.length - 1; i >= 0; i--) {
    const d = G.debris[i];
    const age = G.time - d.born;
    if (age > 4.6) {
      G.world.removeRigidBody(d.body);
      G.scene.remove(d.mesh);
      G.debris.splice(i, 1);
      continue;
    }
    if (!d.body.isSleeping()) {
      const t = d.body.translation(), r = d.body.rotation();
      d.mesh.position.set(t.x, t.y, t.z);
      d.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
    if (age > 3.8) d.mesh.scale.multiplyScalar(0.94);
  }
  for (let i = G.scorches.length - 1; i >= 0; i--) {
    const s = G.scorches[i];
    const age = G.time - s.born;
    if (age > 26) {
      s.mesh.material.opacity = Math.max(0, 0.55 * (1 - (age - 26) / 6));
      if (age > 32) {
        G.scene.remove(s.mesh); s.mesh.material.dispose();
        G.scorches.splice(i, 1);
      }
    }
  }
}

// ---------------------------------------------------------------- camera + loop
const _camPos = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();
function updateCamera(dt) {
  // Pan toward the aimed flank and pull back a touch at extreme traverse,
  // so weapon + landing ring stay in frame across the city's width.
  G.camTarget.z = lerp(G.camTarget.z, G.playing ? G.aimCamZ : 0, Math.min(1, dt * 2.2));
  let target = G.camTarget;
  let dist = G.camDist * (1 + (Math.abs(G.azimuth) / AZIMUTH_MAX) * 0.13);
  if (G.followCam && G.projectiles.length > 0) {
    target = G.projectiles[0].pos;
    dist = Math.min(G.camDist, 62);
  }
  _lookTarget.lerp(target, Math.min(1, dt * (G.followCam && G.projectiles.length ? 5.5 : 2.4)));
  const yaw = G.camYaw, pitch = G.camPitch;
  _camPos.set(
    _lookTarget.x - Math.sin(yaw) * Math.cos(pitch) * dist,
    _lookTarget.y + Math.sin(pitch) * dist,
    _lookTarget.z + Math.cos(yaw) * Math.cos(pitch) * dist,
  );
  if (G.shake > 0.003) {
    _camPos.x += (Math.random() - 0.5) * G.shake;
    _camPos.y += (Math.random() - 0.5) * G.shake * 0.8;
    _camPos.z += (Math.random() - 0.5) * G.shake;
    G.shake *= Math.pow(0.02, dt); // fast decay
  }
  G.camera.position.copy(_camPos);
  G.camera.lookAt(_lookTarget);
}

let lastT = performance.now();
let frameNo = 0;
function animate() {
  requestAnimationFrame(animate);
  frameNo++;
  if (G.renderer && frameNo % 2 === 0) G.renderer.shadowMap.needsUpdate = true;
  const now = performance.now();
  const rawDt = (now - lastT) / 1000;
  let dt = Math.min(0.1, rawDt);
  lastT = now;
  if (rawDt > 0) G.fpsEma = lerp(G.fpsEma, 1 / rawDt, 0.05);
  G.time += dt;

  // pending launches
  for (let i = G.pendingLaunches.length - 1; i >= 0; i--) {
    if (G.time >= G.pendingLaunches[i].at) {
      const { fn } = G.pendingLaunches.splice(i, 1)[0];
      fn();
    }
  }
  updateWeaponAnims(dt);
  updateProjectiles(dt);
  if (G.vfx) updateSystems(dt);
  if (G.world) stepPhysics(dt);
  syncBodies();
  if (G.vfx) G.vfx.update(dt);
  for (const c of G.clouds || []) {
    c.position.x += dt * (0.7 + G.wind * 0.22);
    if (c.position.x > 300) c.position.x = -130;
  }
  if (previewRing) {
    const s = 1 + Math.sin(G.time * 4.2) * 0.13;
    previewRing.scale.setScalar(s);
  }
  // level end timers
  if (G.endTimer && G.time >= G.endTimer.at && !G.levelOver) {
    const level = LEVELS[G.levelIdx];
    const winNow = destructionPct() >= level.target;
    G.endTimer = null;
    if (winNow) endLevel(true);
    else if (G.shotsLeft <= 0 && G.projectiles.length === 0) endLevel(false);
  }
  // auto quality: sustained low FPS drops bloom once
  if (G.quality === 'auto' && G.fxOn && G.playing) {
    if (G.fpsEma < 22) {
      G.lowFpsTime += dt;
      if (G.lowFpsTime > 4) {
        G.fxOn = false;
        $('quality-btn').classList.remove('on');
        popup('✨ FX auto-disabled for performance');
      }
    } else G.lowFpsTime = 0;
  }
  updateCamera(dt);
  if (G.chroma && G.chroma.offset) {
    const v = 0.00045 + G.chromaPulse * 0.0042;
    G.chroma.offset.set(v, v * 0.7);
  }
  G.chromaPulse *= Math.pow(0.015, dt);
  if (G.fxOn && G.composer) G.composer.render(dt);
  else G.renderer.render(G.scene, G.camera);
}

// ---------------------------------------------------------------- boot
async function boot() {
  G.colliderMap = new Map();
  // Phones/tablets start lean: no bloom, lower pixel ratio and shadows.
  // The ✨ FX button turns bloom back on; auto-quality still guards FPS.
  G.mobileLike = (window.matchMedia && matchMedia('(pointer: coarse)').matches)
    || innerWidth < 760;
  if (G.mobileLike) G.fxOn = false;
  splashStatus('Starting the renderer…', 'renderer');
  try {
    G.renderer = new THREE.WebGLRenderer({
      antialias: !G.mobileLike, powerPreference: 'high-performance',
    });
  } catch (err) {
    // Some WebViews refuse antialias/high-performance contexts; retry plain.
    try {
      G.renderer = new THREE.WebGLRenderer({ antialias: false });
    } catch {
      throw new Error('WebGL is not available in this browser, so the 3D game cannot start. Try a recent Chrome, Edge, Firefox or Safari.');
    }
  }
  G.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, G.mobileLike ? 1 : 1.2));
  G.renderer.setSize(innerWidth, innerHeight);
  G.renderer.shadowMap.enabled = true;
  // Shadow pass is the priciest draw on weak GPUs; refresh it every second
  // frame (moving shadows still read fine) instead of every frame.
  G.renderer.shadowMap.autoUpdate = false;
  G.renderer.shadowMap.needsUpdate = true;
  G.renderer.shadowMap.type = G.mobileLike ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  G.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  G.renderer.toneMappingExposure = 1.12;
  G.renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    const splash = $('splash');
    if (splash) splash.classList.remove('hidden');
    splashStatus('The graphics context was lost (the GPU ran out of memory). Reload to play again.', 'context-lost');
    const reload = $('splash-reload');
    if (reload) reload.hidden = false;
  });
  $('app').appendChild(G.renderer.domElement);
  firstFrameReady();

  G.scene = new THREE.Scene();
  G.camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 900);
  G.camera.position.set(-30, 34, 110);

  // Menu first: environment + level select paint and respond immediately,
  // while physics and models load behind it.
  // A long silent splash on a phone reads as "not working".
  buildEnvironment();
  buildLandscape(LEVELS[0]);
  buildPreview();
  frameCameraForLevel();
  buildWeaponBar();
  updateHud();
  bindInput();
  onPauseResume(() => {}, () => { lastT = performance.now(); });
  onAudioEnabledChange((enabled) => { if (!enabled) sfx.setMuted(true); else if (!G.muted) sfx.setMuted(false); });
  showMenu();
  animate();
  await nextFrame();
  $('splash').classList.add('hidden');
  splashStatus('Loading physics…', 'physics');

  const saved = await loadSave();
  if (saved) {
    G.unlockedWeapons = clamp(saved.unlockedWeapons || 1, 1, 8);
    G.unlockedLevel = clamp(saved.unlockedLevel || 0, 0, LEVELS.length - 1);
    G.stars = saved.stars || {};
    G.best = saved.best || {};
    buildWeaponBar();
    buildLevelCards();
  }

  await RAPIER.init();
  G.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  G.eventQueue = new RAPIER.EventQueue(true);
  const groundBody = G.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(95, -0.5, 0));
  G.world.createCollider(
    RAPIER.ColliderDesc.cuboid(300, 0.5, 190)
      .setFriction(0.95).setRestitution(0.05)
      .setCollisionGroups(groups(GROUP_GROUND, 0xffff)),
    groundBody,
  );
  await nextFrame();

  await loadModels();
  splashStatus('Building the arsenal…', 'city');
  await nextFrame();
  G.vfx = new VFX(G.scene);
  G.vfx.startAmbientKind(BIOMES[LEVELS[0].biome].ambient, new THREE.Vector3(32, 7, 0), 88);
  buildWeaponRigs();
  selectWeapon(Math.min(G.weaponIdx, G.unlockedWeapons - 1));
  if (G.fxOn) ensureComposer();

  G.ready = true;
  window.__bootStage = 'ready';
  const menuLoading = $('menu-loading');
  if (menuLoading) menuLoading.textContent = 'Tap a level to play';
  buildLevelCards();
  updateHud();
  gameReady();
}

// Bloom/vignette/chromatic composer, built only when FX is on so phones
// never pay its shader-compile cost at boot.
function ensureComposer() {
  if (G.composer || !G.renderer) return;
  G.composer = new EffectComposer(G.renderer);
  G.composer.addPass(new RenderPass(G.scene, G.camera));
  const bloom = new BloomEffect({
    intensity: 0.95, luminanceThreshold: 0.52, luminanceSmoothing: 0.22, mipmapBlur: true,
  });
  G.chroma = new ChromaticAberrationEffect({
    offset: new THREE.Vector2(0.00045, 0.0003), radialModulation: true, modulationOffset: 0.35,
  });
  const vignette = new VignetteEffect({ offset: 0.26, darkness: 0.52 });
  G.composer.addPass(new EffectPass(G.camera, bloom, G.chroma, vignette));
}

// Debug / playtest hooks (harmless in production).
window.__game = {
  get ready() { return G.ready; },
  fire(weaponIdx, angle, power, azimuth) {
    if (weaponIdx !== undefined) {
      G.unlockedWeapons = Math.max(G.unlockedWeapons, weaponIdx + 1);
      selectWeapon(weaponIdx);
    }
    if (angle !== undefined) setAim(angle, power ?? G.power, azimuth ?? G.azimuth);
    G.fireLockUntil = 0;
    return fire();
  },
  aim(angle, power, azimuth) { setAim(angle, power, azimuth ?? G.azimuth); },
  setWeapon(i) { G.unlockedWeapons = Math.max(G.unlockedWeapons, i + 1); selectWeapon(i); },
  gotoLevel(n) { G.unlockedLevel = Math.max(G.unlockedLevel, n); startLevel(n); },
  unlockAll() {
    G.unlockedWeapons = 8; G.unlockedLevel = LEVELS.length - 1;
    buildWeaponBar(); buildLevelCards();
  },
  piecePos(kind) {
    const p = G.pieces.find((x) => !x.destroyed && x.kind === kind);
    if (!p) return null;
    const t = p.body.translation();
    return { x: +t.x.toFixed(1), y: +t.y.toFixed(1), z: +t.z.toFixed(1) };
  },
  boomAt(x, y, z, r = 9, dmg = 160) {
    explode(new THREE.Vector3(x, y, z),
      { id: 'debug', blastR: r, blastDmg: dmg, impulse: 13, shake: 0.8, fire: true });
  },
  setQuality(q) {
    if (q === 'high') { G.quality = 'manual'; G.fxOn = true; }
    else if (q === 'low') { G.quality = 'manual'; G.fxOn = false; }
    else { G.quality = 'auto'; G.fxOn = true; G.lowFpsTime = 0; }
    $('quality-btn').classList.toggle('on', G.fxOn);
  },
  state() {
    // Alive pieces by city third (z), so playtests can prove a flank shot
    // damaged the flank it was aimed at.
    const thirds = { left: 0, centre: 0, right: 0 };
    for (const p of G.pieces) {
      if (p.destroyed) continue;
      const z = p.body.translation().z;
      if (z < -8) thirds.left++;
      else if (z > 8) thirds.right++;
      else thirds.centre++;
    }
    return {
      level: G.levelIdx, weapon: G.weaponIdx, angle: G.angle, power: G.power,
      azimuth: G.azimuth, aimTarget: G.aimTarget || null, thirds,
      wind: G.wind, shotsLeft: G.shotsLeft, score: G.score,
      destruction: destructionPct(), target: LEVELS[G.levelIdx].target,
      bodies: G.pieces.filter((p) => !p.destroyed).length,
      awake: G.pieces.filter((p) => !p.destroyed && p.dynamic && !p.body.isSleeping()).length,
      projectiles: G.projectiles.length, debris: G.debris.length,
      vehicles: G.pieces.filter((p) => !p.destroyed && (p.kind.startsWith('car_') || p.kind === 'bus')).length,
      drivers: G.drivers.length, pendingBooms: G.pendingBooms.length,
      burnZones: G.burnZones.length, biome: LEVELS[G.levelIdx].biome,
      playing: G.playing, levelOver: G.levelOver, fxOn: G.fxOn,
      fps: Math.round(G.fpsEma), lastExplosion: G.lastExplosion || null,
    };
  },
};

boot().catch((err) => {
  console.error('Boot failed:', err);
  window.__bootStage = 'failed';
  const splashEl = $('splash');
  if (splashEl) splashEl.classList.remove('hidden');
  splashStatus(`Failed to load: ${err.message}`, 'failed');
  const reload = $('splash-reload');
  if (reload) reload.hidden = false;
});
