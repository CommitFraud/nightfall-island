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
// The throw guide marches the same physics more coarsely than the flight does:
// 0.05 s samples over just over two seconds of flight is enough to say where
// the grenade lands, and each sample pays for a world ray test, so the march
// is throttled rather than run every frame.
const GUIDE_STEP = 0.05;
const GUIDE_SAMPLES = 44;
// Shared directions for the particle emits: the pool copies what it is given,
// so one vector per shape is enough and a throw allocates nothing per frame.
const UP = new THREE.Vector3(0, 1.7, 0);
const UP_SLOW = new THREE.Vector3(0, 0.35, 0);
// Where the hand releases: forward from the eye and slightly to the right,
// shared by the throw and by its preview so the guide cannot drift from the
// flight it predicts.
const RELEASE = new THREE.Vector3(0.14, -0.1, 0);
const THROW_LIFT = new THREE.Vector3(0, LIFT, 0);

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
    // dormant list in main.js warmShaders). The probe itself stays hidden;
    // a clone inherits visible=false, so the clone is switched on - without
    // that the casing never shows and only the blast is visible.
    this.probes = Object.keys(GRENADES).map((id) => {
      const mesh = buildThrowable(id);
      mesh.visible = false;
      this.group.add(mesh);
      return { id, mesh };
    });
    // A frag's fuse ember: one shared emissive bead (one geometry, one
    // material) that each thrown frag hangs on its own fuse cap. A bead rather
    // than a glow sprite: it reads at any angle while the casing tumbles, it
    // costs no canvas work, and its HDR value is what the bloom pass picks up
    // as a burning fuse in the dark.
    this.emberGeo = new THREE.SphereGeometry(0.013, 8, 6);
    this.emberMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.6, 0.8, 0.12), transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    // --- the throw guide ------------------------------------------------------
    // A dashed arc plus a landing ring, drawn while you sight a throw. The
    // buffers are preallocated and the draw range is moved instead of the
    // geometry rebuilt, so aiming costs no allocations.
    const line = new THREE.LineSegments(new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({
        color: new THREE.Color(1.5, 1.05, 0.45), transparent: true, opacity: 0.55,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
    this.guidePts = new Float32Array((GUIDE_SAMPLES - 1) * 2 * 3);
    line.geometry.setAttribute('position', new THREE.BufferAttribute(this.guidePts, 3));
    line.frustumCulled = false; // the arc is rewritten around the player
    line.visible = false;
    line.renderOrder = 6;
    scene.add(line);
    this.guide = line;
    // The landing mark: a thin ring outline rather than a filled disc. A
    // Line is skipped by the ambient occlusion pass (see three-SSAOPass.js),
    // so the guide cannot stamp a blocky AO patch onto the wall or paving it
    // marks, and an outline reads better over litter than a solid disc would.
    const ringPts = [];
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      ringPts.push(Math.cos(a), Math.sin(a), 0);
    }
    const ringGeo = new THREE.BufferGeometry();
    ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(ringPts, 3));
    this.guideRing = new THREE.LineLoop(ringGeo,
      new THREE.LineBasicMaterial({
        color: new THREE.Color(1.5, 1.05, 0.45), transparent: true, opacity: 0.7,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
    this.guideRing.renderOrder = 6;
    this.guideRing.visible = false;
    scene.add(this.guideRing);
    // March scratch: the guide is recomputed up to eleven times a second.
    this._gPos = new THREE.Vector3();
    this._gVel = new THREE.Vector3();
    this._gDir = new THREE.Vector3();
    this._gNext = new THREE.Vector3();
    this._gLand = new THREE.Vector3();
    this._gNormal = new THREE.Vector3();
    this._gOrigin = new THREE.Vector3();
    this._gDirLook = new THREE.Vector3();
    // Sample positions for one march (x,y,z triplets), filled in place.
    this._gSamples = new Float32Array(GUIDE_SAMPLES * 3);
    this.guideT = 0;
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
    this.guide.visible = false;
    this.guideRing.visible = false;
  }

  // Thrown from the eye along the look vector with a fixed lob: the arc is
  // the thing you learn, not a per-throw power meter.
  throw(id) {
    const def = GRENADES[id];
    if (!def) return null;
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const pos = this.releasePoint(dir);
    const mesh = this.probes.find((p) => p.id === id).mesh.clone();
    // The clone carries the casing into the world: the probe it came from is
    // kept hidden on purpose, and Object3D.clone copies that flag, so the
    // thrown item has to be switched on. A casing is small metal, so it is
    // scaled up a little - enough to read against paving at the range a lob
    // reaches, not enough to look like a football.
    mesh.visible = true;
    mesh.scale.setScalar(1.4);
    mesh.position.copy(pos);
    this.group.add(mesh);
    const item = {
      id, def, mesh, pos,
      vel: dir.clone().multiplyScalar(THROW_SPEED).add(THROW_LIFT),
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
    if (id === 'frag') {
      // The ember sits on the fuse cap (the lathe runs the casing along z).
      const ember = new THREE.Mesh(this.emberGeo, this.emberMat);
      ember.position.set(0, 0, -0.052);
      ember.raycast = () => {}; // a glow is never a hit target
      mesh.add(ember);
      item.ember = ember;
      this.audio.fuseBurn?.();
    } else this.audio.grenadeOut?.();
    this.items.push(item);
    return item;
  }

  // Where the hand releases and what direction it throws: shared by the throw
  // and by the guide, so the arc you are shown is the flight you get.
  releasePoint(dir, out = new THREE.Vector3()) {
    return out.copy(this.camera.getWorldPosition(this._gOrigin)).addScaledVector(dir, 0.45).add(RELEASE);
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
    this.updateGuide(dt);
    this.updateLights(dt);
  }

  // --- in the air -------------------------------------------------------------
  // Marched in short hops so a fast throw cannot tunnel through a palisade
  // or pass straight through a zombie on the way. The height field is tested
  // directly: rayWorld marches in 0.8 m steps, too coarse for a hop this short.
  fly(it, dt) {
    if (it.id === 'frag') it.fuse = Math.max(0, it.fuse - dt);
    if (it.ember) {
      // The ember tracks the fuse: shrinking and flickering, so a tumbling
      // casing can be followed at night and its remaining burn read at a
      // glance - enough to decide whether to throw it short or long.
      const frac = it.def.fuse > 0 ? it.fuse / it.def.fuse : 0;
      it.ember.scale.setScalar((0.3 + 0.7 * frac) * (1 + Math.sin(it.t * 24) * 0.18));
    }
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

  // --- throw guide ------------------------------------------------------------
  // A lob is aimed by feel, so the flight of the grenade you have committed
  // is drawn while it winds up: the press spends the pouch, the casing leaves
  // the hand a quarter second later, and the dashed arc plus landing ring
  // cover exactly that gap - enough to confirm the shot you meant, and it
  // stops at the first thing the grenade would strike, which is the question
  // that matters: will it clear the palisade, and which side of it will it
  // land on. Aim alone does NOT bring it up: the same right-click sighted a
  // throw and raised a rifle, and an arc across the compound while you were
  // shouldering a gun read as a broken sight picture (see WeaponSystem.state).
  updateGuide(dt) {
    this.guideT -= dt;
    const w = this.game?.weapons;
    // Only worth drawing when there is something left to spend and a throw
    // is actually in the hand.
    const sighting = !!w?.nextThrowable?.() && w.state === 'throwing' && !w.threw;
    if (!sighting) {
      if (this.guide.visible || this.guideRing.visible) {
        this.guide.visible = false;
        this.guideRing.visible = false;
      }
      return;
    }
    // The march is the only cost, so it refreshes at about eleven times a
    // second instead of every frame; the previous arc simply stays drawn
    // between refreshes, which reads as the guide lagging a hair rather than
    // as a flicker.
    if (this.guideT > 0) return;
    this.guideT = 0.09;
    this.drawGuide();
  }

  // The same physics as fly(), marched read-only and coarser: 0.05 s per
  // sample for just over two seconds of flight. Each sample pays for a
  // world ray test, which is why this is throttled rather than per-frame.
  drawGuide() {
    const dir = this.camera.getWorldDirection(this._gDirLook);
    const pos = this._gPos.copy(this.releasePoint(dir, this._gOrigin));
    const vel = this._gVel.copy(dir).multiplyScalar(THROW_SPEED).add(THROW_LIFT);
    const S = this._gSamples;
    let n = 0;
    const put = () => {
      S[n * 3] = pos.x;
      S[n * 3 + 1] = pos.y;
      S[n * 3 + 2] = pos.z;
      n++;
    };
    put();
    let struck = '';
    const land = this._gLand;
    let landDir = null;
    for (let i = 1; i < GUIDE_SAMPLES; i++) {
      vel.y -= GRAVITY * GUIDE_STEP;
      const len = vel.length() * GUIDE_STEP;
      const d = this._gDir.copy(vel).normalize();
      const worldT = rayWorld(this.world, pos, d, len + 0.05);
      const next = this._gNext.copy(pos).addScaledVector(d, len);
      const gy = this.world.getHeight(next.x, next.z);
      if (next.y <= gy) {
        // Ground: the ring lies flat just off the surface.
        pos.set(next.x, gy + 0.05, next.z);
        struck = 'ground';
        put();
        break;
      }
      if (worldT < len) {
        // Timber: the ring turns to face back along the ray it hit.
        pos.addScaledVector(d, Math.max(0.04, worldT - 0.03));
        struck = 'wall';
        landDir = this._gNormal.copy(d);
        put();
        break;
      }
      pos.copy(next);
      put();
    }
    land.copy(pos);
    // Dashes: only 55% of each span is drawn, so the guide reads as an
    // overlay instead of a wire in the world.
    const buf = this.guidePts;
    let k = 0;
    for (let i = 0; i + 1 < n; i++) {
      const ax = S[i * 3], ay = S[i * 3 + 1], az = S[i * 3 + 2];
      const t = 0.55;
      buf[k * 3] = ax;
      buf[k * 3 + 1] = ay;
      buf[k * 3 + 2] = az;
      buf[k * 3 + 3] = ax + (S[i * 3 + 3] - ax) * t;
      buf[k * 3 + 4] = ay + (S[i * 3 + 4] - ay) * t;
      buf[k * 3 + 5] = az + (S[i * 3 + 5] - az) * t;
      k++;
    }
    this.guide.geometry.attributes.position.needsUpdate = true;
    this.guide.geometry.setDrawRange(0, k * 2);
    this.guide.visible = k > 1;
    const ring = this.guideRing;
    if (!struck) {
      // The lob never found anything inside its flight: no landing to mark.
      ring.visible = false;
      return;
    }
    ring.position.copy(pos);
    if (landDir) {
      ring.lookAt(pos.x - landDir.x, pos.y - landDir.y, pos.z - landDir.z);
    } else {
      ring.rotation.set(-Math.PI / 2, 0, 0);
      ring.position.y = pos.y + 0.04;
    }
    // The ring is a unit circle, so this is its radius in metres: it grows
    // with range so the mark keeps reading at thirty metres without becoming
    // a hula hoop at the player's feet.
    const scale = 0.26 + Math.min(0.3, land.distanceTo(this.camera.position) / 60);
    ring.scale.setScalar(scale);
    ring.visible = true;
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
      // The middle of the body, wherever that is for this kind of enemy: a
      // burning bottle or a gas cloud has to reach a hound's back and a
      // spider's carapace, not only a person's chest.
      c.y += z.coreY;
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
