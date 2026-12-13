// Pure-JS physics (cannon-es) behind the small Rapier-shaped API main.js uses.
//
// Why not Rapier: the demo Space's private rendering refuses WebAssembly
// compilation (its CSP has no wasm-unsafe-eval, same reason eval()/Function()
// are refused), so Rapier's WASM failed to start there with a splash error
// while passing in the audit sandbox. cannon-es is plain JS — no WASM, no
// eval, no runtime downloads — so the game starts in both places.
//
// Gameplay tuning is preserved: masses are density*volume as Rapier computed
// them, and contact-force events report impactVelocity * reducedMass / dt,
// matching Rapier's impulse-per-step force so the damage thresholds in
// main.js keep their meaning. Solver masses are scaled up (MASS_SCALE) only
// for cannon's contact stiffness; accelerations are unchanged.
import * as CANNON from 'cannon-es';

const MASS_SCALE = 50;
let nextHandle = 1;

class RigidBodyDesc {
  constructor(type) {
    this.type = type;
    this.translation = { x: 0, y: 0, z: 0 };
    this.rotation = null;
    this.linvel = null;
    this.angvel = null;
    this.linearDamping = 0;
    this.angularDamping = 0;
    this.canSleep = true;
  }
  static fixed() { return new RigidBodyDesc('fixed'); }
  static dynamic() { return new RigidBodyDesc('dynamic'); }
  setTranslation(x, y, z) { this.translation = { x, y, z }; return this; }
  setRotation(q) { this.rotation = q; return this; }
  setLinvel(x, y, z) { this.linvel = { x, y, z }; return this; }
  setAngvel(v) { this.angvel = v; return this; }
  setLinearDamping(d) { this.linearDamping = d; return this; }
  setAngularDamping(d) { this.angularDamping = d; return this; }
  setCanSleep(b) { this.canSleep = b; return this; }
}

class ColliderDesc {
  constructor(half) {
    this.half = half;
    this.density = 1;
    this.friction = 0.5;
    this.restitution = 0;
    this.groups = null;
    this.contactThreshold = null;
  }
  static cuboid(x, y, z) { return new ColliderDesc([x, y, z]); }
  setDensity(d) { this.density = d; return this; }
  setFriction(f) { this.friction = f; return this; }
  setRestitution(r) { this.restitution = r; return this; }
  setCollisionGroups(g) { this.groups = g; return this; }
  setActiveEvents() { return this; }
  setContactForceEventThreshold(t) { this.contactThreshold = t; return this; }
}

class Body {
  constructor(desc) {
    this.pendingMass = 1; // unscaled density*volume, set by createCollider
    this.collider = null;
    const c = new CANNON.Body({
      mass: 0,
      type: desc.type === 'fixed' ? CANNON.Body.STATIC : CANNON.Body.DYNAMIC,
      position: new CANNON.Vec3(desc.translation.x, desc.translation.y, desc.translation.z),
      linearDamping: desc.linearDamping,
      angularDamping: desc.angularDamping,
      allowSleep: desc.canSleep,
      sleepSpeedLimit: 0.45,
      sleepTimeLimit: 0.55,
    });
    if (desc.rotation) {
      c.quaternion.set(desc.rotation.x, desc.rotation.y, desc.rotation.z, desc.rotation.w);
    }
    if (desc.linvel) c.velocity.set(desc.linvel.x, desc.linvel.y, desc.linvel.z);
    if (desc.angvel) c.angularVelocity.set(desc.angvel.x, desc.angvel.y, desc.angvel.z);
    this.cannon = c;
  }
  translation() { return this.cannon.position; }
  rotation() { return this.cannon.quaternion; }
  linvel() { return this.cannon.velocity; }
  setLinvel(v, wake) {
    this.cannon.velocity.set(v.x, v.y, v.z);
    if (wake) this.cannon.wakeUp();
  }
  setAngvel(v, wake) {
    this.cannon.angularVelocity.set(v.x, v.y, v.z);
    if (wake) this.cannon.wakeUp();
  }
  setTranslation(v, wake) {
    this.cannon.position.set(v.x, v.y, v.z);
    this.cannon.aabbNeedsUpdate = true;
    if (wake) this.cannon.wakeUp();
  }
  setLinearDamping(d) { this.cannon.linearDamping = d; }
  setAngularDamping(d) { this.cannon.angularDamping = d; }
  setBodyType(type, wake) {
    if (type === 'dynamic' && this.cannon.type !== CANNON.Body.DYNAMIC) {
      this.cannon.type = CANNON.Body.DYNAMIC;
      this.cannon.mass = this.pendingMass * MASS_SCALE;
      this.cannon.updateMassProperties();
      this.cannon.aabbNeedsUpdate = true;
    }
    if (wake) this.cannon.wakeUp();
  }
  isSleeping() { return this.cannon.sleepState === CANNON.Body.SLEEPING; }
}

class EventQueue {
  constructor() { this.events = []; }
  drainContactForceEvents(cb) {
    const evs = this.events;
    this.events = [];
    for (const e of evs) cb(e);
  }
}

