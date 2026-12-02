// Zombies: procedural rotting humanoids, their animation, chase/attack AI,
// hit volumes for weapon raycasts, and death / dismemberment. The critter
// enemies (giant spiders, zombie hounds) are built and animated in vermin.js
// and share this file's AI, damage and gore plumbing.
import * as THREE from 'three';
import { torsoGeo, headGeo, thighGeo, shinGeo, upperArmGeo, forearmGeo, neckGeo, handGeo, shoeGeo, jawGeo, teethGeo, garment, hemAt, holes, makeTorn } from './zombiebody.js';
import { glowSprite } from './sprites.js';
import { WATER_LEVEL } from './world.js';
import { zoneAt, WALLS } from './layout.js';

// Headings tried, in radians off the line to the target: straight first, then
// wider and wider either side, so the clear path kept is the one closest to
// the player.
const FEELERS = [0, 0.35, 0.7, 1.05, 1.4, 1.75];
const FEEL_STEP = 0.7; // metres between probe points
const FEEL_R = 0.38; // body radius probed (the push-out uses 0.3)

// Would a body of radius r standing at (x, z) be inside a compound wall or a
// collider (trunk, rock, station, turret, loft post at its height)?
export function blockedAt(world, x, z, r, y = 0, stature = 1.8) {
  for (const w of WALLS) {
    if (w.type === 'gate' && w.open) continue;
    const u = w.axis === 'x' ? z : x; // along the wall
    const v = w.axis === 'x' ? x : z; // across it
    const du = u < w.a ? w.a - u : u > w.b ? u - w.b : 0;
    if (du * du + (v - w.c) ** 2 < r * r) return true;
  }
  for (const c of world.nearColliders(x, z)) {
    if (c.y !== undefined && (y >= c.y + c.top - 0.01 || y + stature <= c.y)) continue;
    if ((c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + r) ** 2) return true;
  }
  return false;
}

// Angle to turn the heading (mx, mz) by so the next `len` metres are clear,
// preferring `side` on ties; 0 when straight is clear or nothing is.
export function clearHeading(world, pos, mx, mz, len, side = 1, stature = 1.8) {
  if (len < FEEL_STEP + 0.4) return 0;
  for (const base of FEELERS) {
    for (const sign of base ? [side, -side] : [1]) {
      const a = base * sign;
      const c = Math.cos(a), s = Math.sin(a);
      const hx = mx * c - mz * s, hz = mx * s + mz * c;
      let free = true;
      // stop short of the goal: the player (or a window's approach point) may
      // stand right against a wall or a trunk, and that must not read as blocked
      for (let d = FEEL_STEP; d <= len - 0.4 && free; d += FEEL_STEP) {
        free = !blockedAt(world, pos.x + hx * d, pos.z + hz * d, FEEL_R, pos.y, stature);
      }
      if (free) return a;
    }
  }
  return 0;
}
import { mulberry32 } from './noise.js';
import { VERMIN, Vermin } from './vermin.js';
import { ENEMIES } from './enemies.js';

const LIMBS = ['armL', 'armR', 'legL', 'legR'];
const ease = (k) => k * k * (3 - 2 * k);

// Every enemy kind, in one list: the co-op snapshot indexes into it (see
// coop.js), and a new species has to appear here to travel over the wire.
export const ENEMY_TYPES = ['walker', 'runner', 'sprinter', 'brute', 'spider', 'hound'];

// What a kill is worth beyond the flat 60: ENEMIES[kind].points. Solo
// (game.js) and co-op (coop.js) both call this, so they can never drift apart.
export { killBonus } from './enemies.js';


const SHIRTS = [0x5a6b7d, 0x7d5a4a, 0x4f5f3e, 0x8a8a7a, 0x3d3d52, 0x6e2f2f, 0x9a8f6a, 0x2f4f4f];
const PANTS = [0x2f3a4f, 0x3f3a30, 0x2a2a2a, 0x4a4436, 0x55503f];
const SKINS = [0xa7b39a, 0x95a189, 0xb2a996, 0x8f9886];

function sphereHit(o, d, c, r) {
  const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  const h = b * b - cc;
  if (h < 0) return -1;
  const t = -b - Math.sqrt(h);
  return t;
}

// Ray vs capsule (segment pa-pb, radius r). Returns distance or -1.
function capsuleHit(ro, rd, pa, pb, r) {
  const ba = pb.clone().sub(pa);
  const oa = ro.clone().sub(pa);
  const baba = ba.dot(ba), bard = ba.dot(rd), baoa = ba.dot(oa), rdoa = rd.dot(oa), oaoa = oa.dot(oa);
  const a = baba - bard * bard;
  let b = baba * rdoa - baoa * bard;
  let c = baba * oaoa - baoa * baoa - r * r * baba;
  let h = b * b - a * c;
  if (h >= 0) {
    const t = (-b - Math.sqrt(h)) / a;
    const y = baoa + t * bard;
    if (y > 0 && y < baba) return t;
    const oc = y <= 0 ? oa : ro.clone().sub(pb);
    b = rd.dot(oc);
    c = oc.dot(oc) - r * r;
    h = b * b - c;
    if (h > 0) return -b - Math.sqrt(h);
  }
  return -1;
}

