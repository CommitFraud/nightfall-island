// The grenade pouch: frag, molotov cocktail, acid gas. Each one is a short
// physics pass over the same world ray test the weapons use (terrain, trees,
// palisades, buildings), then the damage the item does once it is down - at
// the dead, never at the thrower. Nothing here can hurt the player: the
// pouch is for clearing a compound, not for clearing yourself.
import * as THREE from 'three';
import { GRENADES, rayWorld } from './weapons.js';
import { buildThrowable } from './gunmodels.js';

const GRAVITY = 9.8;
const THROW_SPEED = 15;   // metres per second out of the hand
const LIFT = 2.6;         // metres per second of upward lob
const MAX_FLIGHT = 5.5;   // seconds: past this it goes off where it settled
const MAX_BOUNCE = 3;     // a frag that has skipped this many times is done
// Shared directions for the particle emits: the pool copies what it is given,
// so one vector per shape is enough and a throw allocates nothing per frame.
const UP = new THREE.Vector3(0, 1.7, 0);
const UP_SLOW = new THREE.Vector3(0, 0.35, 0);

export class Throwables {
  constructor({ game, world, effects, audio, scene, camera }) {
    this.game = game;
    this.world = world;
    this.effects = effects;
    this.audio = audio;
    this.camera = camera;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.items = [];
    // Scratch point for the emit sources, so burning costs no allocations.
    this._src = new THREE.Vector3();
    // One display mesh per grenade type, built at startup: a throw clones it
    // (sharing geometry and materials), so the first grenade of a round cannot
    // pay for a shader compile the way a lazily built model would (see the
    // dormant list in main.js warmShaders).
    this.probes = Object.keys(GRENADES).map((id) => {
      const mesh = buildThrowable(id);
      mesh.visible = false;
      this.group.add(mesh);
      return { id, mesh };
    });
    // Fire wants a light: three warm point lights, handed to whichever molotov
    // is burning. Small on purpose - a bottle is a torch's worth of glow at
    // arm's length, not a campfire - and a steeper decay than the torch pool
    // so it does not bleach the paving it is sitting on.
    this.lights = [0, 0, 0].map(() => {
      const L = new THREE.PointLight(0xff8a3a, 0, 9, 1.6);
      L.castShadow = false;
      scene.add(L);
      return { L, t: -1, life: 1 };
    });
  }

  // Every run starts with the same pouch (weapons.js POUCH), and a grenade
  // that was never thrown leaves no mesh and no light behind.
  reset() {
    for (const it of this.items) this.group.remove(it.mesh);
    this.items = [];
    for (const f of this.lights) {
      f.L.intensity = 0;
      f.t = -1;
    }
  }

