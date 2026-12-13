// All particle VFX via three.quarks (pooled systems, no per-frame creation).
// Explosion rigs, muzzle smoke, projectile trails, debris dust, lingering
// fires, ICBM mushroom cloud + shockwave dust ring, ambient battlefield dust.
import * as THREE from 'three';
import { ParticleSystem, BatchedRenderer, RenderMode } from 'three.quarks';
import {
  ConstantValue, IntervalValue, ColorRange, Gradient, PiecewiseBezier, Bezier,
  ColorOverLife, SizeOverLife, SpeedOverLife, RotationOverLife, ApplyForce, Noise,
  SphereEmitter, ConeEmitter, PointEmitter, Vector3 as QV3, Vector4 as QV4,
} from 'quarks.core';

function softTexture(size = 128) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.65)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); return t;
}

function smokeTexture(size = 128) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 42; i++) {
    const a = rnd() * Math.PI * 2, r = rnd() * size * 0.3;
    const x = size / 2 + Math.cos(a) * r, y = size / 2 + Math.sin(a) * r;
    const rad = size * (0.12 + rnd() * 0.2);
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, 'rgba(255,255,255,0.16)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }
  return new THREE.CanvasTexture(c);
}

const curve = (a, b, c, d) => new PiecewiseBezier([[new Bezier(a, b, c, d), 0]]);
const grad = (colors, alphas) => new Gradient(
  colors.map(([r, g, b, t]) => [new QV3(r, g, b), t]),
  alphas,
);