export class ZombieManager {
  constructor(scene, world, tex) {
    this.scene = scene;
    this.world = world;
    this.list = [];
    // Critter models, gaits and hit anchors, shared by every spider and
    // hound that ever walks out (see vermin.js).
    this.vermin = new Vermin(tex, world);
    this.group = new THREE.Group();
    scene.add(this.group);

    // Skin: slightly glossy, clammy. The roughness map keeps sweat-slick raised
    // skin and matte grime patches distinct; the AO map sinks the eye sockets,
    // wrinkles and ribs that the normal map already suggests.
    const skinMat = (color) => new THREE.MeshPhysicalMaterial({
      color, map: tex.skin.map, normalMap: tex.skin.normalMap, normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: tex.skin.roughnessMap, aoMap: tex.skin.aoMap, aoMapIntensity: 0.85,
      roughness: 0.62, metalness: 0, clearcoat: 0.18, clearcoatRoughness: 0.5
    });
    // The cloth texture averages ~0.3 in linear light, so the base colour is
    // boosted to keep the garment near its intended shade.
    const clothMat = (color) => new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(color).multiplyScalar(2.1), map: tex.cloth.map, normalMap: tex.cloth.normalMap, normalScale: new THREE.Vector2(1.6, 1.6),
      // weave cavities shade, damp/blood-soaked patches go glossier
      roughnessMap: tex.cloth.roughnessMap, aoMap: tex.cloth.aoMap, aoMapIntensity: 0.9,
      roughness: 0.97, metalness: 0, envMapIntensity: 0.6,
      sheen: 0.3, sheenRoughness: 0.8, sheenColor: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.12)
    });
    this.skinMats = SKINS.map(skinMat);
    this.shirtMats = SHIRTS.map((c) => makeTorn(clothMat(c)));
    this.pantMats = PANTS.map((c) => makeTorn(clothMat(c)));
    this.bootMat = new THREE.MeshPhysicalMaterial({ color: 0x241d17, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5 });
    this.mouthMat = new THREE.MeshStandardMaterial({ color: 0x1a0303, roughness: 0.5 });
    this.teethMat = new THREE.MeshPhysicalMaterial({ color: 0xb8a77c, roughness: 0.4, clearcoat: 0.4 });
    // 5.0 green-blue made the bloom pass smear the sockets across the whole
    // face. These sit just over the bloom threshold (0.92), so the eyes glow
    // as two distinct points instead of a lantern-bright haze.
    // Face-detail LOD distances in metres (see update): kept as fields so a
    // profiling run can turn them off and compare draw calls.
    this.faceDetailDist = 16;
    this.stareDist = 45;
    this.eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.55, 0.08) });
    this.bruteEyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 0.3, 0.06) });
    // Eye glow: the basic eye spheres sit deep inside the carved sockets, so
    // at night the face is just shadow. These additive billboards carry real
    // HDR values over the threshold the bloom pass keys on, which is what makes
    // a zombie's stare read from across the compound and bloom around it.
    // Green is kept low on purpose: a hot R/G mix tone-maps to a flat white
    // patch and loses the "burning eyes" read.
    const eyeGlow = glowSprite([0.9, 0.24, 0.05], 0.035);
    this.eyeGlowMat = eyeGlow.material;
    this.bruteEyeGlowMat = this.eyeGlowMat.clone();
    this.bruteEyeGlowMat.color = new THREE.Color(1.5, 0.16, 0.04);
    this.stumpMat = new THREE.MeshPhysicalMaterial({ color: 0x5a0808, roughness: 0.3, clearcoat: 0.6 });

    // Sculpted part geometries, built once and shared by every zombie.
    this.geo = {
      torso: [torsoGeo(1, 1, 1), torsoGeo(1.15, 1.3, 7), torsoGeo(0.92, 0.7, 13)],
      head: [headGeo(0, 1), headGeo(5, 1.4), headGeo(11, 0.8)],
      thigh: thighGeo(), shin: shinGeo(), upper: upperArmGeo(), fore: forearmGeo(),
      neck: neckGeo(), hand: handGeo(), shoe: shoeGeo(), jaw: jawGeo(), teeth: teethGeo(),
      shoulder: new THREE.SphereGeometry(0.06, 18, 12),
      mouth: new THREE.SphereGeometry(0.045, 14, 10),
      eye: new THREE.SphereGeometry(0.011, 10, 8),
      stump: new THREE.CylinderGeometry(0.045, 0.05, 0.03, 12)
    };

    // Torn clothing layers over the skin (see garment() in zombiebody.js).
    const G = this.geo;
    const min = Math.min;
    G.shirt = G.torso.map((tg, ti) => [0, 1, 2].map((v) => {
      const seed = ti * 7 + v * 3 + 1;
      const base = [-0.05, 0.01, 0.07][v]; // trouser waist is at 0.16
      return garment(tg, 0.014, (x, y, z) => min(
        y - hemAt(x, z, base, 0.05, seed),       // ragged shirt tail
        0.6 + (seed % 3) * 0.008 - y,            // torn collar
        holes(x, y, z, seed, [0.6, 0.85, 1][v])
      ));
    }));
    G.pantsTop = G.torso.map((tg, ti) => garment(tg, 0.007, (x, y, z) => min(0.16 - y, holes(x, y, z, ti + 40, 0.3))));
    G.thighPants = [0, 1, 2].map((v) => garment(G.thigh, 0.009, (x, y, z) => holes(x, y, z, v * 5 + 60, [0.3, 0.5, 0.65][v])));
    // trouser legs: full length, shredded mid-shin, ripped off at the knee
    G.shinPants = [-0.5, -0.32, -0.17].map((base, v) => garment(G.shin, 0.01,
      (x, y, z) => min(y - hemAt(x, z, base, 0.045, v * 3 + 80), holes(x, y, z, v + 90, 0.4)),
      (x, y) => -y * 0.035)); // loose, flaring trouser legs
    // sleeves: shoulder cap only (ripped off), short, full upper arm
    G.sleeve = [-0.04, -0.15, -0.5].map((base, v) => garment(G.upper, 0.009,
      (x, y, z) => min(y - hemAt(x, z, base, 0.035, v * 3 + 100), holes(x, y, z, v + 110, 0.4))));
    G.cuff = [-0.13, -0.3].map((base, v) => garment(G.fore, 0.008,
      (x, y, z) => min(y - hemAt(x, z, base, 0.035, v * 3 + 120), holes(x, y, z, v + 130, 0.45))));
    G.shoulderCloth = garment(G.shoulder, 0.007, (x, y, z) => holes(x, y, z, 140, 0.35));

    // Gore: bullet wounds (glossy dark core + blood smear), limb stumps,
    // and severed limbs that tumble across the ground.
    G.wound = new THREE.SphereGeometry(1, 10, 8);
    G.limbStump = new THREE.CylinderGeometry(0.04, 0.046, 0.05, 12);
    this.woundCoreMat = new THREE.MeshPhysicalMaterial({ color: 0x190202, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.15 });
    this.woundSmearMat = new THREE.MeshPhysicalMaterial({ color: 0x4a0905, roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.3 });
    // These bodies are built lazily, so their materials are not in the scene
    // graph when World.collectWetMaterials walks it. Wet the shared instances
    // here instead: a zombie that lopes out of the treeline is already soaked,
    // and its underside still keeps its dry dust.
    for (const m of [...this.skinMats, ...this.shirtMats, ...this.pantMats,
      this.bootMat, this.mouthMat, this.teethMat, this.stumpMat,
      this.woundCoreMat, this.woundSmearMat]) {
      world.wetify(m);
    }
    this.gibGroup = new THREE.Group();
    scene.add(this.gibGroup);
    this.gibs = [];
    this.raycaster = new THREE.Raycaster();
    this.base = null;    // set by Game
    this.effects = null; // set by Game
    this.audio = null;

    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
    this._v = new THREE.Vector3();
  }

  build(rand) {
    const G = this.geo;
    const pick = (arr) => arr[(rand() * arr.length) | 0];
    const skin = pick(this.skinMats);
    const outfit = rand();
    const shirtless = outfit < 0.12;
    const shirt = shirtless ? null : pick(this.shirtMats);
    const longSleeves = !shirtless && outfit > 0.55;
    const ti = (rand() * G.torso.length) | 0;
    // uneven slump: one shoulder hangs lower, the body leans to one side
    const dropSide = rand() < 0.5 ? -1 : 1;
    const drop = 0.4 + rand() * 0.6;
    const pants = pick(this.pantMats);
    const barefoot = rand() < 0.2;
    const mesh = (geo, mat, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      return m;
    };
    const group = (parent, x = 0, y = 0, z = 0) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      return g;
    };

    const root = new THREE.Group();
    const body = group(root);
    const hips = group(body, 0, 0.95, 0);

    // legs: hip -> knee -> ankle
    const legs = [-1, 1].map((sx) => {
      const leg = group(hips, sx * 0.095, -0.03, 0);
      leg.add(mesh(G.thigh, skin));
      leg.add(mesh(pick(G.thighPants), pants));
      const knee = group(leg, 0, -0.45, 0);
      knee.add(mesh(G.shin, skin));
      knee.add(mesh(pick(G.shinPants), pants)); // each leg shredded differently
      knee.add(mesh(G.shoe, barefoot ? skin : this.bootMat, 0, -0.42, 0));
      return { leg, knee };
    });

    const torso = group(hips);
    torso.add(mesh(G.torso[ti], skin));
    torso.add(mesh(G.pantsTop[ti], pants));
    if (shirt) torso.add(mesh(pick(G.shirt[ti]), shirt));

    // arms: shoulder -> elbow -> wrist
    const arms = [-1, 1].map((sx) => {
      const arm = group(torso, sx * 0.205, 0.53 - (sx === dropSide ? 0.035 * drop : 0), 0.075);
      arm.add(mesh(G.shoulder, skin));
      arm.add(mesh(G.upper, skin));
      const elbow = group(arm, 0, -0.29, 0);
      elbow.add(mesh(G.fore, skin));
      if (shirt) {
        arm.add(mesh(G.shoulderCloth, shirt));
        // sometimes a sleeve has been torn clean off
        const ripped = rand() < 0.22;
        arm.add(mesh(ripped ? G.sleeve[0] : longSleeves ? G.sleeve[2] : pick(G.sleeve.slice(0, 2)), shirt));
        if (longSleeves && !ripped) elbow.add(mesh(pick(G.cuff), shirt));
      }
      const wrist = group(elbow, 0, -0.255, 0);
      const hand = mesh(G.hand, skin);
      if (sx > 0) hand.scale.x = -1;
      wrist.add(hand);
      return { arm, elbow, wrist };
    });

    const neck = group(torso, 0, 0.615, 0.095);
    neck.add(mesh(G.neck, skin));
    const head = group(neck, 0, 0.07, 0.005);
    const headMesh = mesh(pick(G.head), skin, 0, 0.11, 0);
    headMesh.scale.setScalar(1.12);
    head.add(headMesh);
    const mouth = mesh(G.mouth, this.mouthMat, 0, 0.055, 0.045);
    head.add(mouth);
    const jaw = group(head, 0, 0.065, 0.0);
    jaw.rotation.x = 0.3 + rand() * 0.25; // hanging open
    jaw.add(mesh(G.jaw, skin, 0, 0, 0.03));
    const teethLower = mesh(G.teeth, this.teethMat, 0, -0.004, 0.032);
    jaw.add(teethLower);
    const teethUpper = mesh(G.teeth, this.teethMat, 0, 0.068, 0.034);
    head.add(teethUpper);
    // Face interior: mouth cavity, both tooth rows, irises and their glows.
    // These are a handful of pixels past ~16 m, but each one is a draw call in
    // the colour pass, the AO pass and the shadow pass (see update()).
    const faceParts = [mouth, teethLower, teethUpper];
    const eyes = new THREE.Group();
    // The socket carve pulls the skull surface in to about z 0.07, and the
    // brow ridge sits in front of it, so eyes at ±0.031/0.078 were buried in
    // the head and read as two dark hollows. Narrower, further out: the iris
    // shows inside the socket instead of hiding behind the brow.
    eyes.add(mesh(G.eye, this.eyeMat, -0.026, 0.128, 0.104));
    eyes.add(mesh(G.eye, this.eyeMat, 0.026, 0.128, 0.104));
    head.add(eyes);
    const glow = new THREE.Group();
    for (const x of [-0.026, 0.026]) {
      const s = new THREE.Sprite(this.eyeGlowMat);
      s.position.set(x, 0.131, 0.118);
      s.scale.setScalar(0.05);
      s.raycast = () => {}; // glows are never a weapon hit target
      glow.add(s);
    }
    head.add(glow);
    const stump = mesh(G.stump, this.stumpMat, 0, 0.085, 0);
    stump.visible = false;
    neck.add(stump);

    // Shadow casting: skip parts that are hidden under clothing (the garment
    // casts the shadow) and tiny face parts. Saves shadow-pass draw calls.
    root.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      if (g === G.thigh || g === G.mouth || g === G.teeth || g === G.eye || g === G.jaw) o.castShadow = false;
      if (shirt && (g === G.torso[ti] || g === G.shoulder)) o.castShadow = false;
    });

    const s = 0.92 + rand() * 0.18;
    root.scale.setScalar(s);
    return {
      root, body, hips, torso, neck, head, jaw, stump, eyes, glow, faceParts, scale: s,
      dropSide, drop, lean: (rand() - 0.5) * 0.18 + dropSide * drop * 0.05,
      headTilt: (rand() - 0.5) * 0.5,
      // a dragging, injured leg (most walkers have one; runners barely)
      limp: rand() < 0.75 ? 0.45 + rand() * 0.55 : 0, limpSide: rand() < 0.5 ? -1 : 1,
      legL: legs[0].leg, legR: legs[1].leg, kneeL: legs[0].knee, kneeR: legs[1].knee,
      armL: arms[0].arm, armR: arms[1].arm, elbowL: arms[0].elbow, elbowR: arms[1].elbow,
      wristL: arms[0].wrist, wristR: arms[1].wrist
    };
  }
  spawn(x, z, { health, speed, type, damage }, rand = Math.random) {
    const lookSeed = (rand() * 2147483647) | 0;
    rand = mulberry32(lookSeed);
    // A critter is built by vermin.js and names its own joints, so the AI,
    // gore and hit code works off z.channels / z.upper / z.lower for both
    // body plans: an arm or a spider's third left leg is the same kind of
    // thing to this file.
    const V = VERMIN[type];
    const critter = !!V;
    const parts = critter ? this.vermin.build(type, rand) : this.build(rand);
    if (type === 'brute') {
      // Hulking variant: bigger, darker, burning red eyes.
      parts.scale = 1.4 + rand() * 0.1;
      parts.root.scale.setScalar(parts.scale);
      parts.eyes.children.forEach((e) => { e.material = this.bruteEyeMat; e.scale.setScalar(1.3); });
      parts.glow.children.forEach((e) => { e.material = this.bruteEyeGlowMat; e.scale.setScalar(0.05); });
    }
    const channels = critter ? V.legs : LIMBS;
    const upper = critter ? parts.upper
      : { armL: parts.armL, armR: parts.armR, legL: parts.legL, legR: parts.legR };
    const lower = critter ? parts.lower
      : { armL: parts.elbowL, armR: parts.elbowR, legL: parts.kneeL, legR: parts.kneeR };
    const limbLen = critter ? parts.limbLen : { armL: 0.26, armR: 0.26, legL: 0.42, legR: 0.42 };
    const limbR = critter ? parts.limbR : { armL: 0.075, armR: 0.075, legL: 0.1, legR: 0.1 };
    const stumpK = critter ? parts.stumpK : { armL: 1, armR: 1, legL: 1.35, legR: 1.35 };
    const map = (make) => Object.fromEntries(channels.map((c) => [c, make(c)]));
    const ground = this.world.getHeight(x, z);
    // The body starts buried and rises: 1.9 m for a person, less for an
    // animal whose back is already low to the ground (see VERMIN[kind].rise).
    parts.root.position.set(x, ground - (critter ? V.rise : 1.9), z);
    this.group.add(parts.root);
    const V3 = () => new THREE.Vector3();
    const zb = {
      ...parts,
      critter,
      // every per-kind number the AI and hit code read (see enemies.js)
      hit: ENEMIES[type],
      // the lens material a wound must never stick to (see addWound)
      eyeMat: critter ? this.vermin.eyeMat : this.eyeMat,
      channels,
      // which channels are legs: losing one makes a person a crawler and
      // leaves a critter limping on the rest
      legChannels: critter ? channels : LIMBS.slice(2),
      lookSeed,
      pos: new THREE.Vector3(x, ground, z),
      yaw: rand() * Math.PI * 2,
      health,
      maxHealth: health,
      speed,
      type,
      damage,
      state: 'rising',
      t: 0,
      phase: rand() * 10,
      seed: rand() * 100,
      groanT: 1 + rand() * 5,
      flinch: 0,
      attackT: 0,
      attacked: false,
      resume: null,
      // the wind-up the strike animation reads (see Vermin.strike)
      hitAt: critter ? V.hitAt : 0,
      // stuck detection / detours
      checkT: 1,
      lastDist: Infinity,
      detourT: 0,
      detourSide: 1,
      farT: 0,
      // base: the window it's headed for
      window: null,
      tearT: 0,
      tearAnim: 0,
      climbT: 0,
      // a hound comes in a pack: the second one runs in on your far side
      flank: critter && type === 'hound' ? (rand() < 0.5 ? -1 : 1) : 0,
      // gore + hit reactions
      lost: map(() => false),
      limbDmg: map(() => 0),
      wounds: 0,
      bleed: [],
      crawler: false,
      cripple: false,
      faceVisible: true,  // mouth/teeth LOD state (see update)
      stareVisible: true, // iris + eye-glow LOD state
      crawlK: 0,
      twist: 0,
      headSnap: 0,
      kick: map(() => 0),
      // hit volumes (world space)
      headC: V3(),
      bodyA: V3(),
      bodyB: V3(),
      upper,
      lower,
      limbLen,
      limbR,
      stumpK,
      limbA: map(() => V3()),
      limbB: map(() => V3()),
      lastHitBy: null,
      // how tall the body is (loft and wall clearance checks) and where its
      // middle sits, which is what blasts and grenade clouds aim at
      stature: critter ? V.stature : 1.7,
      rise: critter ? V.rise : 1.9,
      riseDur: critter ? 0.9 : 1.4,
      coreY: critter ? V.coreY : 1,
      pushR: critter ? V.pushR : 0.74
    };
    this.list.push(zb);
    return zb;
  }

  get aliveCount() {
    let n = 0;
    for (const z of this.list) if (z.state !== 'dead') n++;
    return n;
  }

  clear() {
    for (const z of this.list) {
      this.group.remove(z.root);
      if (z.window?.busy === z) z.window.busy = null;
    }
    this.list = [];
    for (const g of this.gibs) this.gibGroup.remove(g.obj);
    this.gibs = [];
  }

  // Nearest zombie part hit by a ray within maxDist: head, body, or a limb.
  raycast(o, d, maxDist) {
    let best = null;
    for (const z of this.list) {
      if (z.state === 'dead') continue;
      // cheap bounding-sphere reject (around the torso, which moves when crawling)
      const cx = z.bodyB.x - o.x, cy = z.bodyB.y - o.y, cz = z.bodyB.z - o.z;
      const along = cx * d.x + cy * d.y + cz * d.z;
      if (along < -2 || along > maxDist + 2) continue;
      const perp2 = cx * cx + cy * cy + cz * cz - along * along;
      // A critter's sphere is smaller but has to still cover legs that reach
      // out on all sides, so it is keyed off the body plan rather than a
      // single radius constant.
      if (perp2 > (z.critter ? 2.4 : 3.2) * z.scale * z.scale) continue;

      const s = z.scale;
      const ok = (t) => (t > 0 && t < maxDist ? t : -1);
      // Radii come from the kind's own anchors (see ENEMIES),
      // so a shot at a spider's abdomen is judged by an abdomen-sized capsule.
      const th = z.head.visible ? ok(sphereHit(o, d, z.headC, z.hit.headR * s)) : -1;
      const tb = ok(capsuleHit(o, d, z.bodyA, z.bodyB, z.hit.bodyR * s));
      let hit = null;
      // The head wins near-ties: the torso capsule overlaps the neck a little.
      if (th > 0 && (tb < 0 || th <= tb + 0.12)) hit = { zombie: z, part: 'head', dist: th };
      else if (tb > 0) hit = { zombie: z, part: 'body', dist: tb };
      for (const p of z.channels) {
        const r = z.limbR[p] * s;
        const t = ok(capsuleHit(o, d, z.limbA[p], z.limbB[p], r));
        if (t > 0 && (!hit || t < hit.dist - (hit.part === 'head' ? 0.12 : 0))) hit = { zombie: z, part: p, dist: t };
      }
      if (hit && (!best || hit.dist < best.dist)) best = hit;
    }
    return best;
  }

  // Applies damage. Returns true when this hit killed the zombie.
  damage(z, amount, part, dir, point) {
    if (z.state === 'dead') return false;
    z.health -= amount;
    // Stagger scales with how big the hit was relative to its health pool:
    // a shotgun blast or headshot visibly rocks them, chip damage barely does.
    const frac = Math.min(1, amount / z.maxHealth);
    // A brute absorbs a hit; a light critter takes the same hit as a knock
    // sideways or a flip, which is what makes them hard to hit cleanly.
    const resist = z.hit.stagger;
    z.flinch = Math.min(1, z.flinch + (0.12 + frac * 1.6 + (part === 'head' ? 0.3 : 0)) * resist);
    if (dir && !z.crawler && z.state !== 'climb') {
      const push = (0.06 + frac * 0.5) * resist;
      z.pos.x += dir.x * push;
      z.pos.z += dir.z * push;
    }
    // directional reactions: head snaps back, torso twists toward the side
    // that was hit, a shot limb jerks
    if (part === 'head') z.headSnap = Math.min(1.2, z.headSnap + (0.5 + frac) * resist);
    else if (part === 'body' && point) {
      const rx = Math.cos(z.yaw), rz = -Math.sin(z.yaw);
      const side = Math.sign((point.x - z.bodyB.x) * rx + (point.z - z.bodyB.z) * rz) || 1;
      z.twist = THREE.MathUtils.clamp(z.twist + side * (0.2 + frac * 1.2) * resist, -0.7, 0.7);
    } else if (z.kick[part] !== undefined) z.kick[part] = 1;
    if (point && dir) this.addWound(z, part, point, dir);

    if (z.state === 'attack' && frac > 0.25 && !z.hit.armoured) z.state = z.resume || 'chase'; // big hits interrupt swings
    const killed = z.health <= 0;
    // Limbs come off once they've soaked enough damage — or to a big killing blow.
    if (z.lost[part] === false) {
      z.limbDmg[part] += amount;
      const thr = Math.max(70, z.maxHealth * 0.5);
      if (z.limbDmg[part] >= thr || (killed && amount >= z.maxHealth * 0.4 && Math.random() < 0.7)) this.sever(z, part, dir);
    }
    if (killed) {
      z.deathHead = part === 'head';
      if (z.deathHead) {
        z.head.visible = false;
        z.stump.visible = true;
      }
      this.startDeath(z, dir, frac);
      return true;
    }
    return false;
  }

  // --- gore ------------------------------------------------------------------
  // Bullet wound: find the real surface under the hit (raycast against the
  // part's meshes) and stick a glossy wound + blood smear on it.
  addWound(z, part, point, dir) {
    if (z.wounds >= 14) return;
    let g;
    if (part === 'head') g = z.head;
    else if (part === 'body') g = z.torso;
    else {
      // Channels are named per body plan (armL for a person, l3 for a spider's
      // fourth right leg), so the joint groups come out of the maps the
      // spawn record built rather than from a name pattern.
      const upper = z.upper[part], lower = z.lower[part];
      if (!upper || !lower) { g = z.torso; }
      else {
        const du = upper.getWorldPosition(this._a).distanceToSquared(point);
        const dl = lower.getWorldPosition(this._b).distanceToSquared(point);
        g = dl < du && lower.visible ? lower : upper;
      }
    }
    if (!g.visible) return;
    const rc = this.raycaster;
    rc.set(this._v.copy(point).addScaledVector(dir, -0.45), dir);
    rc.far = 1.0;
    const hits = rc.intersectObject(g, true).filter((h) => !h.object.userData.wound && h.object.visible && h.object.material !== z.eyeMat);
    if (!hits.length || !hits[0].face) return;
    const h = hits[0];
    const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
    g.updateWorldMatrix(true, false);
    const inv = new THREE.Matrix4().copy(g.matrixWorld).invert();
    const nl = n.transformDirection(inv);
    const w = new THREE.Group();
    w.userData.wound = true;
    w.position.copy(g.worldToLocal(h.point.clone()));
    w.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), nl);
    const r = 0.016 + Math.random() * 0.01;
    const smear = new THREE.Mesh(this.geo.wound, this.woundSmearMat);
    smear.scale.set(r * 2.4, r * (1.8 + Math.random()), r * 0.25);
    smear.rotation.z = Math.random() * 6.28;
    const core = new THREE.Mesh(this.geo.wound, this.woundCoreMat);
    core.scale.set(r, r, r * 0.45);
    smear.userData.wound = core.userData.wound = true;
    w.add(smear, core);
    g.add(w);
    z.wounds++;
  }

  // Tear a limb off at the elbow / knee (a critter's coxa or carpal joint):
  // hide it, leave a bloody stump, and throw a copy of it across the ground.
  // Losing a leg makes a person a crawler; a critter just limps.
  sever(z, part, dir) {
    if (!z.lost || z.lost[part] !== false) return;
    z.lost[part] = true;
    this.onSever?.(z, part);
    const joint = z.lower[part], parent = z.upper[part];
    joint.updateWorldMatrix(true, true);
    const gib = joint.clone(true);
    joint.matrixWorld.decompose(gib.position, gib.quaternion, gib.scale);
    this.gibGroup.add(gib);
    const v = new THREE.Vector3((Math.random() - 0.5) * 2, 2 + Math.random() * 2, (Math.random() - 0.5) * 2);
    if (dir) v.addScaledVector(dir, 2.5 + Math.random() * 2);
    this.gibs.push({ obj: gib, v, w: new THREE.Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 12), t: 0, rest: false });
    if (this.gibs.length > 24) this.gibGroup.remove(this.gibs.shift().obj);
    joint.visible = false;
    const stump = new THREE.Mesh(this.geo.limbStump, z.critter ? this.vermin.mats.shell : this.stumpMat);
    stump.position.copy(joint.position);
    stump.scale.setScalar(z.stumpK[part]);
    parent.add(stump);
    const wp = joint.getWorldPosition(new THREE.Vector3());
    this.effects?.blood(wp, dir || new THREE.Vector3(0, 1, 0), true);
    z.bleed.push({ obj: parent, local: joint.position.clone(), t: 2.5 });
    this.audio?.gore?.();
    if (z.legChannels.includes(part) && z.state !== 'dead') {
      if (z.critter) {
        // Three legs are enough for a hound and seven for a spider, so a
        // wounded critter keeps coming, just slower (VERMIN[kind].speedCut).
        z.cripple = true;
        z.speed = Math.min(z.speed, z.hit.speedCut);
      } else {
        z.crawler = true;
        z.crawlK = 0;
        z.speed = Math.min(z.speed, z.hit.crawlSpeed);
        z.limp = 0;
        if (z.state === 'attack') z.state = z.resume || 'chase';
      }
    }
  }

  updateGibs(dt) {
    for (let i = this.gibs.length - 1; i >= 0; i--) {
      const g = this.gibs[i];
      g.t += dt;
      const o = g.obj;
      if (!g.rest) {
        g.v.y -= 9.8 * dt;
        o.position.addScaledVector(g.v, dt);
        o.rotateX(g.w.x * dt);
        o.rotateY(g.w.y * dt);
        o.rotateZ(g.w.z * dt);
        const gy = this.world.getHeight(o.position.x, o.position.z) + 0.06;
        if (o.position.y < gy) {
          o.position.y = gy;
          g.v.y = Math.abs(g.v.y) * 0.25;
          g.v.x *= 0.5;
          g.v.z *= 0.5;
          g.w.multiplyScalar(0.5);
          if (g.v.lengthSq() < 0.3) g.rest = true;
        }
      }
      if (g.t > 9) o.position.y -= dt * 0.3;
      if (g.t > 11) {
        this.gibGroup.remove(o);
        this.gibs.splice(i, 1);
      }
    }
  }

  // --- death: a physically driven fall ----------------------------------------
  // The body pivots over its feet like a toppling pole (gravity accelerates it,
  // it bounces once on the ground), limbs swing loose toward random poses.
  startDeath(z, dir, frac) {
    z.state = 'dead';
    z.t = 0;
    if (z.window?.busy === z) z.window.busy = null;
    // A critter has no spine to topple over: Vermin owns its collapse pose
    // (see updateCritterDeath below for the timing and the sinking).
    if (z.critter) {
      this.vermin.startDeath(z, dir, frac);
      return;
    }
    let fx = dir ? dir.x : Math.random() - 0.5;
    let fz = dir ? dir.z : Math.random() - 0.5;
    const fl = Math.hypot(fx, fz) || 1;
    fx /= fl; fz /= fl;
    let type;
    if (z.crawler) type = 'flop';
    else if (z.deathHead) type = 'buckle';
    else if (frac > 0.75 && dir) type = 'blown';
    else type = ['back', 'back', 'forward', 'spin'][(Math.random() * 4) | 0];
    if (type === 'forward' || (type === 'buckle' && Math.random() < 0.5)) { fx = -fx; fz = -fz; }
    // rotation axis (world) = up x fallDir, expressed in the zombie's frame
    const ax = new THREE.Vector3(fz, 0, -fx).applyAxisAngle(new THREE.Vector3(0, 1, 0), -z.yaw).normalize();
    const R = (a, b) => a + Math.random() * (b - a);
    z.death = {
      type, axis: ax, th: 0, w: { blown: 3.4, back: 0.9, forward: 0.6, spin: 0.8, buckle: 0, flop: 0 }[type],
      slide: new THREE.Vector3(fx, 0, fz).multiplyScalar(type === 'blown' ? 2 + frac * 3 : 0),
      spin: type === 'spin' ? (Math.random() < 0.5 ? -1 : 1) * R(2.5, 4) : 0,
      armL: [R(-2.9, 0.4), R(-1.3, 0.1)], armR: [R(-2.9, 0.4), R(-0.1, 1.3)],
      legL: R(-0.3, 0.3), legR: R(-0.3, 0.3), kneeL: R(0, 0.7), kneeR: R(0, 0.7),
      head: R(-0.6, 0.6), headZ: R(-0.7, 0.7)
    };
  }

  updateDeath(z, dt, i) {
    const D = z.death;
    const lerp = (a, b, k) => a + (b - a) * Math.min(1, k);
    if (D.type !== 'flop') {
      let drop = 0;
      if (D.type === 'buckle') {
        // knees give out first, then the body tips over
        drop = ease(Math.min(1, z.t / 0.4));
        z.body.position.y = -0.42 * drop;
        z.kneeL.rotation.x = z.kneeR.rotation.x = 1.7 * drop;
        z.legL.rotation.x = z.legR.rotation.x = -0.9 * drop;
        if (z.t > 0.3 && D.w === 0) D.w = 0.6;
      }
      if (D.type !== 'buckle' || z.t > 0.3) {
        const lim = Math.PI / 2 * (D.type === 'buckle' ? 0.88 : 0.97);
        D.w += 9.8 * Math.sin(D.th + 0.08) * dt;
        D.th += D.w * dt;
        if (D.th >= lim) {
          D.th = lim;
          D.w = D.w > 1.2 ? -D.w * 0.22 : 0;
        }
      }
      z.body.quaternion.setFromAxisAngle(D.axis, D.th);
      if (D.type !== 'buckle') z.body.position.y = 0.12 * Math.sin(D.th);
      else z.body.position.y = -0.42 * drop + 0.3 * Math.sin(D.th) * drop;
      if (D.spin) {
        z.yaw += D.spin * dt * Math.max(0, 1 - D.th / 1.5);
      }
      if (D.slide.lengthSq() > 1e-4) {
        z.pos.addScaledVector(D.slide, dt);
        D.slide.multiplyScalar(Math.exp(-4 * dt));
        z.pos.y = this.world.getHeight(z.pos.x, z.pos.z);
      }
      if (D.type !== 'buckle') {
        z.legL.rotation.x = lerp(z.legL.rotation.x, D.legL, dt * 4);
        z.legR.rotation.x = lerp(z.legR.rotation.x, D.legR, dt * 4);
        z.kneeL.rotation.x = lerp(z.kneeL.rotation.x, D.kneeL, dt * 4);
        z.kneeR.rotation.x = lerp(z.kneeR.rotation.x, D.kneeR, dt * 4);
      }
    } else {
      z.body.position.y = lerp(z.body.position.y, 0, dt * 4);
    }
    // limbs go loose
    z.armL.rotation.x = lerp(z.armL.rotation.x, D.armL[0], dt * 5);
    z.armL.rotation.z = lerp(z.armL.rotation.z, D.armL[1], dt * 5);
    z.armR.rotation.x = lerp(z.armR.rotation.x, D.armR[0], dt * 5);
    z.armR.rotation.z = lerp(z.armR.rotation.z, D.armR[1], dt * 5);
    const recoil = Math.sin(z.t * 16) * Math.exp(-z.t * 3);
    z.elbowL.rotation.x = lerp(z.elbowL.rotation.x, -0.3 + recoil * 0.8, dt * 7);
    z.elbowR.rotation.x = lerp(z.elbowR.rotation.x, -0.7 - recoil * 0.6, dt * 7);
    z.wristL.rotation.x = 0.34 + recoil * 0.55;
    z.wristR.rotation.x = -0.28 - recoil * 0.45;
    z.torso.rotation.y = lerp(z.torso.rotation.y, 0, dt * 4);
    z.torso.rotation.x = lerp(z.torso.rotation.x, 0, dt * 3);
    z.neck.rotation.x = lerp(z.neck.rotation.x, D.head, dt * 4);
    z.neck.rotation.z = lerp(z.neck.rotation.z, D.headZ, dt * 4);
    // A corpse's open mouth, teeth and glowing stare are not worth drawing
    // either; each flip happens once, not every frame.
    if (z.stareVisible !== false) {
      z.stareVisible = false;
      z.eyes.visible = false;
      z.glow.visible = false;
    }
    if (z.faceVisible !== false) {
      z.faceVisible = false;
      for (const o of z.faceParts) o.visible = false;
    }
    this.bleed(z, dt);
    let y = z.pos.y;
    if (z.t > 4) y -= (z.t - 4) * 0.45; // sink into the ground
    z.root.position.set(z.pos.x, y, z.pos.z);
    z.root.rotation.y = z.yaw;
    if (z.t > 6.5) {
      this.group.remove(z.root);
      this.list.splice(i, 1);
    }
  }

  // A critter's death: same clock as a person's (it sinks after four seconds
  // and is retired at 6.5), same gore and LOD bookkeeping, but the pose is
  // the collapse Vermin drives.
  updateCritterDeath(z, dt, i) {
    this.vermin.collapse(z, dt);
    z.pos.y = this.world.getHeight(z.pos.x, z.pos.z);
    this.bleed(z, dt);
    if (z.stareVisible !== false) {
      z.stareVisible = false;
      z.eyes.visible = false;
      z.glow.visible = false;
    }
    if (z.faceVisible !== false) {
      z.faceVisible = false;
      for (const o of z.faceParts) o.visible = false;
    }
    let y = z.pos.y;
    if (z.t > 4) y -= (z.t - 4) * 0.45; // sink into the ground
    z.root.position.set(z.pos.x, y, z.pos.z);
    z.root.rotation.y = z.yaw;
    this.updateHitVolumes(z);
    if (z.t > 6.5) {
      this.group.remove(z.root);
      this.list.splice(i, 1);
    }
  }

  bleed(z, dt) {
    for (const b of z.bleed) {
      if (b.t <= 0) continue;
      b.t -= dt;
      if (Math.random() < dt * 14) {
        const p = b.obj.localToWorld(this._v.copy(b.local));
        this.effects?.emit(p, { count: 2, color: [0.4, 0.015, 0.01], speed: 1.2, size: 0.05, life: 0.5, spread: 0.4 });
      }
    }
  }

  // --- AI ------------------------------------------------------------------------
  startClimb(z, W) {
    if (W.busy && W.busy !== z) return false;
    W.busy = z;
    z.state = 'climb';
    z.climbT = 0;
    return true;
  }

  update(dt, ctx) {
    // local = this computer's player (camera, sounds). In co-op each zombie
    // also has its own target: whichever living player is nearest.
    const { player: local, game, camera, effects, audio } = ctx;
    this.effects = effects;
    this.audio = audio;
    const world = this.world;
    const base = this.base;
    const right = this._a.setFromMatrixColumn(camera.matrixWorld, 0);
    const rightX = right.x, rightZ = right.z;
    // flat camera forward, for the "something is behind you" warning
    const fwdX = rightZ, fwdZ = -rightX;
    this.updateGibs(dt);

    for (let i = this.list.length - 1; i >= 0; i--) {
      const z = this.list[i];
      z.t += dt;
      z.grabCooldown = Math.max(0, (z.grabCooldown || 0) - dt);
      const player = ctx.target ? ctx.target(z) : local;
      const pz = zoneAt(player.pos.x, player.pos.z);
      const ground = world.getHeight(z.pos.x, z.pos.z);
      const oldX = z.pos.x, oldZ = z.pos.z;
      const deep = ground < WATER_LEVEL - 1.2;
      const dx = player.pos.x - z.pos.x;
      const dz = player.pos.z - z.pos.z;
      const dist = Math.hypot(dx, dz);
      const sameFloor = Math.abs(player.pos.y - z.pos.y) < 1.15;

      // Face-detail LOD: the mouth cavity and both tooth rows are a handful of
      // pixels past 16 m, but each is a draw call in the colour pass and the
      // SSAO normal pass. The irises and their glows are kept much longer (45
      // m) on purpose - the glowing stare is meant to read across the compound.
      // Only touched when a state actually flips.
      const detail = dist < this.faceDetailDist;
      if (z.faceVisible !== detail) {
        z.faceVisible = detail;
        for (const o of z.faceParts) o.visible = detail;
      }
      const stare = dist < this.stareDist;
      if (z.stareVisible !== stare) {
        z.stareVisible = stare;
        z.eyes.visible = stare;
        z.glow.visible = stare;
      }

      if (z.state === 'dead') {
        if (z.critter) this.updateCritterDeath(z, dt, i);
        else this.updateDeath(z, dt, i);
        continue;
      }
      this.bleed(z, dt);

      if (z.state === 'rising') {
        // A critter is already low, so it clears the hole it came out of
        // faster than a person rises out of the ground (see riseDur).
        const k = Math.min(1, z.t / z.riseDur);
        z.pos.y = ground;
        z.root.position.set(z.pos.x, ground - z.rise * (1 - k) * (1 - k), z.pos.z);
        const tx = z.window ? z.window.out.x - z.pos.x : dx;
        const tz = z.window ? z.window.out.z - z.pos.z : dz;
        z.yaw = Math.atan2(tx, tz);
        z.root.rotation.y = z.yaw;
        if (z.critter) {
          this.vermin.rise(z, k);
        } else {
          z.armL.rotation.x = -2.8 + k * 1.3;
          z.armR.rotation.x = -2.6 + k * 1.2;
          z.torso.rotation.x = 0.5 * (1 - k);
        }
        if (Math.random() < dt * 14) effects.dirt(new THREE.Vector3(z.pos.x + (Math.random() - 0.5) * 0.6, ground + 0.05, z.pos.z + (Math.random() - 0.5) * 0.6), new THREE.Vector3(0, 1, 0));
        if (k >= 1) z.state = z.window ? 'approach' : 'chase';
        this.updateHitVolumes(z);
        continue;
      }

      // --- getting in: a hound scrambles through a cleared window, a spider
      // takes the wall above the boards (see VERMIN[kind].over)
      if (z.state === 'climb') {
        const W = z.window;
        const dur = z.crawler ? 1.4 : z.hit.climbDur;
        z.climbT += dt;
        const k = Math.min(1, z.climbT / dur);
        const e = ease(k);
        z.pos.lerpVectors(W.out, W.in, e);
        const gy = world.getHeight(z.pos.x, z.pos.z);
        z.pos.y = gy;
        z.yaw = Math.atan2(-W.nx, -W.nz);
        z.root.position.set(z.pos.x, gy + Math.sin(k * Math.PI) * (z.crawler ? 0.35 : z.hit.climbHop), z.pos.z);
        z.root.rotation.y = z.yaw;
        if (z.critter) {
          this.vermin.crest(z, k);
        } else {
          this.animate(z, dt, 1);
          if (!z.crawler) {
            // haul itself over the sill: lean in, arms forward, knees up
            z.torso.rotation.x += Math.sin(k * Math.PI) * 0.7;
            z.armL.rotation.x = z.armR.rotation.x = -1.4 - Math.sin(k * Math.PI) * 0.6;
            z.kneeL.rotation.x = z.kneeR.rotation.x = 0.4 + Math.sin(k * Math.PI) * 1.2;
            z.legL.rotation.x = z.legR.rotation.x = -Math.sin(k * Math.PI) * 0.9;
          }
        }
        if (k >= 1) {
          W.busy = null;
          z.window = null;
          z.state = 'chase';
        }
        this.updateHitVolumes(z);
        continue;
      }

      let speed = z.speed * (deep ? 0.45 : 1) * (1 - Math.min(1, z.flinch) * 0.5);
      const zz = zoneAt(z.pos.x, z.pos.z);

      // Outside the walls without a window to go for (e.g. respawned): pick one.
      if ((z.state === 'chase' || z.state === 'attack') && zz < 0 && base) {
        z.window = base.nearestWindow(z.pos);
        if (z.window) z.state = 'approach';
      }

      // Lost far away (stuck behind terrain, wandered off): bring it back.
      z.farT = dist > 70 ? z.farT + dt : 0;
      if (z.farT > 8) {
        const s = game.findSpawn?.(Math.random, true);
        if (s) {
          z.pos.set(s.x, world.getHeight(s.x, s.z), s.z);
          z.window = s.window;
          z.state = 'rising';
          z.t = 0;
          z.farT = 0;
          continue;
        }
      }

      // --- where is it heading?
      let tx = player.pos.x, tz = player.pos.z;
      let direct = true;
      let faceYaw = null;
      const W = z.window;
      if (z.state === 'approach' && W) {
        tx = W.out.x; tz = W.out.z;
        direct = false;
        if (Math.hypot(W.out.x - z.pos.x, W.out.z - z.pos.z) < 0.6) {
          // A spider never touches the boards: it climbs the outside face of
          // the wall and pours over the crest, so a boarded-up window is no
          // defence against it (see VERMIN[kind].over).
          if (base.boardsLeft(W) > 0 && !z.hit.over) { z.state = 'breach'; z.tearT = 0; }
          else this.startClimb(z, W);
        }
      } else if (z.state === 'breach' && W) {
        tx = W.out.x; tz = W.out.z;
        direct = false;
        faceYaw = Math.atan2(-W.nx, -W.nz);
        if (base.boardsLeft(W) === 0) {
          this.startClimb(z, W);
        } else {
          z.tearT += dt;
          // seconds per board: a walker needs ~13 s to clear a full window,
          // a hound rips them off with its jaws in about half that time
          const tearEvery = z.hit.tearEvery * (z.crawler ? 1.4 : 1);
          if (z.tearT >= tearEvery) {
            z.tearT = 0;
            base.tearBoard(W);
            z.tearAnim = 0.45;
          }
        }
        // swipe at a player standing right at the window
        const reach = z.critter ? z.hit.reach : z.hit.breachReach;
        if (sameFloor && dist < reach && player.alive && z.state === 'breach') {
          z.state = 'attack';
          z.resume = 'breach';
          z.attackT = 0;
          z.attacked = false;
          if (z.critter) audio.critterWindup?.(z.type);
          else audio.zombieSwipe?.();
        }
      } else if (zz >= 0 && pz >= 0 && zz !== pz && base) {
        // different compound: head for the gate that leads toward the player
        const hop = base.route(zz, pz);
        if (hop) {
          const g = hop.gate;
          direct = false;
          if (Math.hypot(g.x - z.pos.x, g.z - z.pos.z) < 1.7) { tx = g.x + hop.into.x * 3; tz = g.z + hop.into.z * 3; }
          else { tx = g.x; tz = g.z; }
        }
      }
      const stairs = z.state === 'chase' && world.buildings.route(z.pos, player.pos);
      if (stairs && direct) {
        tx = stairs.x;
        tz = stairs.z;
        direct = false;
      }

      // A hound pack does not pile up on one side of you: while it is still
      // far away the second one runs in on your far side (z.flank, set at
      // spawn), so two jaws close from opposite directions and backing off
      // takes only one of them. Inside three metres they come straight in.
      if (z.flank && direct && z.state === 'chase' && dist > 3.2) {
        const il = 1 / (dist || 1);
        tx = player.pos.x - dz * il * 1.3 * z.flank;
        tz = player.pos.z + dx * il * 1.3 * z.flank;
      }

      let mx = 0, mz = 0;
      const ddx = tx - z.pos.x, ddz = tz - z.pos.z;
      const dl = Math.hypot(ddx, ddz);
      if (dl > 0.01) { mx = ddx / dl; mz = ddz / dl; }

      // Stuck check: if it hasn't closed in over the last second, detour
      // sideways for a moment to get around whatever is in the way.
      z.checkT -= dt;
      if (z.checkT <= 0) {
        z.checkT = 1;
        if ((z.state === 'chase' || z.state === 'approach') && dl > 2.5 && z.lastDist - dl < speed * 0.25) {
          z.detourT = 1.3;
          z.detourSide = Math.random() < 0.5 ? -1 : 1;
        }
        z.lastDist = dl;
      }
      // Feelers: re-pick a few times a second the clear heading nearest the
      // target, so walls, trunks and stations are walked around, not into.
      if (z.state === 'chase' || z.state === 'approach') {
        z.feelT = (z.feelT ?? Math.random() * 0.15) - dt;
        if (z.feelT <= 0) {
          z.feelT = 0.15;
          z.feelA = clearHeading(world, z.pos, mx, mz, Math.min(3 * FEEL_STEP + 0.4, dl), z.feelSide || 1, z.stature);
          if (z.feelA) z.feelSide = Math.sign(z.feelA); // keep going round the same side
        }
        if (z.feelA) {
          const c = Math.cos(z.feelA), s = Math.sin(z.feelA);
          [mx, mz] = [mx * c - mz * s, mx * s + mz * c];
        }
      } else {
        z.feelA = 0;
      }
      if (z.detourT > 0 && z.state !== 'breach') {
        z.detourT -= dt;
        const a = 1.2 * z.detourSide;
        const c = Math.cos(a), s = Math.sin(a);
        [mx, mz] = [mx * c - mz * s, mx * s + mz * c];
      }

      // Look-ahead avoidance: steer around trunks/rocks before touching them.
      for (const c of world.nearColliders(z.pos.x, z.pos.z)) {
        if (c.y !== undefined && (z.pos.y >= c.y + c.top - 0.01 || z.pos.y + z.stature <= c.y)) continue;
        const cx = c.x - z.pos.x;
        const cz = c.z - z.pos.z;
        const ahead = cx * mx + cz * mz;
        if (ahead <= 0 || ahead > c.r + 1.6) continue;
        // Left-hand perpendicular of the heading is (-mz, mx); latL > 0 means
        // the obstacle sits to the left, so steer right (and vice versa).
        const latL = -cx * mz + cz * mx;
        const clear = c.r + 0.45;
        if (Math.abs(latL) < clear) {
          const k = (1 - Math.abs(latL) / clear) * 1.5 * (latL >= 0 ? -1 : 1);
          const lx = -mz, lz = mx;
          mx += lx * k;
          mz += lz * k;
        }
      }
      // separation from other zombies (not while tearing at a window)
      if (z.state !== 'breach') {
        for (const o of this.list) {
          if (o === z || o.state === 'dead' || o.state === 'climb') continue;
          if (Math.abs(o.pos.y - z.pos.y) > 1.15) continue;
          const ox = z.pos.x - o.pos.x;
          const oz = z.pos.z - o.pos.z;
          const d2 = ox * ox + oz * oz;
          if (d2 < 0.81 && d2 > 1e-5) {
            const d = Math.sqrt(d2);
            mx += (ox / d) * (0.9 - d) * 2.2;
            mz += (oz / d) * (0.9 - d) * 2.2;
          }
        }
      }
      const ml = Math.hypot(mx, mz) || 1;
      mx /= ml; mz /= ml;

      if (z.state === 'chase' || z.state === 'approach') {
        if (!direct || dist > (z.crawler ? 0.9 : z.critter ? 0.8 : 1.05)) {
          z.pos.x += mx * speed * dt;
          z.pos.z += mz * speed * dt;
        }
        const reach = z.crawler ? 1.5 : z.hit.reach;
        // attack only in the same compound (never through a wall)
        if (z.state === 'chase' && sameFloor && dist < reach && player.alive && zz === pz) {
          z.state = 'attack';
          z.resume = null;
          z.attackT = 0;
          z.attacked = false;
          z.grabbing = !!z.hit.grabs && !z.crawler && !z.lost.armL && !z.lost.armR && !z.grabCooldown;
          z.grabVictim = z.grabbing ? player : null;
          z.latched = false;
          // wind-up: an audible warning before the hit lands, voiced by the
          // kind that is swinging (a hound's snap, a spider's click rattle)
          if (z.critter) audio.critterWindup?.(z.type);
          else audio.zombieSwipe?.();
        }
      } else if (z.state === 'attack') {
        // Telegraphed swing: arms rear back, short lunge, then the hit lands —
        // only if you're still in reach and in front of it (back off to dodge).
        // A critter telegraphs the same way with its whole body: a hound
        // cracks its jaw and drives the lunge in, a spider rears and stabs.
        z.attackT += dt;
        const hitAt = z.grabbing ? z.hit.grabHitAt : z.hit.hitAt;
        z.hitAt = hitAt; // the strike animation reads this (see Vermin.strike)
        if (z.grabbing && z.attackT > 0.35 && !z.latched) {
          z.latched = true;
          z.grabCooldown = 8;
          if (player === z.grabVictim && sameFloor && zz === pz && dist < 1.85 && player.alive
              && !z.lost.armL && !z.lost.armR) {
            if (ctx.grab) ctx.grab(player, z.pos);
            else game.grabPlayer(z.pos);
          }
        }
        if (!z.resume && z.attackT > hitAt * 0.5 && z.attackT < hitAt && dist > 0.85 && !z.crawler) {
          const lunge = z.hit.lunge;
          z.pos.x += mx * lunge * dt;
          z.pos.z += mz * lunge * dt;
        }
        if (!z.attacked && z.attackT > hitAt) {
          z.attacked = true;
          const fx = Math.sin(z.yaw), fz = Math.cos(z.yaw);
          const facing = dist > 0.01 ? (dx * fx + dz * fz) / dist : 1;
          const range = z.crawler ? 1.7 : z.hit.range;
          if (sameFloor && dist < range && facing > 0.4 && player.alive && (!z.grabbing || player === z.grabVictim)) {
            const amount = z.damage * (z.crawler ? 0.6 : 1);
            if (ctx.hurt) ctx.hurt(player, amount, z.pos);
            else game.damagePlayer(amount, z.pos);
          }
        }
        if (z.attackT > hitAt + 0.45) {
          z.state = z.resume || 'chase'; z.resume = null;
          z.grabbing = false;
          z.grabVictim = null;
        }
      }

      // trunks, boulders, stations, and the compound walls
      if (z.state !== 'breach') {
        for (const c of world.nearColliders(z.pos.x, z.pos.z)) {
          // A critter is short, so it passes under lofts and railings that
          // a person would be stopped by: the clearance test uses its own
          // height (see VERMIN[kind].stature).
          if (c.y !== undefined && (z.pos.y >= c.y + c.top - 0.01 || z.pos.y + z.stature <= c.y)) continue;
          const ox = z.pos.x - c.x;
          const oz = z.pos.z - c.z;
          const min = c.r + 0.3;
          const d2 = ox * ox + oz * oz;
          if (d2 < min * min && d2 > 1e-6) {
            const d = Math.sqrt(d2);
            // slide around: push out and nudge tangentially
            z.pos.x = c.x + (ox / d) * min - (oz / d) * 0.02;
            z.pos.z = c.z + (oz / d) * min + (ox / d) * 0.02;
          }
        }
        world.pushOutWalls?.(z.pos, 0.3);
        world.buildings.blockStairSides(z.pos, oldX, oldZ, 0.27);
      } else if (W) {
        // hold position at the window
        z.pos.x += (W.out.x - z.pos.x) * Math.min(1, dt * 6);
        z.pos.z += (W.out.z - z.pos.z) * Math.min(1, dt * 6);
      }
      z.pos.x = THREE.MathUtils.clamp(z.pos.x, -195, 195);
      z.pos.z = THREE.MathUtils.clamp(z.pos.z, -195, 195);
      z.pos.y = world.floorAt(z.pos);

      const targetYaw = faceYaw ?? ((direct && !z.feelA) || z.state === 'attack' ? Math.atan2(dx, dz) : Math.atan2(mx, mz));
      let dy = targetYaw - z.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      z.yaw += dy * Math.min(1, dt * (z.crawler ? 3 : 6));
      z.root.position.copy(z.pos);
      z.root.rotation.y = z.yaw;

      if (z.critter) this.vermin.gait(z, dt, speed);
      else this.animate(z, dt, speed);
      this.updateHitVolumes(z);

      this.sounds(z, dt, local, camera, audio);
    }
  }

  // Footsteps, the "behind you" snarl and groans, as heard by this computer's
  // player. Used by the AI loop and by co-op puppets.
  sounds(z, dt, local, camera, audio) {
    if (!audio) return;
    const right = this._b.setFromMatrixColumn(camera.matrixWorld, 0);
    const dx = z.pos.x - local.pos.x, dz = z.pos.z - local.pos.z;
    const near = Math.hypot(dx, dz);
    const side = near > 0.1 ? THREE.MathUtils.clamp((dx * right.x + dz * right.z) / near, -1, 1) : 0;
    const half = Math.floor(z.phase / Math.PI);
    if (half !== z.stepHalf) {
      z.stepHalf = half;
      if (near < 18 && (z.state === 'chase' || z.state === 'approach')) audio.zombieStep?.(near, side, z.type, z.crawler);
    }
    if (near > 7) z.warned = false;
    else if (!z.warned && near < 4.5 && local.alive && (z.state === 'chase' || z.state === 'attack') && zoneAt(z.pos.x, z.pos.z) === zoneAt(local.pos.x, local.pos.z)) {
      const ahead = (dx * right.z - dz * right.x) / Math.max(near, 0.1);
      if (ahead < -0.25 && audio.behindWarning?.(side)) z.warned = true;
    }
    z.groanT -= dt;
    if (z.groanT <= 0) {
      // A critter keeps its voice on you more often than a shuffling zombie
      // does: a hound pants as it runs and a spider rasps constantly, which
      // is what tells you one of them is under your feet.
      z.groanT = z.critter ? (z.type === 'spider' ? 1.4 + Math.random() * 2.2 : 2 + Math.random() * 3)
        : 3 + Math.random() * 6;
      if (near < 40) audio.zombieGroan?.(near, side, z.type);
    }
  }

  // Co-op guests: move and animate zombies the host is simulating.
  updatePuppets(dt, { player, camera, effects, audio }) {
    this.effects = effects;
    this.audio = audio;
    this.updateGibs(dt);
    const k = 1 - Math.exp(-14 * dt);
    for (let i = this.list.length - 1; i >= 0; i--) {
      const z = this.list[i];
      z.t += dt;
      if (z.state === 'dead') {
        if (z.critter) this.updateCritterDeath(z, dt, i);
        else this.updateDeath(z, dt, i);
        continue;
      }
      this.bleed(z, dt);
      const n = z.net;
      if (!n) continue;
      z.root.position.lerp(n.pos, k);
      z.pos.copy(z.root.position);
      z.yaw += Math.atan2(Math.sin(n.yaw - z.yaw), Math.cos(n.yaw - z.yaw)) * k;
      z.root.rotation.y = z.yaw;
      if (z.state === 'attack') z.attackT += dt;
      if (z.state === 'rising') {
        if (z.critter) this.vermin.rise(z, Math.min(1, z.t / z.riseDur));
        else z.armL.rotation.x = z.armR.rotation.x = -2.2;
        if (Math.random() < dt * 10) effects.dirt(z.pos.clone().setY(z.pos.y + 0.05), new THREE.Vector3(0, 1, 0));
      } else if (z.critter) this.vermin.gait(z, dt, z.state === 'breach' ? 0 : z.speed);
      else this.animate(z, dt, z.state === 'breach' ? 0 : z.speed);
      this.updateHitVolumes(z);
      this.sounds(z, dt, player, camera, audio);
    }
  }

  animate(z, dt, speed) {
    z.flinch = Math.max(0, z.flinch - dt * 3);
    z.twist *= Math.exp(-dt * 5);
    z.headSnap *= Math.exp(-dt * 6);
    z.tearAnim = Math.max(0, z.tearAnim - dt);
    for (const p of LIMBS) z.kick[p] *= Math.exp(-dt * 7);
    if (z.crawler) { this.animateCrawl(z, dt, speed); return; }

    const runner = z.type === 'runner' || z.type === 'sprinter';
    const brute = z.type === 'brute';
    z.phase += dt * (runner ? speed * 1.9 : brute ? speed * 1.6 + 0.5 : speed * 3.2 + 1);
    // Limp: the gait cycle is warped so the bad leg spends less time
    // bearing weight (a quick hop off it), it swings short with a stiff knee,
    // the foot turns out and drags, and the hips drop when it takes the load.
    const limp = z.limp * (runner ? 0.3 : brute ? 0.6 : 1);
    const side = z.limpSide; // -1: left leg is the bad one
    const ph = z.phase + limp * 0.5 * Math.sin(z.phase) * side;
    const sp = Math.sin(ph);
    const amp = runner ? 0.85 : brute ? 0.55 : 0.45;
    const badL = side < 0 ? 1 - limp * 0.55 : 1;
    const badR = side > 0 ? 1 - limp * 0.55 : 1;
    z.legL.rotation.x = sp * amp * badL - z.kick.legL * 0.5;
    z.legR.rotation.x = -sp * amp * badR - z.kick.legR * 0.5;
    z.legL.rotation.y = side < 0 ? -limp * 0.3 : 0;
    z.legR.rotation.y = side > 0 ? limp * 0.3 : 0;
    z.legL.rotation.z = side < 0 ? -limp * 0.07 : 0;
    z.legR.rotation.z = side > 0 ? limp * 0.07 : 0;
    // knees flex as each leg swings through (and buckle when shot)
    const kneeAmp = runner ? 1.1 : brute ? 0.7 : 0.55;
    z.kneeL.rotation.x = 0.12 + Math.max(0, Math.sin(ph + 1.3)) * kneeAmp * (side < 0 ? 1 - limp * 0.75 : 1) + z.kick.legL * 0.9;
    z.kneeR.rotation.x = 0.12 + Math.max(0, Math.sin(ph + 1.3 + Math.PI)) * kneeAmp * (side > 0 ? 1 - limp * 0.75 : 1) + z.kick.legR * 0.9;
    // weight on the bad leg (its stance half of the cycle) -> hips sag that way
    const onBad = Math.max(0, -sp * side);
    const legHit = Math.max(z.kick.legL, z.kick.legR);
    z.hips.position.y = 0.95 + Math.abs(sp) * (runner ? 0.06 : 0.035) - onBad * limp * 0.045 - legHit * 0.12;
    z.hips.rotation.z = -side * onBad * limp * 0.09 + (z.kick.legL - z.kick.legR) * 0.15;
    z.torso.rotation.x = (runner ? 0.42 : 0.2) + Math.sin(ph * 2) * 0.03 - z.flinch * 0.5;
    z.torso.rotation.z = sp * (runner ? 0.05 : 0.1) + z.lean + side * onBad * limp * 0.12;
    z.torso.rotation.y = z.twist;
    z.neck.rotation.z = Math.sin(z.t * 0.9 + z.seed) * 0.22 + z.headTilt - z.lean * 0.6;
    // zombie posture: neck juts forward, head tilts up to stare at you
    z.neck.rotation.x = 0.28 - z.flinch * 0.4 - z.headSnap * 0.6;
    z.head.rotation.x = -0.5 - z.headSnap * 0.5;

    if (z.state === 'attack') {
      // Wind-up: arms rise high overhead and the body rears back; then a
      // fast downward slam at the moment the hit lands.
      const hitAt = z.grabbing ? z.hit.grabHitAt : z.hit.hitAt;
      const t = z.attackT;
      let arm;
      let lean;
      if (z.grabbing && t < 0.82) {
        arm = -1.42;
        lean = 0.15 - Math.max(0, t - 0.35) * 0.8;
      } else if (t < hitAt) {
        const k = t / hitAt;
        arm = -1.4 - k * k * 1.5; // up to about -2.9 (overhead)
        lean = -k * 0.25;
      } else {
        const k = Math.min(1, (t - hitAt) / 0.12);
        arm = -2.9 + k * 2.3; // slam down to -0.6
        lean = -0.25 + k * 0.7;
      }
      z.armL.rotation.x = arm;
      z.armR.rotation.x = arm + 0.1;
      z.torso.rotation.x += lean;
      // elbows cock back during the wind-up, snap straight on the slam
      const elb = t < hitAt ? -0.9 * (t / hitAt) : -0.9 + Math.min(1, (t - hitAt) / 0.12) * 0.8;
      z.elbowL.rotation.x = elb;
      z.elbowR.rotation.x = elb;
      z.wristL.rotation.x = z.wristR.rotation.x = z.grabbing ? -0.28 : elb * 0.3;
    } else if (z.state === 'breach') {
      // clawing at the boards, yanking one free every so often
      const yank = z.tearAnim > 0 ? Math.sin((1 - z.tearAnim / 0.45) * Math.PI) : 0;
      z.armL.rotation.x = -1.75 + Math.sin(z.t * 7) * 0.25 + yank * 1.1;
      z.armR.rotation.x = -1.65 + Math.sin(z.t * 7 + 2) * 0.25 + yank * 1.1;
      z.elbowL.rotation.x = -0.7 + Math.sin(z.t * 7) * 0.3 - yank * 0.6;
      z.elbowR.rotation.x = -0.7 + Math.sin(z.t * 7 + 2) * 0.3 - yank * 0.6;
      z.torso.rotation.x += 0.15 - yank * 0.35;
      z.legL.rotation.x = z.legR.rotation.x = 0;
    } else if (brute) {
      z.armL.rotation.x = -0.5 - Math.sin(ph) * 0.45;
      z.armR.rotation.x = -0.5 + Math.sin(ph) * 0.45;
      z.torso.rotation.z = Math.sin(ph) * 0.14; // heavy side-to-side lurch
    } else if (runner) {
      z.armL.rotation.x = -0.9 - Math.sin(ph) * 0.7;
      z.armR.rotation.x = -0.9 + Math.sin(ph) * 0.7;
    } else {
      z.armL.rotation.x = -1.35 + Math.sin(ph * 0.5 + 1) * 0.15;
      z.armR.rotation.x = -1.2 + Math.sin(ph * 0.5) * 0.15;
    }
    if (z.state !== 'attack' && z.state !== 'breach') {
      z.wristL.rotation.x = 0.12 + Math.sin(ph) * 0.17;
      z.wristR.rotation.x = 0.12 - Math.sin(ph) * 0.17;
      // reaching walkers keep elbows slightly bent; runners pump them
      const e = runner ? -1.0 : brute ? -0.5 : -0.35;
      z.elbowL.rotation.x = e + Math.sin(ph * 0.5 + 1) * 0.12;
      z.elbowR.rotation.x = e + Math.sin(ph * 0.5) * 0.12;
    }
    // shot arms get flung back
    z.armL.rotation.x += z.kick.armL * 0.9;
    z.armR.rotation.x += z.kick.armR * 0.9;
    // the dropped shoulder's arm hangs lower and wider
    z.armL.rotation.z = -0.1 - (z.dropSide < 0 ? z.drop * 0.14 : 0) - z.kick.armL * 0.4;
    z.armR.rotation.z = 0.12 + (z.dropSide > 0 ? z.drop * 0.14 : 0) + z.kick.armR * 0.4;
    if (z.state !== 'attack' && z.state !== 'breach' && !brute && !runner) {
      if (z.dropSide < 0) z.armL.rotation.x += z.drop * 0.55; else z.armR.rotation.x += z.drop * 0.55;
    }
    // a stumped arm hangs limp
    if (z.lost.armL) { z.armL.rotation.x = z.armL.rotation.x * 0.3 + 0.1; z.armL.rotation.z = -0.25; }
    if (z.lost.armR) { z.armR.rotation.x = z.armR.rotation.x * 0.3 + 0.1; z.armR.rotation.z = 0.25; }
    z.jaw.rotation.x = 0.35 + Math.sin(z.t * 2.3 + z.seed) * 0.12; // working jaw
  }

  // Legless crawler: face down, dragging itself along hand over hand, head
  // craned up to look at you.
  animateCrawl(z, dt, speed) {
    z.crawlK = Math.min(1, z.crawlK + dt / 0.6);
    const k = ease(z.crawlK);
    z.phase += dt * (speed * 3.2 + 0.6);
    const ph = z.phase;
    z.body.rotation.set(1.38 * k, 0, 0);
    z.body.position.set(0, 0.06 * k, -0.95 * k);
    z.hips.position.y = 0.95;
    z.hips.rotation.z = Math.sin(ph) * 0.08;
    z.torso.rotation.set(-z.flinch * 0.3, z.twist, Math.sin(ph) * 0.07);
    z.legL.rotation.set(0.1 + Math.sin(ph) * 0.12, 0, -0.08);
    z.legR.rotation.set(0.1 - Math.sin(ph) * 0.12, 0, 0.08);
    z.kneeL.rotation.x = 0.08 + Math.max(0, Math.sin(ph)) * 0.1;
    z.kneeR.rotation.x = 0.12 + Math.max(0, -Math.sin(ph)) * 0.1;
    // hand over hand: reach ahead (-2.9), plant and pull under the chest (-1.9)
    let aL = -2.4 - Math.sin(ph) * 0.5;
    let aR = -2.4 + Math.sin(ph) * 0.5;
    if (z.state === 'attack') {
      const t = z.attackT;
      aR = t < 0.5 ? -2.4 - (t / 0.5) * 0.7 : -3.1 + Math.min(1, (t - 0.5) / 0.12) * 1.4;
    }
    z.armL.rotation.set(aL * k + z.armL.rotation.x * (1 - k), 0, -0.35 * k);
    z.armR.rotation.set(aR * k + z.armR.rotation.x * (1 - k), 0, 0.35 * k);
    z.elbowL.rotation.x = -0.35 - Math.max(0, Math.sin(ph)) * 0.8;
    z.elbowR.rotation.x = -0.35 - Math.max(0, -Math.sin(ph)) * 0.8;
    z.neck.rotation.set(-0.85 * k + 0.28 * (1 - k) - z.headSnap * 0.4, 0, Math.sin(z.t * 0.9 + z.seed) * 0.2);
    z.head.rotation.x = -0.45 - z.headSnap * 0.4;
    z.jaw.rotation.x = 0.35 + Math.sin(z.t * 2.3 + z.seed) * 0.12;
  }

  updateHitVolumes(z) {
    z.root.updateMatrixWorld(true);
    const H = z.hit;
    // head sphere sits at the skull centre, whatever way the head is facing
    // (for a critter: a spider's plate, a hound's muzzle — see VERMIN)
    z.head.localToWorld(z.headC.set(H.head[0], H.head[1], H.head[2]));
    // torso capsule: pelvis -> upper chest, or along a carapace spine
    z.torso.localToWorld(z.bodyB.set(H.bodyB[0], H.bodyB[1], H.bodyB[2]));
    z.torso.localToWorld(z.bodyA.set(H.bodyA[0], H.bodyA[1], H.bodyA[2]));
    // limbs: shoulder -> hand, hip -> ankle, coxa -> claw (shortened when cut
    // off). The channel maps come from spawn(), so the same code walks a
    // person's four limbs and a spider's eight legs.
    for (const c of z.channels) {
      z.upper[c].getWorldPosition(z.limbA[c]);
      if (z.lost[c]) z.lower[c].getWorldPosition(z.limbB[c]);
      else z.lower[c].localToWorld(z.limbB[c].set(0, -z.limbLen[c], 0));
    }
  }
}
