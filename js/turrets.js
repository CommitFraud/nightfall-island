// Placeable gadgets: the Sentry Turret. Buying one at the Gadget Bench spends
// points and leaves you a plant to spend, not something to carry: while a
// purchase is unspent, the Place turret key puts the round into placement mode,
// a semi-transparent turret stands where you are looking, and a click nails
// it down there. A planted turret slews onto the nearest enemy it can see and
// works over at its own rate of fire, so it keeps going while you restock,
// repair a barricade or clear the next compound. A plant holds no rounds of
// its own: it is a fixture, not a magazine, so what limits it is its rate of
// fire, its reach and the sight line it needs. Like the grenade pouch, nothing
// here can hurt the thrower: a turret only fires at the dead, and only down a
// sight line that is clear (see Turrets.acquire).
import * as THREE from 'three';
import { GADGETS, rayWorld } from './weapons.js';
import { wallDistance } from './layout.js';

const PLANT_RANGE = 26;   // metres of look line the ghost may use
const MAX_PLANTED = 8;    // every plant is a tracker and a gun: cap the run
const FOOTPRINT = 0.55;   // metres of clear pad a turret stands on
const CLEAR_OF_PLAYER = 1.7; // your own footing has to be off the pad
const TURN_SPEED = 3.2;   // rad/s of head slew onto a target
const TILT_SPEED = 2.4;   // rad/s of barrel elevation
const ON_TARGET = 0.05;   // rad: it will not spend a round until it is on
// The gun sits above a palisade window's sill on purpose (see World.wallRay):
// a turret planted inside a compound can reach a zombie in the gap, which is
// the whole point of planting one by a barricade.
const MIN_TILT = -0.5;
const MAX_TILT = 0.7;

// --- the model ---------------------------------------------------------------
// A sandbagged pillar with a braced gun on a swivel head: low, small, and
// readable against paving at the range it shoots to. Built once for the
// shader warm-up and cloned per plant, so placing one costs no geometry, no
// material and no program compile (see the dormant list in main.js warmShaders
// — the same trick the grenade probes use).
const SAND = () => new THREE.MeshStandardMaterial({ color: 0x6b6448, roughness: 1, metalness: 0 });
const STEEL = () => new THREE.MeshStandardMaterial({ color: 0x474c52, metalness: 0.7, roughness: 0.45 });
const PAINT = () => new THREE.MeshStandardMaterial({ color: 0x2f3a30, metalness: 0.35, roughness: 0.62 });
// The rangefinder lens and the ready light are glows rather than lit paint:
// HDR values on purpose, the way a frag's fuse ember is, so the bloom pass
// picks them up at night and "awake" can be read across the compound.
const GLOW = () => new THREE.MeshBasicMaterial({
  color: new THREE.Color(0.3, 2.2, 1.1), transparent: true, opacity: 0.9,
  blending: THREE.AdditiveBlending, depthWrite: false
});

function buildSentry() {
  const sand = SAND(), steel = STEEL(), paint = PAINT(), glow = GLOW();
  const root = new THREE.Group();
  const shadow = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };

  const pad = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.54, 0.12, 14), paint));
  pad.position.y = 0.06;
  root.add(pad);
  // Sandbags in a ring at alternating heights: five boxes reads as stacked
  // kit rather than as a drum, and it is the silhouette a player learns.
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const bag = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.16, 0.19), sand));
    bag.position.set(Math.cos(a) * 0.36, 0.15 + (i % 2) * 0.12, Math.sin(a) * 0.36);
    bag.rotation.y = -a;
    root.add(bag);
  }
  const post = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.82, 8), steel));
  post.position.y = 0.58;
  root.add(post);

  // The head carries the yaw the turret turned to; the gun inside it carries
  // the pitch. The plant root keeps the facing you clicked, so the head's own
  // rotation is only the offset from it (see Turrets.track).
  const head = new THREE.Group();
  head.name = 'head';
  head.position.y = 1.02;
  root.add(head);
  head.add(shadow(new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.32), paint)));
  const sight = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.19), steel));
  sight.position.set(0, 0.16, -0.03);
  head.add(sight);

  const gun = new THREE.Group();
  gun.name = 'gun';
  gun.position.set(0, 0.02, -0.14);
  head.add(gun);
  gun.add(shadow(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.32), steel)));
  const barrel = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.44, 10), steel));
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = -0.38;
  gun.add(barrel);
  // Rounds feed in at the side, so the gun reads as belt-fed rather than as
  // a box with a tube stuck on it.
  gun.add(shadow(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.2), sand)));

  // The muzzle is a marker, not a mesh: effects and the sight line start at
  // the barrel's mouth without paying for a hit against the gun itself.
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle';
  muzzle.position.z = -0.64;
  gun.add(muzzle);

  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.02), glow);
  glass.name = 'lens';
  glass.position.set(0, 0.16, -0.14);
  glass.raycast = () => {}; // a glow is never a hit target
  head.add(glass);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), glow);
  led.name = 'led';
  led.position.set(0.12, 0.11, -0.13);
  led.raycast = () => {};
  head.add(led);
  return root;
}