// Rotate vector by inverse quaternion (conjugate), plain math for raycasts.
function rotInv(q, x, y, z) {
  const qx = -q.x, qy = -q.y, qz = -q.z, qw = q.w;
  const ix = qw * x + qy * z - qz * y;
  const iy = qw * y + qz * x - qx * z;
  const iz = qw * z + qx * y - qy * x;
  const iw = -qx * x - qy * y - qz * z;
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
}

class World {
  constructor(gravity) {
    this.cannon = new CANNON.World({
      gravity: new CANNON.Vec3(gravity.x, gravity.y, gravity.z),
    });
    this.cannon.broadphase = new CANNON.SAPBroadphase(this.cannon);
    this.cannon.allowSleep = true;
    this.cannon.solver.iterations = 14;
    const cm = this.cannon.defaultContactMaterial;
    cm.friction = 0.85;
    cm.restitution = 0.05;
    cm.contactEquationStiffness = 5e6;
    cm.frictionEquationStiffness = 5e6;
    this.colliders = new Map();
    this.timestep = 1 / 60;
    this.queue = null;
  }

  createRigidBody(desc) {
    const body = new Body(desc);
    this.cannon.addBody(body.cannon);
    return body;
  }

  createCollider(desc, body) {
    const [hx, hy, hz] = desc.half;
    body.cannon.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
    const unscaledMass = desc.density * 8 * hx * hy * hz;
    body.pendingMass = unscaledMass;
    if (body.cannon.type === CANNON.Body.DYNAMIC) {
      body.cannon.mass = unscaledMass * MASS_SCALE;
      body.cannon.updateMassProperties();
    }
    const packed = desc.groups == null ? (0xffff << 16) | 0xffff : desc.groups;
    body.cannon.collisionFilterGroup = (packed >>> 16) & 0xffff;
    body.cannon.collisionFilterMask = packed & 0xffff;
    const collider = {
      handle: nextHandle++,
      userData: null,
      half: desc.half,
      membership: body.cannon.collisionFilterGroup,
      filter: body.cannon.collisionFilterMask,
      unscaledMass,
      body,
    };
    body.collider = collider;
    body.cannon.__collider = collider;
    this.colliders.set(collider.handle, collider);
    if (desc.contactThreshold != null) {
      body.cannon.addEventListener('collide', (e) => {
        if (!this.queue) return;
        const other = e.body.__collider;
        if (!other) return;
        const impactV = Math.abs(e.contact.getImpactVelocityAlongNormal());
        if (impactV < 0.5) return;
        const m1 = collider.unscaledMass;
        const mRed = other.body.cannon.type === CANNON.Body.STATIC
          ? m1
          : (m1 * other.unscaledMass) / (m1 + other.unscaledMass);
        const force = (impactV * mRed) / this.timestep;
        if (force < desc.contactThreshold) return;
        const h1 = collider.handle, h2 = other.handle;
        this.queue.events.push({
          totalForceMagnitude: () => force,
          collider1: () => h1,
          collider2: () => h2,
        });
      });
    }
    return collider;
  }

  removeRigidBody(body) {
    this.cannon.removeBody(body.cannon);
    if (body.collider) this.colliders.delete(body.collider.handle);
  }

  step(queue) {
    this.queue = queue;
    this.cannon.step(this.timestep);
    this.queue = null;
  }

  // Segment vs oriented boxes (projectile collision). Solid: an origin
  // inside a box reports timeOfImpact 0, as Rapier's solid ray did.
  castRay(ray, maxToi, _solid, _flags, packed) {
    const membership = (packed >>> 16) & 0xffff;
    const filter = packed & 0xffff;
    const o = ray.origin, d = ray.dir;
    let best = null;
    for (const c of this.colliders.values()) {
      if (!(filter & c.membership) || !(c.filter & membership)) continue;
      const p = c.body.cannon.position;
      const q = c.body.cannon.quaternion;
      const lo = rotInv(q, o.x - p.x, o.y - p.y, o.z - p.z);
      const ld = rotInv(q, d.x, d.y, d.z);
      let tmin = 0, tmax = maxToi, ok = true;
      for (let axis = 0; axis < 3; axis++) {
        const h = c.half[axis];
        if (Math.abs(ld[axis]) < 1e-9) {
          if (lo[axis] < -h || lo[axis] > h) { ok = false; break; }
        } else {
          let t1 = (-h - lo[axis]) / ld[axis];
          let t2 = (h - lo[axis]) / ld[axis];
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) { ok = false; break; }
        }
      }
      if (ok && (!best || tmin < best.timeOfImpact)) {
        best = { timeOfImpact: tmin, collider: c };
      }
    }
    return best;
  }
}

class Ray {
  constructor(origin, dir) { this.origin = origin; this.dir = dir; }
}

export default {
  init: async () => {},
  World,
  EventQueue,
  RigidBodyDesc,
  ColliderDesc,
  RigidBodyType: { Dynamic: 'dynamic', Fixed: 'fixed' },
  ActiveEvents: { CONTACT_FORCE_EVENTS: 1 },
  Ray,
};