export class VFX {
  constructor(scene) {
    this.scene = scene;
    this.batch = new BatchedRenderer();
    scene.add(this.batch);
    const soft = softTexture();
    const smoke = smokeTexture();
    this.matFire = new THREE.MeshBasicMaterial({
      map: soft, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.matSpark = new THREE.MeshBasicMaterial({
      map: soft, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.matSmoke = new THREE.MeshBasicMaterial({
      map: smoke, transparent: true, depthWrite: false,
    });
    this.matDust = new THREE.MeshBasicMaterial({
      map: smoke, transparent: true, depthWrite: false,
    });

    this.explosions = Array.from({ length: 8 }, () => this.makeExplosionRig());
    this.explosionIdx = 0;
    this.muzzles = Array.from({ length: 4 }, () => this.makeMuzzleRig());
    this.muzzleIdx = 0;
    this.dusts = Array.from({ length: 8 }, () => this.makeDustRig());
    this.dustIdx = 0;
    this.trails = Array.from({ length: 14 }, () => this.makeTrail());
    this.fires = Array.from({ length: 10 }, () => this.makeFire());
    this.splashes = Array.from({ length: 4 }, () => this.makeSplashRig());
    this.splashIdx = 0;
    this.sparkShowers = Array.from({ length: 6 }, () => this.makeSparkShower());
    this.sparkIdx = 0;
    this.mushroomRig = this.makeMushroom();
    this.ambient = null;
    this.rings = [];
    this.flash = new THREE.PointLight(0xffa040, 0, 90, 1.6);
    scene.add(this.flash);
    this.flashDecay = 0;
  }

  register(system) {
    this.batch.addSystem(system);
    this.scene.add(system.emitter);
    system.emitter.visible = true;
    return system;
  }

  burst(count) {
    return [{ time: 0, count: new ConstantValue(count), cycle: 1, interval: 0.01, probability: 1 }];
  }

  makeExplosionRig() {
    const fire = this.register(new ParticleSystem({
      duration: 1.2, looping: false, worldSpace: true,
      shape: new SphereEmitter({ radius: 0.6, thickness: 1 }),
      startLife: new IntervalValue(0.35, 0.75),
      startSpeed: new IntervalValue(4, 11),
      startSize: new IntervalValue(1.6, 3.2),
      startColor: new ColorRange(new QV4(1, 0.85, 0.45, 1), new QV4(1, 0.5, 0.12, 1)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(46),
      behaviors: [
        new ColorOverLife(grad(
          [[1, 0.9, 0.55, 0], [1, 0.45, 0.1, 0.45], [0.45, 0.12, 0.03, 1]],
          [[0, 0.95], [0.6, 0.75], [1, 0]],
        )),
        new SizeOverLife(curve(0.55, 1.5, 1.9, 2.3)),
        new SpeedOverLife(curve(1, 0.55, 0.25, 0.12)),
        new ApplyForce(new QV3(0, 1, 0), new ConstantValue(3.5)),
      ],
      material: this.matFire, renderMode: RenderMode.BillBoard,
    }));
    const sparks = this.register(new ParticleSystem({
      duration: 1.4, looping: false, worldSpace: true,
      shape: new SphereEmitter({ radius: 0.4, thickness: 1 }),
      startLife: new IntervalValue(0.4, 1.1),
      startSpeed: new IntervalValue(9, 26),
      startSize: new IntervalValue(0.14, 0.34),
      startColor: new ColorRange(new QV4(1, 0.8, 0.35, 1), new QV4(1, 0.45, 0.08, 1)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(72),
      behaviors: [
        new ColorOverLife(grad(
          [[1, 0.85, 0.4, 0], [1, 0.4, 0.06, 0.7], [0.3, 0.05, 0.02, 1]],
          [[0, 1], [0.8, 0.9], [1, 0]],
        )),
        new ApplyForce(new QV3(0, -1, 0), new ConstantValue(15)),
        new SpeedOverLife(curve(1, 0.8, 0.6, 0.5)),
      ],
      material: this.matSpark, renderMode: RenderMode.BillBoard,
    }));
    const smoke = this.register(new ParticleSystem({
      duration: 3.2, looping: false, worldSpace: true,
      shape: new SphereEmitter({ radius: 1.1, thickness: 1 }),
      startLife: new IntervalValue(1.6, 3.0),
      startSpeed: new IntervalValue(2.5, 6.5),
      startSize: new IntervalValue(2.2, 4.2),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ColorRange(new QV4(0.32, 0.3, 0.3, 0.55), new QV4(0.16, 0.15, 0.15, 0.5)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(28),
      behaviors: [
        new ColorOverLife(grad(
          [[0.35, 0.33, 0.33, 0], [0.22, 0.21, 0.21, 1]],
          [[0, 0.55], [0.7, 0.38], [1, 0]],
        )),
        new SizeOverLife(curve(0.6, 1.6, 2.4, 3.2)),
        new SpeedOverLife(curve(1, 0.5, 0.28, 0.18)),
        new ApplyForce(new QV3(0, 1, 0), new ConstantValue(2.2)),
        new RotationOverLife(new IntervalValue(-0.5, 0.5)),
      ],
      material: this.matSmoke, renderMode: RenderMode.BillBoard,
    }));
    const dirt = this.register(new ParticleSystem({
      duration: 1.6, looping: false, worldSpace: true,
      shape: new ConeEmitter({ radius: 0.7, angle: 0.55 }),
      startLife: new IntervalValue(0.55, 1.25),
      startSpeed: new IntervalValue(6, 15),
      startSize: new IntervalValue(0.35, 0.95),
      startColor: new ColorRange(new QV4(0.48, 0.38, 0.27, 0.95), new QV4(0.32, 0.25, 0.18, 0.9)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(52),
      behaviors: [
        new ColorOverLife(grad([[0.5, 0.4, 0.29, 0], [0.36, 0.29, 0.21, 1]], [[0, 0.95], [1, 0.15]])),
        new ApplyForce(new QV3(0, -1, 0), new ConstantValue(17)),
        new SizeOverLife(curve(1, 0.9, 0.75, 0.6)),
      ],
      material: this.matDust, renderMode: RenderMode.BillBoard,
    }));
    const embers = this.register(new ParticleSystem({
      duration: 2.4, looping: false, worldSpace: true,
      shape: new SphereEmitter({ radius: 1.0, thickness: 1 }),
      startLife: new IntervalValue(0.9, 2.1),
      startSpeed: new IntervalValue(1.5, 4.5),
      startSize: new IntervalValue(0.1, 0.26),
      startColor: new ColorRange(new QV4(1, 0.62, 0.18, 1), new QV4(1, 0.36, 0.05, 1)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(40),
      behaviors: [
        new ColorOverLife(grad([[1, 0.7, 0.25, 0], [0.85, 0.3, 0.04, 0.75], [0.3, 0.06, 0.02, 1]], [[0, 1], [0.85, 0.85], [1, 0]])),
        new ApplyForce(new QV3(0, 1, 0), new ConstantValue(2.6)),
        new Noise(new ConstantValue(0.8), new ConstantValue(1.8)),
      ],
      material: this.matSpark, renderMode: RenderMode.BillBoard,
    }));
    for (const s of [fire, sparks, smoke, dirt, embers]) s.stop();
    return { fire, sparks, smoke, dirt, embers };
  }

  explosion(pos, scale = 1, flashIntensity = 2600) {
    const rig = this.explosions[this.explosionIdx++ % this.explosions.length];
    for (const s of [rig.fire, rig.sparks, rig.smoke, rig.dirt, rig.embers]) {
      s.emitter.position.copy(pos);
      s.emitter.scale.setScalar(scale);
      s.restart();
    }
    // dirt fountain shoots up out of the crater
    rig.dirt.emitter.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0));
    this.flash.position.copy(pos).y += 2;
    this.flash.intensity = flashIntensity * scale;
    this.flashDecay = 14;
  }

  makeMuzzleRig() {
    const smoke = this.register(new ParticleSystem({
      duration: 1.6, looping: false, worldSpace: true,
      shape: new ConeEmitter({ radius: 0.25, angle: 0.32 }),
      startLife: new IntervalValue(0.7, 1.5),
      startSpeed: new IntervalValue(7, 14),
      startSize: new IntervalValue(0.7, 1.4),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ColorRange(new QV4(0.75, 0.73, 0.7, 0.5), new QV4(0.55, 0.53, 0.5, 0.45)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(22),
      behaviors: [
        new ColorOverLife(grad([[0.78, 0.76, 0.73, 0], [0.6, 0.58, 0.55, 1]], [[0, 0.5], [1, 0]])),
        new SizeOverLife(curve(0.5, 1.8, 2.8, 3.6)),
        new SpeedOverLife(curve(1, 0.4, 0.18, 0.1)),
        new ApplyForce(new QV3(0, 1, 0), new ConstantValue(1.4)),
      ],
      material: this.matSmoke, renderMode: RenderMode.BillBoard,
    }));
    const flashP = this.register(new ParticleSystem({
      duration: 0.3, looping: false, worldSpace: true,
      shape: new ConeEmitter({ radius: 0.18, angle: 0.5 }),
      startLife: new IntervalValue(0.08, 0.2),
      startSpeed: new IntervalValue(10, 20),
      startSize: new IntervalValue(0.9, 1.9),
      startColor: new ColorRange(new QV4(1, 0.85, 0.4, 1), new QV4(1, 0.55, 0.1, 1)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(16),
      behaviors: [
        new ColorOverLife(grad([[1, 0.9, 0.5, 0], [1, 0.4, 0.05, 1]], [[0, 1], [1, 0]])),
        new SizeOverLife(curve(1.2, 0.8, 0.4, 0.15)),
      ],
      material: this.matFire, renderMode: RenderMode.BillBoard,
    }));
    smoke.stop(); flashP.stop();
    return { smoke, flashP };
  }

  // dir: THREE.Vector3 firing direction. Cone emitter emits along +Z local.
  muzzle(pos, dir, scale = 1) {
    const rig = this.muzzles[this.muzzleIdx++ % this.muzzles.length];
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1), dir.clone().normalize(),
    );
    for (const s of [rig.smoke, rig.flashP]) {
      s.emitter.position.copy(pos);
      s.emitter.quaternion.copy(q);
      s.emitter.scale.setScalar(scale);
      s.restart();
    }
    this.flash.position.copy(pos);
    this.flash.intensity = 900 * scale;
    this.flashDecay = 20;
  }

  makeDustRig() {
    const dust = this.register(new ParticleSystem({
      duration: 2.2, looping: false, worldSpace: true,
      shape: new SphereEmitter({ radius: 0.8, thickness: 1 }),
      startLife: new IntervalValue(0.9, 2.0),
      startSpeed: new IntervalValue(1.5, 5),
      startSize: new IntervalValue(1.2, 2.6),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ColorRange(new QV4(0.72, 0.62, 0.5, 0.5), new QV4(0.55, 0.47, 0.38, 0.45)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(20),
      behaviors: [
        new ColorOverLife(grad([[0.74, 0.64, 0.52, 0], [0.6, 0.52, 0.42, 1]], [[0, 0.5], [1, 0]])),
        new SizeOverLife(curve(0.6, 1.7, 2.5, 3.1)),
        new SpeedOverLife(curve(1, 0.45, 0.25, 0.15)),
        new ApplyForce(new QV3(0, -1, 0), new ConstantValue(1.1)),
      ],
      material: this.matDust, renderMode: RenderMode.BillBoard,
    }));
    dust.stop();
    return dust;
  }

  dustBurst(pos, scale = 1) {
    const dust = this.dusts[this.dustIdx++ % this.dusts.length];
    dust.emitter.position.copy(pos);
    dust.emitter.scale.setScalar(scale);
    dust.restart();
  }

  makeTrail() {
    const smoke = this.register(new ParticleSystem({
      duration: 1, looping: true, worldSpace: true,
      shape: new SphereEmitter({ radius: 0.22, thickness: 1 }),
      startLife: new IntervalValue(0.7, 1.3),
      startSpeed: new IntervalValue(0.2, 0.9),
      startSize: new IntervalValue(0.55, 1.0),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ColorRange(new QV4(0.92, 0.92, 0.94, 0.5), new QV4(0.75, 0.75, 0.78, 0.45)),
      emissionOverTime: new ConstantValue(0),
      behaviors: [
        new ColorOverLife(grad([[0.95, 0.95, 0.97, 0], [0.8, 0.8, 0.83, 1]], [[0, 0.5], [1, 0]])),
        new SizeOverLife(curve(0.45, 1.5, 2.3, 3.0)),
        new ApplyForce(new QV3(0, 1, 0), new ConstantValue(0.7)),
      ],
      material: this.matSmoke, renderMode: RenderMode.BillBoard,
    }));
    const flame = this.register(new ParticleSystem({
      duration: 1, looping: true, worldSpace: true,
      shape: new SphereEmitter({ radius: 0.16, thickness: 1 }),
      startLife: new IntervalValue(0.12, 0.3),
      startSpeed: new IntervalValue(0.5, 2),
      startSize: new IntervalValue(0.7, 1.25),
      startColor: new ColorRange(new QV4(1, 0.8, 0.35, 1), new QV4(1, 0.45, 0.08, 1)),
      emissionOverTime: new ConstantValue(0),
      behaviors: [
        new ColorOverLife(grad([[1, 0.88, 0.45, 0], [1, 0.35, 0.04, 1]], [[0, 1], [1, 0]])),
        new SizeOverLife(curve(1.1, 0.75, 0.4, 0.12)),
      ],
      material: this.matFire, renderMode: RenderMode.BillBoard,
    }));
    smoke.stop(); flame.stop();
    return { smoke, flame, active: false };
  }

  // Returns a handle or null if pool exhausted. opts: {rate, flameRate, scale}
  trailStart(opts = {}) {
    const t = this.trails.find((x) => !x.active);
    if (!t) return null;
    t.active = true;
    const scale = opts.scale ?? 1;
    t.smoke.emitter.scale.setScalar(scale);
    t.flame.emitter.scale.setScalar(scale);
    t.smoke.emissionOverTime = new ConstantValue(opts.rate ?? 70);
    t.flame.emissionOverTime = new ConstantValue(opts.flameRate ?? 0);
    t.smoke.restart();
    if ((opts.flameRate ?? 0) > 0) t.flame.restart();
    return {
      move: (pos) => { t.smoke.emitter.position.copy(pos); t.flame.emitter.position.copy(pos); },
      stop: () => {
        t.smoke.emissionOverTime = new ConstantValue(0);
        t.flame.emissionOverTime = new ConstantValue(0);
        t.active = false;
      },
    };
  }

  makeFire() {
    const flame = this.register(new ParticleSystem({
      duration: 1, looping: true, worldSpace: true,
      shape: new SphereEmitter({ radius: 0.8, thickness: 1 }),
      startLife: new IntervalValue(0.4, 0.85),
      startSpeed: new IntervalValue(1.2, 2.6),
      startSize: new IntervalValue(0.9, 1.7),
      startColor: new ColorRange(new QV4(1, 0.72, 0.25, 0.95), new QV4(1, 0.4, 0.06, 0.9)),
      emissionOverTime: new ConstantValue(0),
      behaviors: [
        new ColorOverLife(grad(
          [[1, 0.8, 0.35, 0], [1, 0.38, 0.05, 0.65], [0.4, 0.08, 0.02, 1]],
          [[0, 0.95], [1, 0]],
        )),
        new SizeOverLife(curve(1, 0.85, 0.5, 0.18)),
        new ApplyForce(new QV3(0, 1, 0), new ConstantValue(3.2)),
        new Noise(new ConstantValue(0.6), new ConstantValue(1.4)),
      ],
      material: this.matFire, renderMode: RenderMode.BillBoard,
    }));
    const smoke = this.register(new ParticleSystem({
      duration: 1, looping: true, worldSpace: true,
      shape: new SphereEmitter({ radius: 0.7, thickness: 1 }),
      startLife: new IntervalValue(1.8, 3.2),
      startSpeed: new IntervalValue(1.4, 2.4),
      startSize: new IntervalValue(1.1, 2.0),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ColorRange(new QV4(0.2, 0.19, 0.19, 0.5), new QV4(0.12, 0.11, 0.11, 0.45)),
      emissionOverTime: new ConstantValue(0),
      behaviors: [
        new ColorOverLife(grad([[0.22, 0.21, 0.21, 0], [0.16, 0.15, 0.15, 1]], [[0, 0.5], [1, 0]])),
        new SizeOverLife(curve(0.55, 1.7, 2.6, 3.4)),
        new ApplyForce(new QV3(0, 1, 0), new ConstantValue(2.6)),
        new RotationOverLife(new IntervalValue(-0.4, 0.4)),
      ],
      material: this.matSmoke, renderMode: RenderMode.BillBoard,
    }));
    const embers = this.register(new ParticleSystem({
      duration: 1, looping: true, worldSpace: true,
      shape: new SphereEmitter({ radius: 0.7, thickness: 1 }),
      startLife: new IntervalValue(0.8, 1.9),
      startSpeed: new IntervalValue(1.0, 2.6),
      startSize: new IntervalValue(0.09, 0.22),
      startColor: new ColorRange(new QV4(1, 0.66, 0.2, 1), new QV4(1, 0.38, 0.05, 1)),
      emissionOverTime: new ConstantValue(0),
      behaviors: [
        new ColorOverLife(grad([[1, 0.72, 0.28, 0], [0.8, 0.28, 0.03, 1]], [[0, 1], [1, 0]])),
        new ApplyForce(new QV3(0, 1, 0), new ConstantValue(3.4)),
        new Noise(new ConstantValue(0.9), new ConstantValue(2.0)),
      ],
      material: this.matSpark, renderMode: RenderMode.BillBoard,
    }));
    flame.stop(); smoke.stop(); embers.stop();
    return { flame, smoke, embers, active: false, until: 0 };
  }

  fireStart(pos, scale = 1, seconds = 18) {
    const f = this.fires.find((x) => !x.active) || this.fires[0];
    f.active = true;
    f.until = performance.now() / 1000 + seconds;
    f.flame.emitter.position.copy(pos);
    f.smoke.emitter.position.copy(pos).y += 1.2 * scale;
    f.flame.emitter.scale.setScalar(scale);
    f.smoke.emitter.scale.setScalar(scale);
    f.flame.emissionOverTime = new ConstantValue(38);
    f.smoke.emissionOverTime = new ConstantValue(11);
    f.embers.emissionOverTime = new ConstantValue(16);
    f.embers.emitter.position.copy(pos);
    f.embers.emitter.scale.setScalar(scale);
    f.flame.restart(); f.smoke.restart(); f.embers.restart();
    return f;
  }

  stopAllFires() {
    for (const f of this.fires) {
      f.active = false;
      f.flame.emissionOverTime = new ConstantValue(0);
      f.smoke.emissionOverTime = new ConstantValue(0);
      f.embers.emissionOverTime = new ConstantValue(0);
    }
  }

  makeMushroom() {
    // Stem: dense rising smoke column.
    const stem = this.register(new ParticleSystem({
      duration: 7, looping: false, worldSpace: true,
      shape: new SphereEmitter({ radius: 2.4, thickness: 1 }),
      startLife: new IntervalValue(3.5, 6.5),
      startSpeed: new IntervalValue(3, 7),
      startSize: new IntervalValue(3.2, 5.6),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ColorRange(new QV4(0.55, 0.48, 0.42, 0.75), new QV4(0.35, 0.3, 0.27, 0.7)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(90), cycle: 1, interval: 0.01, probability: 1 },
        { time: 0.4, count: new ConstantValue(70), cycle: 1, interval: 0.01, probability: 1 },
        { time: 1.0, count: new ConstantValue(50), cycle: 1, interval: 0.01, probability: 1 },
      ],
      behaviors: [
        new ColorOverLife(grad(
          [[0.6, 0.5, 0.42, 0], [0.42, 0.38, 0.35, 0.5], [0.3, 0.28, 0.27, 1]],
          [[0, 0.8], [0.75, 0.62], [1, 0]],
        )),
        new SizeOverLife(curve(0.5, 1.5, 2.3, 3.0)),
        new ApplyForce(new QV3(0, 1, 0), new ConstantValue(7.5)),
        new SpeedOverLife(curve(1, 0.7, 0.5, 0.42)),
        new RotationOverLife(new IntervalValue(-0.35, 0.35)),
      ],
      material: this.matSmoke, renderMode: RenderMode.BillBoard,
    }));
    // Cap: billowing cloud that rises and spreads.
    const cap = this.register(new ParticleSystem({
      duration: 8, looping: false, worldSpace: true,
      shape: new SphereEmitter({ radius: 3.2, thickness: 1 }),
      startLife: new IntervalValue(4.5, 7.5),
      startSpeed: new IntervalValue(2, 5.5),
      startSize: new IntervalValue(4.2, 7.2),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ColorRange(new QV4(0.72, 0.62, 0.52, 0.8), new QV4(0.45, 0.4, 0.36, 0.75)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0.25, count: new ConstantValue(80), cycle: 1, interval: 0.01, probability: 1 },
        { time: 0.9, count: new ConstantValue(60), cycle: 1, interval: 0.01, probability: 1 },
      ],
      behaviors: [
        new ColorOverLife(grad(
          [[0.78, 0.66, 0.52, 0], [0.52, 0.47, 0.43, 0.55], [0.36, 0.34, 0.33, 1]],
          [[0, 0.85], [0.8, 0.66], [1, 0]],
        )),
        new SizeOverLife(curve(0.45, 1.6, 2.5, 3.3)),
        new ApplyForce(new QV3(0, 1, 0), new ConstantValue(6.2)),
        new SpeedOverLife(curve(1, 0.65, 0.45, 0.38)),
        new RotationOverLife(new IntervalValue(-0.3, 0.3)),
      ],
      material: this.matSmoke, renderMode: RenderMode.BillBoard,
    }));
    // Ground shockwave dust ring: fast horizontal sheet of dust.
    const ring = this.register(new ParticleSystem({
      duration: 2.6, looping: false, worldSpace: true,
      shape: new SphereEmitter({ radius: 1.6, thickness: 0.35 }),
      startLife: new IntervalValue(1.2, 2.4),
      startSpeed: new IntervalValue(16, 30),
      startSize: new IntervalValue(2.4, 4.4),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ColorRange(new QV4(0.74, 0.64, 0.5, 0.65), new QV4(0.56, 0.48, 0.39, 0.6)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(130),
      behaviors: [
        new ColorOverLife(grad([[0.76, 0.66, 0.52, 0], [0.62, 0.54, 0.44, 1]], [[0, 0.65], [1, 0]])),
        new SizeOverLife(curve(0.55, 1.8, 2.7, 3.5)),
        new SpeedOverLife(curve(1, 0.42, 0.2, 0.11)),
        new ApplyForce(new QV3(0, -1, 0), new ConstantValue(2.4)),
      ],
      material: this.matDust, renderMode: RenderMode.BillBoard,
    }));
    stem.stop(); cap.stop(); ring.stop();
    return { stem, cap, ring };
  }

  mushroom(pos, scale = 1) {
    const m = this.mushroomRig;
    m.stem.emitter.position.copy(pos);
    m.cap.emitter.position.copy(pos).y += 3.5 * scale;
    m.ring.emitter.position.copy(pos).y = Math.max(0.8, pos.y * 0.25);
    for (const s of [m.stem, m.cap, m.ring]) {
      s.emitter.scale.setScalar(scale);
      s.restart();
    }
  }

  // Expanding additive shockwave ring mesh (ground-hugging).
  shockwaveRing(pos, maxRadius = 34, seconds = 1.1) {
    const geo = new THREE.RingGeometry(0.86, 1.0, 64);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffd9a0, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, 0.35, pos.z);
    mesh.scale.setScalar(1);
    this.scene.add(mesh);
    this.rings.push({ mesh, t: 0, maxRadius, seconds });
  }

  // Water splash column for shots landing in river/sea/lake.
  makeSplashRig() {
    const column = this.register(new ParticleSystem({
      duration: 1.8, looping: false, worldSpace: true,
      shape: new ConeEmitter({ radius: 0.9, angle: 0.34 }),
      startLife: new IntervalValue(0.7, 1.5),
      startSpeed: new IntervalValue(9, 19),
      startSize: new IntervalValue(0.5, 1.3),
      startColor: new ColorRange(new QV4(0.85, 0.94, 1, 0.9), new QV4(0.55, 0.75, 0.92, 0.85)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(95),
      behaviors: [
        new ColorOverLife(grad([[0.88, 0.95, 1, 0], [0.6, 0.78, 0.94, 1]], [[0, 0.9], [1, 0]])),
        new ApplyForce(new QV3(0, -1, 0), new ConstantValue(16)),
        new SizeOverLife(curve(0.7, 1.15, 1.5, 1.9)),
      ],
      material: this.matDust, renderMode: RenderMode.BillBoard,
    }));
    const foam = this.register(new ParticleSystem({
      duration: 2.4, looping: false, worldSpace: true,
      shape: new SphereEmitter({ radius: 1.3, thickness: 0.5 }),
      startLife: new IntervalValue(1.1, 2.2),
      startSpeed: new IntervalValue(2.5, 6.5),
      startSize: new IntervalValue(0.8, 1.9),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ColorRange(new QV4(0.94, 0.97, 1, 0.65), new QV4(0.75, 0.86, 0.95, 0.55)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(42),
      behaviors: [
        new ColorOverLife(grad([[0.95, 0.98, 1, 0], [0.8, 0.88, 0.96, 1]], [[0, 0.65], [1, 0]])),
        new SizeOverLife(curve(0.6, 1.7, 2.6, 3.4)),
        new SpeedOverLife(curve(1, 0.45, 0.22, 0.12)),
        new ApplyForce(new QV3(0, -1, 0), new ConstantValue(2.2)),
      ],
      material: this.matSmoke, renderMode: RenderMode.BillBoard,
    }));
    column.stop(); foam.stop();
    return { column, foam };
  }

  splash(pos, scale = 1) {
    const rig = this.splashes[this.splashIdx++ % this.splashes.length];
    for (const s of [rig.column, rig.foam]) {
      s.emitter.position.set(pos.x, 0.5, pos.z);
      s.emitter.scale.setScalar(scale);
      s.restart();
    }
    rig.column.emitter.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0));
  }

  // Secondary spark shower (vehicle/fuel hits, collapsing steel).
  makeSparkShower() {
    const sparks = this.register(new ParticleSystem({
      duration: 1.1, looping: false, worldSpace: true,
      shape: new SphereEmitter({ radius: 0.5, thickness: 1 }),
      startLife: new IntervalValue(0.35, 0.95),
      startSpeed: new IntervalValue(5, 16),
      startSize: new IntervalValue(0.1, 0.26),
      startColor: new ColorRange(new QV4(1, 0.78, 0.32, 1), new QV4(1, 0.44, 0.07, 1)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: this.burst(46),
      behaviors: [
        new ColorOverLife(grad([[1, 0.84, 0.4, 0], [1, 0.38, 0.05, 0.75], [0.3, 0.05, 0.02, 1]], [[0, 1], [0.85, 0.9], [1, 0]])),
        new ApplyForce(new QV3(0, -1, 0), new ConstantValue(13)),
      ],
      material: this.matSpark, renderMode: RenderMode.BillBoard,
    }));
    sparks.stop();
    return sparks;
  }

  sparkShower(pos, scale = 1) {
    const sh = this.sparkShowers[this.sparkIdx++ % this.sparkShowers.length];
    sh.emitter.position.copy(pos);
    sh.emitter.scale.setScalar(scale);
    sh.restart();
  }

  // Per-biome ambient particles: pollen | rain | spray | snow | dust.
  startAmbientKind(kind, center, radius = 90) {
    if (this.ambient) { this.batch.deleteSystem(this.ambient); this.scene.remove(this.ambient.emitter); this.ambient = null; }
    const cfg = {
      pollen: { y: 6, r: radius, life: [7, 13], speed: [0.3, 1.1], size: [0.12, 0.3], rate: 42,
        c1: [0.85, 0.95, 0.55, 0.5], c2: [0.65, 0.85, 0.45, 0.4], force: [1, 0.12, 0], f: 0.5, noise: 0.8 },
      rain: { y: 30, r: radius * 0.85, life: [1.1, 1.7], speed: [1, 2.5], size: [0.07, 0.13], rate: 520,
        c1: [0.75, 0.85, 0.98, 0.55], c2: [0.6, 0.72, 0.9, 0.45], force: [0.22, -1, 0], f: 30, noise: 0 },
      spray: { y: 9, r: radius, life: [5, 10], speed: [0.6, 1.8], size: [0.16, 0.42], rate: 70,
        c1: [1, 1, 1, 0.6], c2: [0.85, 0.93, 1, 0.45], force: [0.6, 0.28, -0.4], f: 0.75, noise: 1.1 },
      snow: { y: 24, r: radius * 0.9, life: [6, 11], speed: [0.25, 0.8], size: [0.13, 0.3], rate: 210,
        c1: [1, 1, 1, 0.85], c2: [0.9, 0.94, 1, 0.7], force: [0.35, -1, 0], f: 1.55, noise: 1.3 },
      dust: { y: 7, r: radius, life: [6, 12], speed: [0.4, 1.4], size: [0.14, 0.4], rate: 26,
        c1: [1, 0.92, 0.78, 0.35], c2: [0.9, 0.82, 0.68, 0.25], force: [1, 0.06, 0], f: 0.55, noise: 0.7 },
    }[kind] || null;
    if (!cfg) return;
    const behaviors = [
      new ColorOverLife(grad(
        [[cfg.c1[0], cfg.c1[1], cfg.c1[2], 0], [cfg.c2[0], cfg.c2[1], cfg.c2[2], 1]],
        [[0, 0], [0.18, cfg.c1[3]], [0.82, cfg.c2[3]], [1, 0]])),
      new ApplyForce(new QV3(...cfg.force), new ConstantValue(cfg.f)),
    ];
    if (cfg.noise) behaviors.push(new Noise(new ConstantValue(0.3), new ConstantValue(cfg.noise)));
    this.ambient = this.register(new ParticleSystem({
      duration: 1, looping: true, worldSpace: true, prewarm: kind !== 'rain',
      shape: new SphereEmitter({ radius: cfg.r, thickness: 1 }),
      startLife: new IntervalValue(...cfg.life),
      startSpeed: new IntervalValue(...cfg.speed),
      startSize: new IntervalValue(...cfg.size),
      startColor: new ColorRange(new QV4(...cfg.c1), new QV4(...cfg.c2)),
      emissionOverTime: new ConstantValue(cfg.rate),
      behaviors,
      material: this.matSpark, renderMode: RenderMode.BillBoard,
    }));
    this.ambient.emitter.position.set(center.x, cfg.y, center.z);
    this.ambient.restart();
  }


  startAmbient(center, radius = 90) {
    if (this.ambient) { this.batch.deleteSystem(this.ambient); this.scene.remove(this.ambient.emitter); }
    this.ambient = this.register(new ParticleSystem({
      duration: 1, looping: true, worldSpace: true, prewarm: true,
      shape: new SphereEmitter({ radius, thickness: 1 }),
      startLife: new IntervalValue(6, 12),
      startSpeed: new IntervalValue(0.4, 1.4),
      startSize: new IntervalValue(0.14, 0.4),
      startColor: new ColorRange(new QV4(1, 0.92, 0.78, 0.35), new QV4(0.9, 0.82, 0.68, 0.25)),
      emissionOverTime: new ConstantValue(26),
      behaviors: [
        new ColorOverLife(grad([[1, 0.93, 0.8, 0], [0.92, 0.85, 0.72, 1]], [[0, 0], [0.25, 0.32], [0.8, 0.26], [1, 0]])),
        new ApplyForce(new QV3(1, 0.06, 0), new ConstantValue(0.55)),
        new Noise(new ConstantValue(0.25), new ConstantValue(0.7)),
      ],
      material: this.matSpark, renderMode: RenderMode.BillBoard,
    }));
    this.ambient.emitter.position.copy(center);
    this.ambient.restart();
  }

  clearAll() {
    for (const rig of this.explosions) { rig.fire.stop(); rig.sparks.stop(); rig.smoke.stop(); rig.dirt.stop(); rig.embers.stop(); }
    for (const sp of this.splashes) { sp.column.stop(); sp.foam.stop(); }
    for (const sh of this.sparkShowers) sh.stop();
    for (const rig of this.muzzles) { rig.smoke.stop(); rig.flashP.stop(); }
    for (const dust of this.dusts) dust.stop();
    for (const t of this.trails) { t.active = false; t.smoke.stop(); t.flame.stop(); }
    this.stopAllFires();
    this.mushroomRig.stem.stop(); this.mushroomRig.cap.stop(); this.mushroomRig.ring.stop();
    for (const r of this.rings) { r.t = r.seconds; r.mesh.visible = false; }
    this.flash.intensity = 0;
  }

  update(dt) {
    this.batch.update(dt);
    if (this.flash.intensity > 0) {
      this.flash.intensity = Math.max(0, this.flash.intensity - this.flash.intensity * this.flashDecay * dt);
    }
    const now = performance.now() / 1000;
    for (const f of this.fires) {
      if (f.active && now > f.until) {
        f.active = false;
        f.flame.emissionOverTime = new ConstantValue(0);
        f.smoke.emissionOverTime = new ConstantValue(0);
        f.embers.emissionOverTime = new ConstantValue(0);
      }
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const k = Math.min(1, r.t / r.seconds);
      const ease = 1 - Math.pow(1 - k, 2.4);
      r.mesh.scale.setScalar(1 + ease * r.maxRadius);
      r.mesh.material.opacity = 0.75 * (1 - k);
      if (k >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose(); r.mesh.material.dispose();
        this.rings.splice(i, 1);
      }
    }
  }
}