// A unit ring on the ground plane, scaled to the radius it is describing.
// A Line is skipped by the ambient occlusion pass (see three-SSAOPass.js), so
// the placement rings cannot stamp a blocky patch onto paving or timber.
function ringGeometry(segments) {
  const pts = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(Math.cos(a), Math.sin(a), 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

// Wraps an angle difference into [-pi, pi]: a target behind the pad should
// swing a quarter turn, not three quarters of one.
function wrapAngle(a) {
  return ((a % (Math.PI * 4)) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
}

export class Turrets {
  constructor({ game, world, zombies, effects, audio, hud, scene, camera }) {
    Object.assign(this, { game, world, zombies, effects, audio, hud, camera });
    this.group = new THREE.Group();
    scene.add(this.group);

    this.probe = buildSentry();
    this.probe.visible = false;
    this.group.add(this.probe);

    this.list = [];

    // --- the placement ghost ---------------------------------------------------
    // A translucent copy of the turret plus two flat rings: its footprint
    // and the radius it will shoot to. Green says plant here, red says why
    // not. Both ghost states live in one pair of materials so a flip costs
    // nothing, and the whole ghost is unlit: it is an overlay, not an object.
    this._ghostMats = {
      ok: new THREE.MeshBasicMaterial({ color: 0x3fe39a, transparent: true, opacity: 0.38,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      no: new THREE.MeshBasicMaterial({ color: 0xff4a3a, transparent: true, opacity: 0.34,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    };
    this.ghost = this.probe.clone();
    this.ghostMeshes = [];
    this.ghost.traverse((o) => {
      if (!o.isMesh) return;
      o.material = this._ghostMats.ok;
      o.renderOrder = 6;
      this.ghostMeshes.push(o);
    });
    this.ghost.visible = false;
    this.ghostGroup = new THREE.Group();
    this.ghostGroup.add(this.ghost);
    this.ghostRing = new THREE.LineLoop(ringGeometry(30), new THREE.LineBasicMaterial({
      color: new THREE.Color(0.4, 1.6, 0.9), transparent: true, opacity: 0.8,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    this.ghostReach = new THREE.LineLoop(ringGeometry(64), new THREE.LineBasicMaterial({
      color: new THREE.Color(0.35, 1.3, 0.8), transparent: true, opacity: 0.26,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    for (const r of [this.ghostRing, this.ghostReach]) {
      r.rotation.x = -Math.PI / 2;
      r.renderOrder = 6;
      this.ghostGroup.add(r);
    }
    this.ghostGroup.visible = false;
    scene.add(this.ghostGroup);

    this.planning = false;
    this.ghostT = 0; // the ghost's refresh throttle (see update)
    // Scratch for the plant probe, the acquire pass and the shot: this runs
    // every frame for every plant, so it allocates nothing.
    this._muzzle = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._aim = new THREE.Vector3();
    this._eye = new THREE.Vector3(); // the plant probe's own origin
    this._hit = new THREE.Vector3();
    this._end = new THREE.Vector3();
    this._target = new THREE.Vector3();
  }

  // --- one run's worth of plants ---------------------------------------------
  reset() {
    for (const t of this.list) {
      this.group.remove(t.root);
      this.world.removeCollider?.(t.collider);
    }
    this.list = [];
    this.planning = false;
    this.ghostGroup.visible = false;
  }

  // --- the key --------------------------------------------------------------
  // Q only means anything with a purchase behind it. Before that it says so
  // and names the price, the way the Forge says "Nothing in hand to forge":
  // a dead key reads as a broken game, a price reads as a choice.
  planKey() {
    const G = this.game;
    if (!G || G.state !== 'playing') return false;
    if (this.planning) {
      this.cancel();
      return true;
    }
    const T = GADGETS.sentry;
    if (!G.turretCredit) {
      this.audio?.deny?.();
      this.hud?.denyFlash?.();
      this.hud?.announce?.(`NO TURRET TO PLANT — BUY THE ${T.name.toUpperCase()} (${T.price})`);
      return false;
    }
    if (this.list.length >= MAX_PLANTED) {
      this.audio?.deny?.();
      this.hud?.announce?.('THAT MANY TURRETS ARE ALREADY WATCHING');
      return false;
    }
    this.planning = true;
    return true;
  }

  cancel() {
    this.planning = false;
    this.ghostGroup.visible = false;
  }

  // The click. The spot is recomputed at the moment of the press, so a
  // half-second of turning cannot plant where the ghost was a frame ago.
  // A purchase is spent per plant: with two credits you stay in placement
  // mode and click again, and leaving placement is automatic when the
  // credits or the cap run out.
  placeKey() {
    const G = this.game;
    if (!this.planning) return false;
    const spot = this.computePlant();
    if (!spot.valid) {
      this.audio?.deny?.();
      this.hud?.denyFlash?.();
      this.hud?.announce?.(spot.block.toUpperCase());
      return false;
    }
    const t = this.plant(spot);
    G.turretCredit--;
    G.run.turrets++;
    this.audio?.pickup?.();
    this.hud?.announce?.(G.turretCredit > 0
      ? `SENTRY TURRET PLANTED — ${G.turretCredit} PURCHASE${G.turretCredit === 1 ? '' : 'S'} LEFT`
      : 'SENTRY TURRET PLANTED');
    if (G.turretCredit <= 0 || this.list.length >= MAX_PLANTED) this.cancel();
    return true;
  }

  plant(spot) {
    const def = GADGETS[spot.gadget];
    const root = this.probe.clone();
    // Object3D.clone copies the probe's visible=false, so a plant has to be
    // switched on - the same reason a thrown casing is (see throwables.js).
    root.visible = true;
    root.position.set(spot.x, spot.y, spot.z);
    root.rotation.y = spot.yaw;
    const t = {
      gadget: spot.gadget, def, root,
      head: root.getObjectByName('head'),
      gun: root.getObjectByName('gun'),
      muzzle: root.getObjectByName('muzzle'),
      lens: root.getObjectByName('lens'),
      led: root.getObjectByName('led'),
      x: spot.x, z: spot.z, y: spot.y,
      yaw: spot.yaw, home: spot.yaw, pitch: 0, breath: Math.random() * 6,
      cooldown: 0.35, flash: 0,
      collider: this.addCollider(spot)
    };
    this.group.add(root);
    this.list.push(t);
    return t;
  }

  // A short collider: the player cannot walk through a planted turret and
  // other turrets cannot shoot through one, but its own sight line starts
  // well above the pad, so the barrel is never blocked by the thing it
  // stands on (see rayWorld's top test).
  addCollider(spot) {
    if (!this.world.addCollider) return null;
    const c = { x: spot.x, y: spot.y, z: spot.z, r: FOOTPRINT * 0.8, top: 0.5 };
    this.world.addCollider(c);
    return c;
  }

  // --- where the ghost stands -------------------------------------------------
  // Not "a fixed distance in front of you" but where you are looking: the
  // sight line marches the world with the guns' own ray test. When that line
  // ends on a wall, a trunk or someone else's pad, the search walks back
  // toward you a half metre at a time, because the turret players want beside
  // a barricade is the one a metre short of it - and a red ghost that never
  // turns green would make the key feel broken. Only the near end is fixed:
  // a spot under your own nose is refused rather than nudged, since stepping
  // back from it only digs further into your feet.
  computePlant() {
    const dir = this.camera.getWorldDirection(this._look);
    const origin = this._eye.copy(this.camera.getWorldPosition(this._hit));
    const reach = rayWorld(this.world, origin, dir, PLANT_RANGE);
    let spot = null, reason = '';
    for (let i = 0, d = reach; i < 8 && d > 2.2; i++, d -= 0.6) {
      const x = origin.x + dir.x * d;
      const z = origin.z + dir.z * d;
      const y = this.world.getHeight(x, z);
      const block = this.plantBlock(x, z, y);
      if (!block) {
        spot = { gadget: 'sentry', x, y, z, valid: true, block: '' };
        break;
      }
      // The reason kept is the last thing the search tried: when the pad is
      // refused for the same reason all the way along, that is the reason.
      reason = block;
    }
    if (!spot) {
      const x = origin.x + dir.x * reach;
      const z = origin.z + dir.z * reach;
      spot = { gadget: 'sentry', x, y: this.world.getHeight(x, z), z, valid: false, block: reason };
    }
    // The plant faces the way you were looking, so a turret planted off a
    // wall is already pointing at the thing you were pointing at.
    spot.yaw = Math.atan2(-dir.x, -dir.z);
    spot.pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)), MIN_TILT, MAX_TILT);
    return spot;
  }

  // A rejection comes back as words, because it is announced: a player who
  // clicks on a red ghost is told what to move, not asked to learn a colour.
  // The plant list is asked before the collider grid so a pad next to a
  // turret says so, rather than the vaguer "something is standing there".
  plantBlock(x, z, y) {
    if (y < -0.5) return 'There is water under the pad';
    if (wallDistance(x, z) < FOOTPRINT + 0.3) return 'A barricade is standing there';
    for (const o of this.list) {
      if (Math.hypot(o.x - x, o.z - z) < FOOTPRINT * 3.4) return 'A turret already watches this spot';
    }
    const near = this.world.nearColliders ? this.world.nearColliders(x, z) : this.world.colliders;
    for (const c of near) {
      const dx = x - c.x, dz = z - c.z;
      const need = c.r + FOOTPRINT;
      if (dx * dx + dz * dz < need * need) return 'Something is already standing there';
    }
    // A pad cannot be asked to sit on a hillside it cannot cover.
    if (Math.abs(this.world.getHeight(x + FOOTPRINT, z) - y) > 0.45 ||
        Math.abs(this.world.getHeight(x, z + FOOTPRINT) - y) > 0.45) return 'The ground is too steep here';
    const P = this.game.player.pos;
    if (Math.hypot(P.x - x, P.z - z) < CLEAR_OF_PLAYER) return 'You are standing on the pad';
    return '';
  }

  // --- per frame -------------------------------------------------------------
  update(dt) {
    const G = this.game;
    // A pause, a death or a spent purchase ends placement: the ghost is never
    // left standing over a round that is no longer asking for a plant.
    if (this.planning && (!G || G.state !== 'playing' || !G.turretCredit)) this.cancel();
    if (this.planning) {
      // The plant probe pays for a world ray test plus a step back off
      // whatever the line found, so the ghost refreshes about fourteen times
      // a second instead of every frame: it simply stays where it was between
      // refreshes, the way the throw guide does (see Throwables.updateGuide).
      this.ghostT -= dt;
      if (this.ghostT <= 0) {
        this.ghostT = 0.07;
        this.showGhost();
      }
    } else if (this.ghostGroup.visible) {
      this.ghostGroup.visible = false;
      this.ghost.visible = false;
    }
    const live = G?.state === 'playing';
    for (const t of this.list) this.track(t, live ? dt : 0);
  }

  showGhost() {
    const spot = this.computePlant();
    const ghost = this.ghost;
    ghost.visible = true;
    ghost.position.set(spot.x, spot.y, spot.z);
    ghost.rotation.y = spot.yaw;
    // The barrel follows your pitch, so the ghost reads as the thing you are
    // looking at rather than a level model you have to imagine tilting.
    ghost.getObjectByName('gun').rotation.x = spot.pitch;
    const mat = this._ghostMats[spot.valid ? 'ok' : 'no'];
    for (const m of this.ghostMeshes) m.material = mat;
    const ok = spot.valid;
    this.ghostRing.visible = this.ghostReach.visible = ok;
    this.ghostRing.position.set(spot.x, spot.y + 0.05, spot.z);
    this.ghostRing.scale.setScalar(FOOTPRINT);
    // The reach ring is the turret's whole job in one picture: everything
    // inside it that it can see, it will shoot at.
    this.ghostReach.position.set(spot.x, spot.y + 0.04, spot.z);
    this.ghostReach.scale.setScalar(GADGETS[spot.gadget].range);
    this.ghostGroup.visible = true;
  }

  // --- tracking -------------------------------------------------------------
  // A turret that fired at a body behind a palisade would be worth nothing
  // but noise, so acquiring is a reach test plus a clear sight line, and the
  // gun spends a round only once the barrel is actually on target. That is
  // what makes the slew readable - and why an enemy you cannot see stays
  // alive.
  track(t, dt) {
    const muzzle = t.muzzle.getWorldPosition(this._muzzle);
    t.breath += dt;
    if (t.flash > 0) t.flash = Math.max(0, t.flash - dt);
    if (t.cooldown > 0) t.cooldown = Math.max(0, t.cooldown - dt);

    // Nothing is acquired while the round is not live: the plant keeps its
    // facing and waits, and the sight tests are not paid for behind a menu.
    const point = dt > 0 ? this.acquire(t, muzzle) : null;
    if (point) {
      const dx = point.x - muzzle.x, dy = point.y - muzzle.y, dz = point.z - muzzle.z;
      const flat = Math.hypot(dx, dz);
      const want = Math.atan2(-dx, -dz);
      const err = wrapAngle(want - t.yaw);
      const turn = TURN_SPEED * dt;
      t.yaw += Math.abs(err) <= turn ? err : Math.sign(err) * turn;
      const tilt = flat > 0.05 ? THREE.MathUtils.clamp(Math.atan2(dy, flat), MIN_TILT, MAX_TILT) : 0;
      const pErr = tilt - t.pitch;
      const pitchTurn = TILT_SPEED * dt;
      t.pitch += Math.abs(pErr) <= pitchTurn ? pErr : Math.sign(pErr) * pitchTurn;
      t.head.rotation.y = t.yaw - t.home;
      t.gun.rotation.x = t.pitch;
      // The round is spent on the angles the head has actually reached, not
      // on the ones it wanted: an enemy that just came over the wall has to
      // wait for the slew to finish, which is what makes the arc readable.
      if (dt > 0 && t.cooldown <= 0 &&
          Math.abs(wrapAngle(want - t.yaw)) < ON_TARGET && Math.abs(tilt - t.pitch) < ON_TARGET) {
        this.shoot(t, muzzle, point);
      }
    } else {
      // Nothing in sight: settle back onto the facing it was planted on and
      // keep watching from there, so a turret by a gate still covers the gate.
      const err = wrapAngle(t.home - t.yaw);
      const turn = TURN_SPEED * dt * 0.45;
      t.yaw += Math.abs(err) <= turn ? err : Math.sign(err) * turn;
      t.head.rotation.y = t.yaw - t.home;
      t.pitch = THREE.MathUtils.damp(t.pitch, 0, TILT_SPEED * 2, dt);
      t.gun.rotation.x = t.pitch;
    }
    // The ready light breathes while it watches and blinks once per round
    // spent: a turret that is awake but holding fire can be told from one
    // working the compound across the yard.
    const breath = 1.05 + Math.sin(t.breath * 1.7) * 0.25;
    t.led.scale.setScalar(t.flash > 0 ? 2 : breath);
    t.lens.scale.setScalar(t.flash > 0 ? 1.6 : 1);
  }

  // Nearest live enemy within reach that this turret can actually see. The
  // sight line is stopped short of the body so a critter's centre, which sits
  // well inside its own legs, does not read as its own occluder.
  acquire(t, muzzle) {
    const def = t.def;
    let best = null, bestD = def.range;
    for (const z of this.zombies?.list || []) {
      if (z.state === 'dead') continue;
      const dx = z.pos.x - muzzle.x;
      const cy = z.pos.y + (z.coreY ?? 1.1);
      const dy = cy - muzzle.y;
      const dz = z.pos.z - muzzle.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > bestD) continue;
      const reach = Math.max(0.4, d - 0.2);
      this._aim.set(dx / d, dy / d, dz / d);
      if (rayWorld(this.world, muzzle, this._aim, reach) < reach - 0.05) continue;
      best = z;
      bestD = d;
      this._target.set(z.pos.x, cy, z.pos.z);
    }
    return best ? this._target : null;
  }

  shoot(t, muzzle, point) {
    const G = this.game;
    const def = t.def;
    this._dir.copy(point).sub(muzzle).normalize();
    // Where the round would stop: the first body, else the first wall, else
    // the end of its reach. The tracer and the impact both use it, so a
    // shot that missed everything still reads as having gone somewhere.
    const wallT = rayWorld(this.world, muzzle, this._dir, def.range);
    const far = Math.min(wallT, def.range);
    const hit = this.zombies?.raycast?.(muzzle, this._dir, far);
    // A round is spent whether or not it finds a body: the accuracy a run
    // reports has to cover the turrets it planted, or buying kit would quietly
    // improve the numbers it is scored on.
    G?.onShotFired?.();
    if (hit) {
      this._hit.copy(muzzle).addScaledVector(this._dir, hit.dist);
      G?.hitZombie(hit.zombie, def.damage, hit.part, this._hit.clone(), this._dir.clone(), t.gadget);
      G?.onShotHit?.();
    } else {
      this._end.copy(muzzle).addScaledVector(this._dir, Math.max(0.2, far - 0.05));
      // Off a hard surface: the puff is what tells you the shot went wide.
      this.effects.emit?.(this._end, { count: 5, color: [0.34, 0.28, 0.2], speed: 2.2,
        dir: this._aim.copy(this._dir).negate(), size: 0.05, life: 0.45, gravity: 3 });
    }
    this.effects.tracer?.(muzzle, hit ? this._hit : this._end, [2.2, 1.6, 0.8], 0.02, 0.07);
    this.effects.sparks?.(muzzle);
    t.cooldown = 60 / def.rpm;
    t.flash = 0.12;
    // Recoil on a braced gun is a nudge the tracking pass pulls back, not a
    // shudder: the muzzle has to climb and come down inside one round.
    t.pitch = Math.max(MIN_TILT, t.pitch - 0.03);

    const P = G?.player;
    if (P && this.audio?.gun) {
      const dx = t.x - P.pos.x, dz = t.z - P.pos.z;
      const d = Math.hypot(dx, dz);
      const pan = THREE.MathUtils.clamp((dx * Math.cos(P.yaw) - dz * Math.sin(P.yaw)) / Math.max(d, 1), -1, 1);
      const ceiling = this.world.buildings?.ceilingAt?.(t.x, t.z, t.y + 1) ?? Infinity;
      this.audio.gun(def.sound, { distance: d, pan, covered: ceiling < t.y + 4.2 });
    }
    return true;
  }

  // --- the kit line ------------------------------------------------------------
  // A plant needs no ammo and is never restocked: the line says what is
  // planted and what a purchase still owes, in the same voice as the sidearm
  // and pouch parts (see Game.kitLine). Nothing to say when there is neither
  // a plant nor a purchase, so the line stays as long as it was.
  kitLine() {
    const planted = this.list.length;
    const credit = this.game.turretCredit;
    if (!planted && !credit) return '';
    const parts = [];
    if (credit) parts.push(`${credit} turret purchase${credit === 1 ? '' : 's'} to plant`);
    if (planted) parts.push(`${planted} turret${planted === 1 ? '' : 's'} planted`);
    return parts.join(' · ');
  }
}