  // Thrown from the eye along the look vector with a fixed lob: the arc is
  // the thing you learn, not a per-throw power meter.
  throw(id) {
    const def = GRENADES[id];
    if (!def) return null;
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const pos = this.camera.getWorldPosition(new THREE.Vector3())
      .addScaledVector(dir, 0.45).add(new THREE.Vector3(0.14, -0.1, 0));
    const mesh = this.probes.find((p) => p.id === id).mesh.clone();
    mesh.position.copy(pos);
    this.group.add(mesh);
    const item = {
      id, def, mesh, pos,
      vel: dir.clone().multiplyScalar(THROW_SPEED).add(new THREE.Vector3(0, LIFT, 0)),
      spin: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 10),
      t: 0,
      // A frag is armed by its fuse; a bottle or a canister is armed by the
      // hit that breaks it open - so all three fly, and only the frag can
      // also give up on its own timer.
      fuse: def.fuse ?? 0,
      active: false,
      bounces: 0,
      light: null,
      nextDamage: 0,
      life: def.burn ?? 0
    };
    if (id === 'frag') this.audio.fuseBurn?.();
    else this.audio.grenadeOut?.();
    this.items.push(item);
    return item;
  }

  update(dt) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.t += dt;
      if (it.active) this.burnAndChoke(it, dt);
      else this.fly(it, dt);
      if (it.dead) {
        this.group.remove(it.mesh);
        this.items.splice(i, 1);
      }
    }
    this.updateLights(dt);
  }

  // --- in the air -------------------------------------------------------------
  // Marched in short hops so a fast throw cannot tunnel through a palisade
  // or pass straight through a zombie on the way. The height field is tested
  // directly: rayWorld marches in 0.8 m steps, too coarse for a hop this short.
  fly(it, dt) {
    if (it.id === 'frag') it.fuse = Math.max(0, it.fuse - dt);
    it.vel.y -= GRAVITY * dt;
    const steps = Math.max(1, Math.ceil(it.vel.length() * dt / 0.45));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      const len = it.vel.length() * h;
      const dir = it.vel.clone().normalize();
      const worldT = rayWorld(this.world, it.pos, dir, len + 0.05);
      const zh = this.game?.zombies?.raycast(it.pos, dir, Math.min(worldT, len));
      const next = it.pos.clone().addScaledVector(dir, len);
      const groundY = this.world.getHeight(next.x, next.z);
      // The first thing in the hop's path: a body, a wall, or the ground.
      let struck = '', travel = len;
      if (zh) { struck = 'body'; travel = Math.max(0.03, zh.dist); }
      else if (worldT < len) { struck = 'wall'; travel = worldT; }
      else if (next.y <= groundY) struck = 'ground';
      it.pos.copy(next).addScaledVector(dir, travel - len);
      if (struck === 'ground') it.pos.y = groundY + 0.05;
      this.tumble(it, h);
      if (!struck) continue;

      if (it.id === 'frag') {
        // Straight into a body is a kill shot: it goes off where it connected.
        if (zh) { this.detonate(it); return; }
        it.bounces++;
        // A bounced grenade keeps flying, flatter and slower each time; once
        // the fuse is out or it has skipped enough, it detonates in place.
        if (it.fuse <= 0 || it.bounces > MAX_BOUNCE) { this.detonate(it); return; }
        it.vel.multiplyScalar(0.4);
        it.vel.y = Math.abs(it.vel.y) * 0.75;
        this.audio.bounce?.();
        return;
      }
      // The bottle shatters, the canister cracks: this is the moment the item
      // becomes what it was always going to be.
      it.active = true;
      it.vel.set(0, 0, 0);
      if (it.id === 'molotov') {
        this.audio.glassBreak?.();
        this.effects.emit(it.pos, { count: 12, color: [0.4, 0.9, 0.8], speed: 2.4,
          dir: new THREE.Vector3(0, 1, 0), size: 0.03, life: 0.5, additive: true, gravity: 8, drag: 2 });
        this.takeLight(it);
        this.audio.fireBurn?.();
      } else {
        this.audio.gasHiss?.();
      }
      return;
    }
    // Out of patience: a frag goes off where it settled; a bottle or a
    // canister that somehow never struck anything is simply given up on -
    // it has no detonation to offer, only a wick and a valve.
    if (it.t > MAX_FLIGHT) {
      if (it.id === 'frag') this.detonate(it);
      else it.dead = true;
    }
  }

  // The casing tumbles: it is the spin, not the silhouette, that reads as a
  // thrown object in the air.
  tumble(it, h) {
    it.mesh.position.copy(it.pos);
    it.mesh.rotation.x += it.spin.x * h;
    it.mesh.rotation.y += it.spin.y * h;
    it.mesh.rotation.z += it.spin.z * h;
  }

  // A frag is decided by its fuse: it detonates on impact or when the burn
  // runs out, and either way the blast does the work. Blast damage tears
  // limbs through Game.explode, which already spares the thrower.
  detonate(it) {
    const p = it.pos.clone();
    p.y += 0.4;
    this.effects.explosion(p, it.def.radius);
    this.effects.dirt(p);
    this.audio.explosion?.(false);
    this.game?.explode(p, it.def.radius, it.def.damage, it.id);
    it.dead = true;
  }

  // A molotov burns until the rag is gone, acid gas hisses until the canister
  // is exhausted. Both damage on a timer, so a zombie standing in the fire or
  // the cloud gets worked over instead of erased in one frame.
  burnAndChoke(it, dt) {
    it.life -= dt;
    if (it.life <= 0) {
      it.dead = true;
      // the fire dies down instead of cutting out
      if (it.light) it.light.life = it.light.t + 0.7;
      return;
    }
    // Both sources start above the item rather than at its base: the height
    // field and the rendered terrain differ by a few centimetres, and a sprite
    // that begins under the paving is depth-rejected - which is how you end up
    // with a burning bottle that has no fire on it.
    const src = this._src.copy(it.pos);
    if (it.id === 'molotov') {
      src.y += 0.26;
      // Flame licks up from the neck, with a wisp of smoke above them. The
      // colours stay under 1.0 on purpose: these sprites stack a dozen deep,
      // and an additive pile that sums past 1.0 reads as a white hole in the
      // picture rather than as fire.
      this.effects.emit(src, { count: 3, color: [1.0, 0.36, 0.08], speed: 1.0, dir: UP,
        spread: 0.4, size: 0.15, life: 0.4, additive: true, gravity: -2.4, drag: 1.5 });
      this.effects.emit(src, { count: 1, color: [0.4, 0.4, 0.42], speed: 0.5, dir: UP,
        size: 0.28, life: 1.1, gravity: -1.1, drag: 2.2 });
    } else {
      // The cloud has to read from fifteen metres, so it is a bank of
      // overlapping soft puffs rather than a polite drizzle: four a frame,
      // each alive long enough that a dozen or more are up at once. The
      // particle pool is fixed, so this is where the budget went.
      src.y += 0.3;
      this.effects.emit(src, { count: 4, color: [0.5, 0.9, 0.28], speed: 1.1, dir: UP_SLOW,
        spread: 1.35, size: 0.9, life: 2.8, gravity: -0.3, drag: 1.9 });
    }
    it.nextDamage -= dt;
    if (it.nextDamage > 0) return;
    it.nextDamage = it.id === 'molotov' ? 0.5 : 1.05;
    const list = this.game?.zombies?.list;
    if (!list) return;
    for (const z of list) {
      if (z.state === 'dead') continue;
      const c = z.pos.clone();
      c.y += 1;
      const d = c.distanceTo(it.pos);
      if (d > it.def.radius) continue;
      // the gas thins toward the edge of the cloud; a burning bottle does not
      const falloff = it.id === 'gas' ? 1 - (d / it.def.radius) * 0.75 : 1;
      this.game.hitZombie(z, it.def.damage * falloff, 'body', c,
        c.clone().sub(it.pos).setY(Math.max(0.4, c.y - it.pos.y)).normalize(), it.id);
    }
  }

  // Take a free light, else recycle the one closest to finishing.
  takeLight(it) {
    let best = null, bestK = -Infinity;
    for (const f of this.lights) {
      if (f.t < 0) { best = f; break; }
      const k = f.t / f.life;
      if (k > bestK) { bestK = k; best = f; }
    }
    best.life = it.def.burn;
    best.t = 0;
    best.L.position.copy(it.pos).setY(it.pos.y + 0.18);
    it.light = best;
  }

  // The fire flickers on its own clock rather than a random value per frame:
  // a bottle breathes, it does not strobe.
  updateLights(dt) {
    for (const f of this.lights) {
      if (f.t < 0) continue;
      f.t += dt;
      const k = Math.min(1, f.t / f.life);
      if (k >= 1) {
        f.L.intensity = 0;
        f.t = -1;
        continue;
      }
      const wick = 0.85 + Math.sin(f.t * 11.5) * 0.1 + Math.sin(f.t * 27.3) * 0.06;
      // A bottle is a candle's worth of light at arm's length; the fade is
      // pow(...,1.6) so the fire dims early and dies gently instead of
      // hanging at half brightness until it vanishes.
      f.L.intensity = 4.5 * wick * Math.pow(1 - k, 1.6);
    }
  }
}
