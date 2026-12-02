// Weapons: stats, procedural first-person models (with gloved hands), and the
// WeaponSystem that handles firing (hitscan + plasma projectiles), recoil,
// aim-down-sights, reloading, switching, melee and the weapon flashlight.
import * as THREE from 'three';
import { buildGun, updateArms, gunMaterials, pulseForged, buildThrowable } from './gunmodels.js';

// spread / adsSpread: cone half-angle in radians. adsSpeed: how fast the
// sights come up (higher = snappier). Recoil lives in RECOIL below.
// reserve is the maximum spare ammo for each weapon.
export const WEAPONS = {
  pistol: {
    name: 'P-11 Sidearm', damage: 55, rpm: 450, auto: false, mag: 10, reserve: 90, reload: 1.0,
    spread: 0.01, adsSpread: 0.0012, pellets: 1, range: 120, headMult: 2.6, zoom: 1.15,
    adsSpeed: 20, sound: 'pistol', price: 0
  },
  smg: {
    name: 'Vandal SMG', damage: 38, rpm: 750, auto: true, mag: 32, reserve: 192, reload: 1.35,
    spread: 0.024, adsSpread: 0.005, pellets: 1, range: 80, headMult: 2.2, zoom: 1.2,
    adsSpeed: 18, sound: 'smg', price: 1000
  },
  shotgun: {
    name: 'Brute 12', damage: 36, rpm: 80, auto: false, mag: 6, reserve: 48, reload: 2.4, perShell: 0.3,
    spread: 0.075, adsSpread: 0.045, pellets: 9, range: 45, headMult: 1.6, zoom: 1.1,
    falloff: [9, 32], adsSpeed: 15, sound: 'shotgun', price: 1250
  },
  rifle: {
    name: 'Warden AR', damage: 66, rpm: 560, auto: true, mag: 30, reserve: 150, reload: 1.45,
    spread: 0.019, adsSpread: 0.0012, pellets: 1, range: 160, headMult: 3, zoom: 1.55,
    adsSpeed: 15, sound: 'rifle', price: 1400
  },
  dmr: {
    name: 'Longbow DMR', damage: 155, rpm: 230, auto: false, mag: 12, reserve: 72, reload: 1.5,
    spread: 0.012, adsSpread: 0.0004, pellets: 1, range: 220, headMult: 3, zoom: 2.4,
    adsSpeed: 12, sound: 'dmr', price: 1750
  },
  lmg: {
    name: 'Hailstorm LMG', damage: 75, rpm: 590, auto: true, mag: 60, reserve: 240, reload: 2.2,
    spread: 0.03, adsSpread: 0.004, pellets: 1, range: 160, headMult: 2.5, zoom: 1.4,
    adsSpeed: 10, sound: 'lmg', price: 2500
  },
  plasma: {
    name: 'Plasma Caster', damage: 480, rpm: 95, auto: false, mag: 6, reserve: 30, reload: 1.5,
    spread: 0.004, adsSpread: 0.001, pellets: 1, range: 200, headMult: 1, zoom: 1.25,
    adsSpeed: 14, projectile: { speed: 80, radius: 3.2 }, sound: 'plasma', price: 0, boxOnly: true
  }
};

Object.assign(WEAPONS, {
  marshal: { ...WEAPONS.pistol, name: 'Marshal Heavy Sidearm', damage: 110, rpm: 260, mag: 7, reserve: 63, reload: 1.35, price: 850, sound: 'marshal' },
  courier: { ...WEAPONS.smg, name: 'Courier Flechette PDW', damage: 24, rpm: 800, pellets: 3, spread: 0.041, adsSpread: 0.019, range: 48, mag: 25, reserve: 150, price: 1300, sound: 'courier' },
  breach: { ...WEAPONS.shotgun, name: 'Breach Compact Shotgun', damage: 31, rpm: 140, mag: 4, reserve: 36, perShell: 0.38, falloff: [6, 23], price: 1500, sound: 'breach' },
  sentinel: { ...WEAPONS.rifle, name: 'Sentinel Patrol Carbine', damage: 91, rpm: 360, auto: false, mag: 18, reserve: 108, price: 1600, sound: 'sentinel' },
  surveyor: { ...WEAPONS.dmr, name: 'Surveyor Precision Rifle', damage: 230, rpm: 125, mag: 5, reserve: 40, range: 250, price: 2100, sound: 'surveyor' }
});

// --- sidearms: the melee rack ----------------------------------------------------------
// Melee weapons live in a third slot that never displaces a gun: drawing one
// leaves both guns equipped, so a knife can come out without giving up the
// rifle on your back. They carry no ammo (`mag`/`reserve` stay 0) and are
// issued free rather than bought, which is why none of them has a price.
// reach: the swing's search radius in metres; windup: the length of the swing;
// high: the height on the target the weapon bites at (a knife at the gut, a
// crowbar at the chest).
Object.assign(WEAPONS, {
  knife: {
    name: 'Combat Knife', damage: 145, melee: true, reach: 1.6, windup: 0.34, high: 1.1,
    mag: 0, reserve: 0, rpm: 150, auto: false, reload: 0, spread: 0, adsSpread: 0,
    pellets: 1, range: 0, headMult: 1, zoom: 1, adsSpeed: 26, price: 0, sound: 'knife'
  },
  machete: {
    name: 'Riot Machete', damage: 235, melee: true, reach: 2.05, windup: 0.44, high: 1.3,
    mag: 0, reserve: 0, rpm: 120, auto: false, reload: 0, spread: 0, adsSpread: 0,
    pellets: 1, range: 0, headMult: 1, zoom: 1, adsSpeed: 22, price: 0, sound: 'machete'
  },
  crowbar: {
    name: 'Iron Crowbar', damage: 340, melee: true, reach: 1.8, windup: 0.56, high: 1.45,
    mag: 0, reserve: 0, rpm: 95, auto: false, reload: 0, spread: 0, adsSpread: 0,
    pellets: 1, range: 0, headMult: 1, zoom: 1, adsSpeed: 18, price: 0, sound: 'crowbar'
  }
});
export const SIDEARM_IDS = ['knife', 'machete', 'crowbar'];

// The grenade pouch: what every run starts with, in the order a press of
// Throw spends them. Blast damage is done at the zombie, never at the thrower.
export const GRENADES = {
  frag: { name: 'Frag Grenade', short: 'frag', fuse: 1.5, radius: 7.5, damage: 330 },
  molotov: { name: 'Molotov Cocktail', short: 'molotov', radius: 3.4, damage: 85, burn: 12 },
  gas: { name: 'Acid Gas Grenade', short: 'gas', radius: 5, damage: 60, burn: 15 }
};
export const POUCH = { frag: 2, molotov: 2, gas: 1 };

// --- gadgets: kit you plant rather than carry -----------------------------------
// A gadget never enters the two-gun inventory, never shows in the weapon box
// and never gets a viewmodel, so its stats are not a WEAPONS entry: a turret
// aims with a tracking head of its own rather than off your shoulder. It
// still reports its own id to Game.hitZombie, which is why the damage columns
// look like a gun's. Unlike the pouch (2 of each, never restocked) and unlike
// a carried gun, a plant holds no rounds at all: it is a fixture, and what
// limits it is its rate of fire and its reach, not a magazine.
// price: points spent at the Gadget Bench; rpm: rounds per minute the gun can
// cycle; range: how far it will chase a target.
export const GADGETS = {
  sentry: {
    name: 'Sentry Turret', price: 2000, damage: 40, rpm: 190,
    spread: 0.006, pellets: 1, range: 45, headMult: 2.4, sound: 'sentry'
  }
};

// Melee kills are scored differently (you have to close on them), and the
// generic gun-butt swing has always reported itself as 'melee'.
export function isMelee(id) {
  return id === 'melee' || !!WEAPONS[id]?.melee;
}


// --- forge upgrades ------------------------------------------------------------------
// Forging increases damage and magazine size and speeds up reloads.
export const FORGED_NAMES = {
  pistol: 'P-11 Verdict', smg: 'Vandal Riot', shotgun: 'Brute Avalanche', rifle: 'Warden Absolute',
  dmr: 'Longbow Starfall', lmg: 'Hailstorm Tempest', plasma: 'Plasma Nova',
  marshal: 'Marshal Aftershock', courier: 'Courier Needle Storm', breach: 'Breach Undertow',
  sentinel: 'Sentinel Iron Watch', surveyor: 'Surveyor Last Light'
};
const forgedCache = {};
export function weaponStats(w) {
  const base = WEAPONS[w.id];
  if (!w.up) return base;
  if (!forgedCache[w.id]) {
    const plasma = w.id === 'plasma';
    forgedCache[w.id] = {
      ...base,
      name: FORGED_NAMES[w.id],
      damage: Math.round(base.damage * 1.65),
      mag: Math.round(base.mag * 1.5),
      reserve: base.reserve,
      reload: base.reload * 0.85,
      ...(plasma ? { projectile: { speed: 95, radius: 4 } } : {})
    };
  }
  return forgedCache[w.id];
}

// --- recoil & mechanics -------------------------------------------------------------
// Per-shot recoil, modelled on real weapon behaviour:
//   up / side  degrees of muzzle climb / horizontal kick per shot
//   drift      sideways walk over a sustained burst (+right, -left)
//   first      first-shot multiplier (the bolt slamming from rest)
//   keep       fraction of climb that stays in your aim — you have to pull
//              down against it; the rest springs back on its own
//   back/rise/roll  viewmodel kick: metres back, radians up, radians of roll
//   shake      camera jitter
// Each gun's horizontal kick follows a repeatable pattern (plus a little
// randomness), so sprays can be learned and controlled like the real thing.
export const RECOIL = {
  pistol: { up: 1.9, side: 0.55, drift: 0, first: 1.0, keep: 0.12, back: 0.032, rise: 0.16, roll: 0.05, shake: 0.12 },
  smg: { up: 0.62, side: 0.5, drift: 0.12, first: 1.25, keep: 0.3, back: 0.011, rise: 0.035, roll: 0.03, shake: 0.05 },
  shotgun: { up: 4.2, side: 1.0, drift: 0, first: 1.0, keep: 0.15, back: 0.065, rise: 0.26, roll: 0.1, shake: 0.35 },
  rifle: { up: 0.78, side: 0.38, drift: 0.16, first: 1.5, keep: 0.28, back: 0.016, rise: 0.045, roll: 0.025, shake: 0.06 },
  dmr: { up: 2.6, side: 0.45, drift: 0, first: 1.0, keep: 0.18, back: 0.04, rise: 0.12, roll: 0.035, shake: 0.12 },
  lmg: { up: 0.7, side: 0.62, drift: -0.15, first: 1.2, keep: 0.35, back: 0.02, rise: 0.04, roll: 0.03, shake: 0.08 },
  plasma: { up: 2.2, side: 0.3, drift: 0, first: 1.0, keep: 0.1, back: 0.04, rise: 0.12, roll: 0.04, shake: 0.15 }
};
// Closed-bolt guns keep a round in the chamber: a tactical reload (mag not
// empty) holds mag + 1; an empty reload is slower (release the bolt/slide).
// The LMG fires from an open bolt and the shotgun feeds from a tube: no +1.
Object.assign(RECOIL, {
  marshal: { ...RECOIL.pistol, up: 2.9 }, courier: { ...RECOIL.smg, up: 0.8 },
  breach: { ...RECOIL.shotgun, up: 3.1 }, sentinel: { ...RECOIL.rifle, up: 1.3 },
  surveyor: { ...RECOIL.dmr, up: 3.4 },
  // A landed swing: the heavier the head, the more the view takes the impact.
  // `back`/`rise` are the weapon stopping against the target instead of
  // recoiling away from it, so they read as a check rather than a kick.
  knife: { up: 0.4, side: 0.3, drift: 0, first: 1, keep: 0.4, back: 0.02, rise: 0.05, roll: 0.02, shake: 0.14 },
  machete: { ...RECOIL.knife, up: 1.0, back: 0.03, rise: 0.09, shake: 0.22 },
  crowbar: { ...RECOIL.knife, up: 1.7, side: 0.5, back: 0.05, rise: 0.14, roll: 0.05, shake: 0.34 }
});
export const CHAMBERED = new Set(['pistol', 'smg', 'rifle', 'dmr', 'marshal', 'courier', 'sentinel', 'surveyor']);
const DEG = Math.PI / 180;

// Critically-ish damped spring helper: x'' = -k x - c x'
function spring(s, k, damping, dt) {
  const c = 2 * Math.sqrt(k) * damping;
  const steps = Math.ceil(dt / 0.008);
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    s.v += (-k * s.x - c * s.v) * h;
    s.x += s.v * h;
  }
}

// --- models ---------------------------------------------------------------------
// Detailed models live in gunmodels.js. Display copies (buy stations, the
// Fortune Crate) are just the gun; the viewmodel adds hands and arms.
export function buildWeaponModel(id) {
  return buildGun(id, false);
}

function flameTexture(kind) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = kind === 'side' ? 64 : 128;
  const g = c.getContext('2d');
  if (kind === 'side') {
    // elongated cone of flame seen from the side
    const grd = g.createLinearGradient(0, 0, 128, 0);
    grd.addColorStop(0, 'rgba(255,250,220,1)');
    grd.addColorStop(0.35, 'rgba(255,190,80,0.85)');
    grd.addColorStop(1, 'rgba(255,90,10,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(0, 32);
    for (let i = 0; i <= 8; i++) {
      const x = (i / 8) * 128;
      g.lineTo(x, 32 - (6 + Math.sin(i * 2.3) * 4) * (1 - i / 10) - i * 1.5);
    }
    for (let i = 8; i >= 0; i--) {
      const x = (i / 8) * 128;
      g.lineTo(x, 32 + (6 + Math.cos(i * 1.7) * 4) * (1 - i / 10) + i * 1.5);
    }
    g.fill();
  } else {
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,235,1)');
    grd.addColorStop(0.2, 'rgba(255,215,120,0.95)');
    grd.addColorStop(0.55, 'rgba(255,140,40,0.4)');
    grd.addColorStop(1, 'rgba(255,90,10,0)');
    g.fillStyle = grd;
    g.translate(64, 64);
    for (let i = 0; i < 6; i++) {
      g.rotate((Math.PI * 2) / 6);
      g.beginPath();
      g.moveTo(-7, 0);
      g.lineTo(0, -64 * (0.7 + (i % 2) * 0.3));
      g.lineTo(7, 0);
      g.fill();
    }
    g.beginPath();
    g.arc(0, 0, 22, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// --- world ray test (terrain + trunks/boulders) ---------------------------------
export function rayWorld(world, o, d, maxDist) {
  let best = maxDist;
  // terrain: coarse march, then bisect
  let prevT = 0;
  for (let t = 0.6; t < best; t += 0.8) {
    const y = o.y + d.y * t;
    if (y < world.getHeight(o.x + d.x * t, o.z + d.z * t)) {
      let a = prevT, b = t;
      for (let i = 0; i < 7; i++) {
        const m = (a + b) / 2;
        if (o.y + d.y * m < world.getHeight(o.x + d.x * m, o.z + d.z * m)) b = m; else a = m;
      }
      best = b;
      break;
    }
    prevT = t;
  }
  // vertical cylinders for trees / rocks / stations
  const a = d.x * d.x + d.z * d.z;
  if (a > 1e-6) {
    for (const c of world.colliders) {
      const ox = o.x - c.x;
      const oz = o.z - c.z;
      const b = ox * d.x + oz * d.z;
      const cc = ox * ox + oz * oz - c.r * c.r;
      const h = b * b - a * cc;
      if (h < 0) continue;
      const t = (-b - Math.sqrt(h)) / a;
      if (t <= 0 || t >= best) continue;
      const y = o.y + d.y * t;
      const top = (c.top ?? 3.4) + (c.y ?? world.getHeight(c.x, c.z));
      if (y < top && (c.y === undefined || y >= c.y)) best = t;
    }
  }
  // compound walls (palisades, window sills, closed gates)
  if (world.wallRay) best = world.wallRay(o, d, best);
  if (world.buildings) best = world.buildings.raycast(o, d, best);
  return best;
}

// --- weapon system ------------------------------------------------------------------
export class WeaponSystem {
  constructor({ camera, world, player, effects, audio, vmScene, vmCamera }) {
    this.camera = camera;
    this.world = world;
    this.player = player;
    this.effects = effects;
    this.audio = audio;
    // The viewmodel (gun + arms) lives in its own scene, drawn after the
    // world with a cleared depth buffer: it never clips into zombies or
    // walls, and gets its own lighting rig matched to the sun/moon/sky.
    this.vmScene = vmScene;
    this.vmCamera = vmCamera;
    this.root = new THREE.Group();
    vmScene.add(this.root);
    this.vmFov = 64;

    this.keyLight = new THREE.DirectionalLight(0xffffff, 1);
    this.rimLight = new THREE.DirectionalLight(0xbfd6ff, 0.5);
    this.vmHemi = new THREE.HemisphereLight(0xbfd8ff, 0x3a3a30, 0.4);
    this.keyLight.target.position.set(0, 0, -0.4);
    this.rimLight.position.set(-0.6, 0.4, -1.2);
    this.rimLight.target.position.set(0.1, -0.15, -0.3);
    vmScene.add(this.keyLight, this.keyLight.target, this.rimLight, this.rimLight.target, this.vmHemi);
    this.shells = [];
    this.shellGeo = {
      brass: new THREE.CylinderGeometry(0.0042, 0.0042, 0.022, 10),
      shell: new THREE.CylinderGeometry(0.0095, 0.0095, 0.034, 12)
    };
    this.models = {};
    this.inventory = []; // { id, mag, reserve }
    this.index = 0;
    this.state = 'idle';
    this.stateT = 0;
    this.stateDur = 1;
    this.cooldown = 0;
    this.trigger = false;
    this.triggerPressed = false;
    this.ads = false;
    this.adsT = 0;
    this.bloom = 0;
    // recoil state: camera offset springs + viewmodel springs, burst counter
    this.camP = { x: 0, v: 0 };
    this.camY = { x: 0, v: 0 };
    this.vmBack = { x: 0, v: 0 };
    this.vmRise = { x: 0, v: 0 };
    this.vmSide = { x: 0, v: 0 };
    this.vmRoll = { x: 0, v: 0 };
    this.burst = 0;
    this.sinceShot = 9;
    this.sprintT = 0;
    this.reloadMult = 1;
    this.baseFov = 75;
    this.autoReload = true;
    this.flashlightMode = 'auto';
    this.bolts = [];
    this.game = null; // set by the Game director (damage routing)

    // Muzzle flash light: one in the viewmodel scene (lights the gun and
    // hands), one in the world (lights the ground and zombies ahead).
    this.muzzleLight = new THREE.PointLight(0xffb060, 0, 1.5, 2);
    this.muzzleLight.position.set(0.1, -0.05, -0.75);
    this.fillLight = new THREE.PointLight(0xffe0c0, 0, 2, 2);
    this.fillLight.position.set(0.15, 0.25, -0.2);
    vmScene.add(this.muzzleLight, this.fillLight);
    this.worldMuzzleLight = new THREE.PointLight(0xffb060, 0, 12, 2);
    this.worldMuzzleLight.position.set(0.15, -0.05, -1.1);
    camera.add(this.worldMuzzleLight);

    // The flashlight sits a metre ahead of the camera so the held weapon is
    // behind its cone (otherwise it would blow the viewmodel out to white).
    this.flashlight = new THREE.SpotLight(0xfff0dc, 0, 55, 0.5, 0.6, 1.3);
    this.flashlight.position.set(0.1, -0.1, -1.0);
    const tgt = new THREE.Object3D();
    tgt.position.set(0.05, -0.25, -10);
    camera.add(this.flashlight, tgt);
    this.flashlight.target = tgt;

    // Muzzle flash: a star facing the camera plus two crossed side flames
    // along the barrel, so it reads as a 3D burst from any angle.
    const flashMat = (map) => new THREE.MeshBasicMaterial({
      map, color: new THREE.Color(2.5, 2, 1.4), transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false
    });
    this.flash = new THREE.Group();
    this.flashFront = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), flashMat(flameTexture('front')));
    const sideGeo = new THREE.PlaneGeometry(2.2, 1);
    sideGeo.translate(1.1, 0, 0);
    sideGeo.rotateY(Math.PI / 2); // flame extends forward along -Z
    const sideMat = flashMat(flameTexture('side'));
    this.flashSides = [0, Math.PI / 2].map((r) => {
      const m = new THREE.Mesh(sideGeo, sideMat);
      m.rotation.z = r;
      return m;
    });
    this.flash.add(this.flashFront, ...this.flashSides);
    this.flash.visible = false;
    this.flashT = 0;

    this.boltGeo = new THREE.SphereGeometry(0.09, 10, 8);
    this.boltMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 6, 2), fog: false });

    // --- the kit beyond the two guns ------------------------------------------
    // `sidearm` is the melee rack in its own slot (drawing it never displaces
    // a gun), and `pouch` counts the grenades every run starts with. Both live
    // here rather than in the inventory so buying, reloading and the Forge keep
    // seeing exactly two weapons.
    this.sidearm = null;
    this.drawnSidearm = false;
    this.pouch = { ...POUCH };
    // Which grenade Throw spends, as an index into the GRENADES order: key 3
    // walks it the way 1 and 2 walk the weapon slots, so the kind you asked
    // for stays picked until you pick another.
    this.pouchSlot = 0;
    // The three sidearms are built up front and left invisible: the first
    // draw of a round would otherwise pay for their shaders mid-fight (the
    // warm-up pass in main.js compiles what is listed here).
    this.sidearmModels = SIDEARM_IDS.map((id) => this.model({ id, up: false }).group);

    this._v = new THREE.Vector3();
    this._o = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this._r = new THREE.Vector3();
    this._u = new THREE.Vector3();
  }

  get current() {
    return this.drawnSidearm && this.sidearm ? this.sidearm : this.inventory[this.index];
  }

  // Viewmodel-space point -> world point on the same screen pixel (the two
  // cameras share a position/orientation but not FOV), at the same distance.
  vmToWorld(p) {
    this.vmCamera.updateMatrixWorld();
    const ndc = p.clone().project(this.vmCamera);
    const origin = this.camera.getWorldPosition(new THREE.Vector3());
    const dir = new THREE.Vector3(ndc.x, ndc.y, 0.5).unproject(this.camera).sub(origin).normalize();
    return origin.addScaledVector(dir, p.length());
  }

  ejectShell(model, kind) {
    if (this.shells.length > 24) {
      const old = this.shells.shift();
      this.root.remove(old.mesh);
    }
    const M = gunMaterials();
    const mesh = new THREE.Mesh(this.shellGeo[kind], kind === 'shell' ? M.shell : M.brass);
    model.eject.getWorldPosition(mesh.position);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.PI / 2);
    this.root.add(mesh);
    this.shells.push({
      mesh, t: 0,
      vel: new THREE.Vector3(1.4 + Math.random() * 0.8, 1.1 + Math.random() * 0.6, 0.3 + Math.random() * 0.3),
      spin: new THREE.Vector3((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30)
    });
  }

  updateShells(dt) {
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.t += dt;
      s.vel.y -= 7 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.x += s.spin.x * dt;
      s.mesh.rotation.y += s.spin.y * dt;
      s.mesh.rotation.z += s.spin.z * dt;
      if (s.t > 0.7) {
        this.root.remove(s.mesh);
        this.shells.splice(i, 1);
      }
    }
  }

  // Match the viewmodel lighting to the world: key light from the sun (or
  // moon) direction expressed in camera space, sky/ground ambient, env map.
  setLighting({ sunDir, sunColor, sunI, moonDir, moonI, sky, ground, env, night }) {
    const inv = this.camera.quaternion.clone().invert();
    const useSun = sunI >= moonI * 2;
    const dir = (useSun ? sunDir : moonDir).clone().applyQuaternion(inv);
    this.keyLight.position.copy(dir).multiplyScalar(2).add(this.keyLight.target.position);
    if (useSun) this.keyLight.color.copy(sunColor);
    else this.keyLight.color.setRGB(0.62, 0.72, 0.95);
    this.keyLight.intensity = useSun ? sunI * 0.9 + 0.15 : moonI * 1.4 + 0.05;
    // desaturated sky so dark metal doesn't turn blue
    this.vmHemi.color.copy(sky).lerp(this._gray || (this._gray = new THREE.Color(0.55, 0.55, 0.55)), 0.55);
    this.vmHemi.groundColor.copy(ground);
    this.vmHemi.intensity = 0.35 + 0.5 * (1 - night);
    this.rimLight.intensity = 0.25 + 0.35 * (1 - night);
    this.vmScene.environment = env;
    this.fillLight.intensity = 0.35 * night; // flashlight spill on the hands
  }
  get def() {
    return this.current ? weaponStats(this.current) : null;
  }

  model(w) {
    const key = w.up ? `${w.id}+` : w.id;
    if (!this.models[key]) {
      const m = buildGun(w.id, true, !!w.up);
      m.group.visible = false;
      this.root.add(m.group);
      this.models[key] = m;
    }
    return this.models[key];
  }

  // The forge takes the held weapon for a few seconds and hands it back
  // upgraded and fully loaded. A sidearm has nothing to upgrade or load, so
  // it stays out of the forge's reach.
  startForge(duration, onDone) {
    const w = this.current;
    if (!w || w.up || this.state === 'forging' || weaponStats(w).melee) return false;
    this.state = 'forging';
    this.stateT = 0;
    this.stateDur = duration;
    this.forgeDone = () => {
      w.up = true;
      const d = weaponStats(w);
      w.mag = d.mag;
      w.reserve = d.reserve;
      this.select(this.inventory.indexOf(w), true);
      onDone?.(d);
    };
    return true;
  }

  reset() {
    for (const b of this.bolts) b.mesh.parent?.remove(b.mesh);
    this.bolts = [];
    this.inventory = [];
    this.index = 0;
    this.state = 'idle';
    this.reloadMult = 1;
    // a new run starts with an empty melee slot and a fresh grenade pouch
    this.sidearm = null;
    this.drawnSidearm = false;
    this.pouch = { ...POUCH };
    this.pouchSlot = 0;
    this.give('pistol');
  }

  owns(id) {
    return this.inventory.some((w) => w.id === id);
  }

  // --- the melee rack ---------------------------------------------------------
  // Issued, not bought: the knife comes out on its own when the guns run dry
  // (see Game.update), and the rack cycles through the sidearms without
  // touching which gun is held.
  giveSidearm(id) {
    if (!SIDEARM_IDS.includes(id)) return false;
    this.sidearm = { id, up: false };
    return true;
  }

  cycleSidearm() {
    if (!this.sidearm) return this.giveSidearm(SIDEARM_IDS[0]);
    const i = SIDEARM_IDS.indexOf(this.sidearm.id);
    this.giveSidearm(SIDEARM_IDS[(i + 1) % SIDEARM_IDS.length]);
    if (this.drawnSidearm) {
      this.armView();
      this.audio.weaponSwitch?.();
    }
    return true;
  }

  drawSidearm(on = true) {
    if (!this.sidearm || this.state === 'forging') return false;
    if (this.drawnSidearm === !!on) return false;
    this.drawnSidearm = !!on;
    this.armView();
    this.audio.weaponSwitch?.();
    return true;
  }

  // The sidearm key: the first press issues and draws a knife, further
  // presses rotate the rack. Picking a gun slot (1 / 2) is what stows it.
  sidearmKey() {
    if (!this.sidearm) {
      this.giveSidearm(SIDEARM_IDS[0]);
      this.drawSidearm();
      return;
    }
    if (!this.drawnSidearm) {
      this.drawSidearm();
      return;
    }
    this.cycleSidearm();
  }

  // Every equipped gun dry and nothing to reload: the fight is not over, so
  // the knife is issued and drawn automatically.
  outOfAmmo() {
    return this.inventory.every((w) => w.mag + w.reserve <= 0);
  }

  // --- the grenade pouch ------------------------------------------------------
  // The kinds in pouch order, resolved once: the selection walks this row.
  throwableKinds() {
    return Object.keys(GRENADES);
  }

  // The grenade the next press of Throw spends: the picked kind if it still
  // has one, otherwise the nearest kind down the row that does, so a press
  // never fails while the pouch holds anything. The throw guide in throwables.js
  // reads this, which is why the arc always matches what you are about to get.
  nextThrowable() {
    const kinds = this.throwableKinds();
    const picked = ((this.pouchSlot ?? 0) % kinds.length + kinds.length) % kinds.length;
    for (let i = 0; i < kinds.length; i++) {
      const k = kinds[(picked + i) % kinds.length];
      if (this.pouch[k] > 0) return k;
    }
    return null;
  }

  // Key 3 moves the pick to the next kind that still has a grenade, the way
  // the weapon-slot keys move between the two guns: tapping it walks the row
  // and wraps, skipping anything already spent.
  cycleThrowable(step = 1) {
    const kinds = this.throwableKinds();
    const n = kinds.length;
    const from = ((this.pouchSlot ?? 0) % n + n) % n;
    for (let i = 1; i <= n; i++) {
      const k = kinds[((from + step * i) % n + n) % n];
      if (this.pouch[k] > 0) {
        this.pouchSlot = kinds.indexOf(k);
        return this.pouchSlot;
      }
    }
    return from; // nothing left to pick: the row does not move
  }

  // A press spends the picked grenade, and the pick stays on the kind that
  // was actually spent, so a pouch that ran out mid-selection leaves you
  // walking the row from where you really are.
  throwGrenade() {
    if (this.state === 'throwing' || this.state === 'switching' || this.state === 'forging') return null;
    const id = this.nextThrowable();
    if (!id) {
      this.audio.deny?.();
      return null;
    }
    this.pouchSlot = this.throwableKinds().indexOf(id);
    this.pouch[id]--;
    this.state = 'throwing';
    this.stateT = 0;
    this.stateDur = 0.62;
    this.thrown = id;
    // the grenade leaves the hand a quarter second in: the windup is what
    // makes it read as a throw instead of a drop
    this.throwAt = 0.26;
    this.threw = false;
    this.audio.throwOut?.();
    return id;
  }

  // Adds a weapon (max 2 carried; replaces the held one) or refills its ammo.
  give(id) {
    const d = WEAPONS[id];
    const have = this.inventory.find((w) => w.id === id);
    if (have) {
      have.reserve = weaponStats(have).reserve;
      have.mag = weaponStats(have).mag;
      return 'ammo';
    }
    const w = { id, mag: d.mag, reserve: d.reserve };
    if (this.inventory.length < 2) {
      this.inventory.push(w);
      this.select(this.inventory.length - 1, true);
    } else {
      this.inventory[this.index] = w;
      this.select(this.index, true);
    }
    return 'new';
  }

  refillAll() {
    for (const w of this.inventory) w.reserve = weaponStats(w).reserve;
  }

  select(i, force = false) {
    if (i < 0 || i >= this.inventory.length) return;
    if (!force && (i === this.index || this.state === 'switching' || this.state === 'forging')) return;
    this.index = i;
    // Picking a gun slot puts the sidearm away: you cannot hold both.
    this.drawnSidearm = false;
    this.armView();
    this.audio.weaponSwitch?.();
  }

  // Swap which item is in the hands and start the raise. Shared by the gun
  // slots, drawing the sidearm and rotating the melee rack.
  armView() {
    for (const [id, m] of Object.entries(this.models)) m.group.visible = false;
    const m = this.model(this.current);
    m.group.visible = true;
    m.muzzle.add(this.flash);
    this.state = 'switching';
    this.stateT = 0;
    this.stateDur = 0.45 * (this.reloadMult < 1 ? 0.6 : 1);
  }

  cycle(dir) {
    if (this.inventory.length < 2) return;
    this.select((this.index + dir + this.inventory.length) % this.inventory.length);
  }

  reload() {
    const w = this.current;
    const d = this.def;
    if (!w || this.state !== 'idle' || w.reserve <= 0) return;
    // A sidearm has no magazine; there is nothing to do but get closer.
    if (d.melee) return;
    // A round stays chambered on a tactical reload: capacity is mag + 1.
    const chambered = CHAMBERED.has(w.id) && w.mag > 0;
    const capacity = d.mag + (chambered ? 1 : 0);
    if (w.mag >= capacity) return;
    // Empty reload: slower — release the slide / slap the bolt at the end.
    this.emptyReload = w.mag === 0 && CHAMBERED.has(w.id);
    this.reloadCapacity = capacity;
    this.state = 'reloading';
    this.stateT = 0;
    this.ammoIn = false;
    if (d.perShell) {
      // tube-fed: one shell at a time, can be interrupted between shells
      this.shellTime = d.perShell * this.reloadMult * (d.reload / 2.4);
      const shells = Math.min(d.mag - w.mag, w.reserve);
      this.nextShell = 0.15 + this.shellTime * 0.6;
      this.stateDur = 0.15 + shells * this.shellTime + 0.15;
    } else {
      this.stateDur = d.reload * this.reloadMult * (this.emptyReload ? 1.12 : 1);
      this.audio.reload?.(this.stateDur, this.emptyReload);
    }
  }

  // A swing. With a sidearm drawn the windup comes from the weapon (a crowbar
  // rolls slower than a knife); with a gun held it stays the short gun-butt
  // poke, which is what `melee` reports as when it connects.
  melee() {
    if (this.state === 'melee' || this.state === 'switching' || this.state === 'forging' || this.state === 'throwing') return;
    const d = this.def;
    this.state = 'melee';
    this.stateT = 0;
    this.stateDur = d?.melee ? d.windup : 0.5;
    this.meleeHit = false;
    this.audio.swish?.(d?.melee ? d.id : null);
  }

  // Direction from the camera with a random cone of `spread` radians.
  shotDir(spread) {
    const cam = this.camera;
    cam.getWorldDirection(this._d);
    this._r.setFromMatrixColumn(cam.matrixWorld, 0);
    this._u.setFromMatrixColumn(cam.matrixWorld, 1);
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * spread;
    return this._d.clone()
      .addScaledVector(this._r, Math.cos(a) * r)
      .addScaledVector(this._u, Math.sin(a) * r)
      .normalize();
  }

  // Current cone half-angle: blends hip -> ADS, widened by movement, jumping
  // and sustained fire (all penalties shrink while aiming).
  currentSpread() {
    const d = this.def;
    const p = this.player;
    if (!d) return 0;
    const moving = Math.min(1, p.planarSpeed / 5);
    const base = THREE.MathUtils.lerp(d.spread, d.adsSpread, this.adsT);
    const penalty = (moving * 0.8 + (p.grounded ? 0 : 1.2) + this.bloom) * (1 - this.adsT * 0.7);
    // First-shot accuracy: a settled, unfired weapon is tighter.
    const settled = d.pellets === 1 && this.sinceShot > 0.35 ? 0.6 : 1;
    return base * (1 + penalty) * settled;
  }

  fire() {
    const w = this.current;
    const d = this.def;
    // A drawn sidearm: the fire button swings it. That is how the automatic
    // knife works when everything else has run dry - you keep shooting and
    // you keep hitting.
    if (d?.melee) {
      this.cooldown = 60 / d.rpm;
      this.melee();
      return;
    }
    if (w.mag <= 0) {
      this.audio.emptyClick?.();
      this.cooldown = 0.25;
      if (this.autoReload) this.reload();
      return;
    }
    w.mag--;
    this.cooldown = 60 / d.rpm;
    const p = this.player;
    const spread = this.currentSpread();
    // Sustained fire blooms the cone; much less so when aiming.
    this.bloom = Math.min(1.2, this.bloom + (d.auto ? 0.1 : 0.2) * (1 - this.adsT * 0.75));

    const origin = this.camera.getWorldPosition(this._o).clone();
    const model = this.model(w);
    const muzzlePos = this.vmToWorld(model.muzzle.getWorldPosition(new THREE.Vector3()));

    if (d.projectile) {
      const dir = this.shotDir(spread);
      const mesh = new THREE.Mesh(this.boltGeo, this.boltMat);
      mesh.position.copy(muzzlePos);
      this.camera.parent.add(mesh);
      this.bolts.push({ mesh, pos: origin.clone().addScaledVector(dir, 0.6), dir, travelled: 0, from: muzzlePos.clone(), stats: d });
    } else {
      let anyHit = false;
      const merged = new Map(); // multi-pellet: one combined hit per zombie
      for (let i = 0; i < d.pellets; i++) {
        const dir = this.shotDir(spread);
        const worldT = rayWorld(this.world, origin, dir, d.range);
        const zh = this.game?.zombies.raycast(origin, dir, worldT);
        let end;
        if (zh) {
          end = origin.clone().addScaledVector(dir, zh.dist);
          let dmg = d.damage;
          if (d.falloff) {
            const [f0, f1] = d.falloff;
            dmg *= THREE.MathUtils.clamp(1 - (zh.dist - f0) / (f1 - f0), 0.3, 1);
          }
          if (d.pellets > 1) {
            const m = merged.get(zh.zombie) || { dmg: 0, head: false, point: end, dir, parts: {} };
            m.dmg += zh.part === 'head' ? dmg * d.headMult : dmg;
            m.head = m.head || zh.part === 'head';
            m.parts[zh.part] = (m.parts[zh.part] || 0) + 1;
            merged.set(zh.zombie, m);
          } else {
            this.game.hitZombie(zh.zombie, dmg, zh.part, end, dir, w.id);
          }
          anyHit = true;
        } else {
          end = origin.clone().addScaledVector(dir, worldT);
          if (worldT < d.range) {
            this.effects.dirt(end, dir.clone().negate());
            if (i === 0) this.effects.sparks(end);
          }
        }
        if (i < 3 || Math.random() < 0.3) this.effects.tracer(muzzlePos, end, w.up ? [2.6, 0.7, 4] : [2.4, 1.7, 0.8], (d.pellets > 1 ? 0.012 : 0.02) * (w.up ? 1.6 : 1));
      }
      for (const [z, m] of merged) {
        // the part most pellets hit (head wins) — lets a blast take off a limb
        const part = m.head ? 'head' : Object.entries(m.parts).sort((a, b) => b[1] - a[1])[0][0];
        this.game.hitZombie(z, m.dmg, part, m.point, m.dir, w.id, { noHeadMult: true, pellets: m.parts });
      }
      if (anyHit) this.game?.onShotHit?.();
    }

    this.applyRecoil(w.id);
    this.flashT = 0.05;
    this.flash.visible = true;
    this.flash.rotation.z = Math.random() * Math.PI;
    const fs = d.projectile ? 0.1 : d.pellets > 1 ? 0.2 : w.id === 'pistol' ? 0.1 : 0.13 + Math.random() * 0.04;
    this.flash.scale.setScalar(fs);
    this.flashFront.scale.setScalar(0.8 + Math.random() * 0.5);
    for (const s of this.flashSides) s.scale.set(1, 0.6 + Math.random() * 0.6, 0.7 + Math.random() * 0.6);
    const fc = d.projectile ? new THREE.Color(0.8, 4, 1.5) : w.up ? new THREE.Color(2.4, 0.9, 3.4) : new THREE.Color(2.5, 2, 1.4);
    this.flashFront.material.color.copy(fc);
    this.flashSides[0].material.color.copy(fc);
    const lc = d.projectile ? 0x66ff99 : w.up ? 0xc070ff : 0xffb060;
    this.muzzleLight.color.set(lc);
    this.worldMuzzleLight.color.set(lc);
    this.muzzleLight.intensity = d.projectile ? 1.5 : 2.2;
    this.worldMuzzleLight.intensity = d.projectile ? 3 : 4;
    const feet = this.player.pos;
    const covered = this.world.buildings.ceilingAt(feet.x, feet.z, this.camera.position.y) < feet.y + 5;
    this.audio.gun?.(d.sound, { covered, forged: !!w.up });

    // Moving parts + brass: slide/bolt cycle, shotgun pumps after the shot.
    this.cycleT = 0;
    if (w.id === 'shotgun' || w.id === 'breach') this.pumpT = 0;
    else if (model.eject) this.ejectShell(model, 'brass');
    // a wisp of smoke from the muzzle
    this.effects.emit(muzzlePos, { count: 1, color: [0.3, 0.3, 0.3], speed: 0.35, size: 0.05, life: 0.7, gravity: -0.5, drag: 2 });
    this.game?.onShotFired?.();
  }

  // One shot's recoil impulse. The camera climbs (part of it stays in your
  // aim, part springs back), the horizontal kick follows the gun's pattern,
  // and the viewmodel gets a kick-back / flip / roll impulse.
  applyRecoil(id) {
    const r = RECOIL[id];
    const p = this.player;
    const i = this.burst;
    this.burst++;
    this.sinceShot = 0;
    const ads = this.adsT;
    const moving = Math.min(1, p.planarSpeed / 5);
    const stance = (1 - ads * 0.25) * (1 + moving * 0.15) * (p.grounded ? 1 : 1.4);
    // vertical: first shot hits hardest, sustained fire climbs a bit more
    const up = r.up * DEG * (i === 0 ? r.first : 1 + Math.min(i, 10) * 0.035) * stance;
    // horizontal: deterministic per-gun pattern + small random component,
    // plus a drift that grows over the burst
    const seed = id.length * 1.7;
    const pattern = Math.sin(i * 0.9 + seed) * 0.6 + Math.sin(i * 2.3 + seed * 2) * 0.25;
    const side = (r.side * (pattern + (Math.random() - 0.5) * 0.5) + r.drift * Math.min(i, 12) / 12 * 3) * DEG * stance;
    // the kept part moves your aim for real; the rest is a sprung offset
    p.pitch = Math.min(1.5, p.pitch + up * r.keep);
    p.yaw -= side * r.keep;
    this.camP.x += up * (1 - r.keep) * 0.7;
    this.camP.v += up * (1 - r.keep) * 9;
    this.camY.x -= side * (1 - r.keep) * 0.7;
    this.camY.v -= side * (1 - r.keep) * 9;
    // a sharp, tiny jitter on heavy guns
    p.shake = Math.max(p.shake, r.shake * 0.6);
    // viewmodel impulses (velocity kicks -> the springs shape the motion)
    const vm = 1 + (i === 0 ? 0.2 : 0);
    this.vmBack.v += r.back * 38 * vm;
    this.vmRise.v += r.rise * 30 * vm;
    this.vmSide.v += (Math.random() - 0.5) * r.rise * 14;
    this.vmRoll.v += (Math.random() - 0.3) * r.roll * 30;
  }

  // A landed swing takes the same impulse through the view and the arms as a
  // shot, but through its own springs: it must not touch the gun's burst
  // pattern (a knife swing between shots would otherwise shift where the next
  // round lands).
  applyMeleeRecoil(id) {
    const r = RECOIL[id];
    if (!r) return;
    const p = this.player;
    this.camP.x += r.up * DEG * 0.4;
    this.camP.v += r.up * DEG * 7;
    this.camY.x += (Math.random() - 0.5) * r.side * DEG;
    this.camY.v += (Math.random() - 0.5) * r.side * DEG * 12;
    p.shake = Math.max(p.shake, r.shake * 0.8);
    // the weapon checks against the target instead of kicking clear of it
    this.vmBack.v -= r.back * 26;
    this.vmRise.v -= r.rise * 18;
    this.vmRoll.v += (Math.random() - 0.5) * r.roll * 30;
  }

  updateBolts(dt) {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      const d = b.stats;
      const step = d.projectile.speed * dt;
      const worldT = rayWorld(this.world, b.pos, b.dir, step);
      const zh = this.game?.zombies.raycast(b.pos, b.dir, worldT);
      const hitT = zh ? zh.dist : worldT < step ? worldT : -1;
      if (hitT >= 0 || b.travelled > d.range) {
        const p = b.pos.clone().addScaledVector(b.dir, Math.max(0, hitT));
        this.effects.plasmaBurst(p, d.projectile.radius);
        this.game?.explode(p, d.projectile.radius, d.damage, 'plasma');
        this.audio.explosion?.(true);
        b.mesh.parent?.remove(b.mesh);
        this.bolts.splice(i, 1);
        continue;
      }
      b.pos.addScaledVector(b.dir, step);
      b.travelled += step;
      // visual: start at the muzzle and converge onto the true path
      const k = Math.min(1, b.travelled / 6);
      b.mesh.position.copy(b.from).lerp(b.pos, k);
      if (k >= 1) b.mesh.position.copy(b.pos);
      this.effects.emit(b.mesh.position, { count: 2, color: [0.4, 2.5, 0.8], speed: 0.4, size: 0.1, life: 0.25, additive: true, gravity: 0 });
    }
  }

  update(dt, input, night) {
    const p = this.player;
    const w = this.current;
    if (!w) return;
    const d = this.def;
    const m = this.model(w);
    pulseForged(performance.now() * 0.001);

    this.cooldown -= dt;
    this.bloom = Math.max(0, this.bloom - dt * 2.2);
    this.sinceShot = (this.sinceShot ?? 9) + dt;
    if (this.sinceShot > 0.3) this.burst = 0; // trigger released long enough: pattern resets
    // Camera recoil offset springs back toward your aim point (nearly
    // critically damped: a quick return with no wobble).
    spring(this.camP, 120, 0.92, dt);
    spring(this.camY, 120, 0.92, dt);
    p.recoilPitch = this.camP.x;
    p.recoilYaw = this.camY.x;
    // Viewmodel recoil springs: slightly under-damped, so the gun kicks,
    // overshoots a touch and settles — like a real recoil impulse.
    spring(this.vmBack, 260, 0.42, dt);
    spring(this.vmRise, 210, 0.45, dt);
    spring(this.vmSide, 190, 0.5, dt);
    spring(this.vmRoll, 170, 0.45, dt);

    // Aiming or pulling the trigger cancels sprint immediately (the player
    // stops running this frame, so ADS / firing come up without a wait).
    p.aiming = this.ads && input.enabled;
    if (this.trigger && input.enabled) p.sprintBlock = Math.max(p.sprintBlock, 0.3);
    const sprinting = p.running && p.planarSpeed > 3 && p.grounded;
    this.sprintT = THREE.MathUtils.damp(this.sprintT, sprinting && this.state !== 'melee' && this.state !== 'throwing' ? 1 : 0, sprinting ? 10 : 22, dt);
    // A knife has no sight picture: aiming is ignored while the sidearm is out.
    const wantAds = this.ads && this.state !== 'reloading' && this.state !== 'melee'
      && this.state !== 'forging' && this.state !== 'throwing' && !d.melee;
    this.adsT = THREE.MathUtils.damp(this.adsT, wantAds ? 1 : 0, d.adsSpeed || 15, dt);
    if (this.adsT > 0.995) this.adsT = 1;
    if (this.adsT < 0.005) this.adsT = 0;

    // state machine
    if (this.state !== 'idle') {
      this.stateT += dt;
      if (this.state === 'reloading') {
        if (d.perShell) {
          if (this.stateT >= this.nextShell && w.mag < d.mag && w.reserve > 0) {
            w.mag++;
            w.reserve--;
            this.nextShell += this.shellTime;
            this.audio.shellIn?.();
          }
        } else if (!this.ammoIn && this.stateT >= this.stateDur * 0.72) {
          // the rounds count as soon as the new magazine is seated
          const take = Math.min((this.reloadCapacity ?? d.mag) - w.mag, w.reserve);
          w.mag += take;
          w.reserve -= take;
          this.ammoIn = true;
        }
        if (this.stateT >= this.stateDur) this.state = 'idle';
      } else if (this.state === 'melee') {
        if (!this.meleeHit && this.stateT > this.stateDur * 0.35) {
          this.meleeHit = true;
          // The game answers whether the swing found a body; only a connect
          // earns the jolt, so swinging at air stays weightless.
          if (this.game?.meleeHit(w, d)) this.applyMeleeRecoil(w.id);
        }
        if (this.stateT >= this.stateDur) this.state = 'idle';
      } else if (this.state === 'throwing') {
        if (!this.threw && this.stateT >= this.throwAt) {
          this.threw = true;
          this.game?.throwGrenade(this.thrown);
        }
        if (this.stateT >= this.stateDur) this.state = 'idle';
      } else if (this.state === 'switching' && this.stateT >= this.stateDur) {
        this.state = 'idle';
      } else if (this.state === 'forging' && this.stateT >= this.stateDur) {
        this.state = 'idle';
        this.forgeDone();
        return; // the held model just changed
      }
    }

    // fire
    const pressed = this.triggerPressed;
    this.triggerPressed = false;
    // Firing cuts a reload short only when nothing is lost by it: between
    // shotgun shells, or once the new magazine is already in.
    if (pressed && input.enabled && this.state === 'reloading' && w.mag > 0 && (d.perShell || this.ammoIn)) this.state = 'idle';
    if (input.enabled && this.state === 'idle' && this.cooldown <= 0 && this.sprintT < 0.3) {
      if ((d.auto && this.trigger) || pressed) this.fire();
    }
    if (input.enabled && this.state === 'idle' && w.mag === 0 && w.reserve > 0 && this.autoReload && this.cooldown <= 0) {
      this.reload();
    }

    this.updateBolts(dt);
    this.updateShells(dt);

    // muzzle flash / light
    this.flashT -= dt;
    if (this.flashT <= 0) this.flash.visible = false;
    this.muzzleLight.intensity *= Math.exp(-40 * dt);
    this.worldMuzzleLight.intensity *= Math.exp(-40 * dt);

    // flashlight
    let fl = 0;
    if (this.flashlightMode === 'on') fl = 1;
    else if (this.flashlightMode === 'auto') fl = THREE.MathUtils.smoothstep(night, 0.35, 0.8);
    this.flashlight.intensity = fl * 30;

    // FOV zoom while aiming
    const fov = this.baseFov / (1 + (d.zoom - 1) * this.adsT);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    // The viewmodel camera narrows a little when aiming: the gun fills more of
    // the frame and the sight picture reads clearly.
    const vfov = this.vmFov - this.adsT * 10;
    if (Math.abs(this.vmCamera.fov - vfov) > 0.01 || this.vmCamera.aspect !== this.camera.aspect) {
      this.vmCamera.fov = vfov;
      this.vmCamera.aspect = this.camera.aspect;
      this.vmCamera.updateProjectionMatrix();
    }

    // --- viewmodel pose
    const g = m.group;
    // pistols sit a bit higher/closer to centre; long guns low-right so the
    // stock runs off the screen corner like it's tucked into the shoulder
    const long = m.id !== 'pistol' && m.id !== 'marshal';
    const hip = this._v.set(long ? 0.2 : 0.16, long ? -0.205 : -0.17, m.hipZ);
    const ads = this._adsV || (this._adsV = new THREE.Vector3());
    ads.set(0, -m.sightY, m.adsZ);
    g.position.lerpVectors(hip, ads, this.adsT);
    // Hip pose: muzzle angled slightly in toward the centre and a touch of
    // cant, which also swings the stock out of frame. Square when aiming.
    const hipK = 1 - this.adsT;
    g.rotation.set(0.02 * hipK, 0.08 * hipK, 0.04 * hipK);
    if (d.melee) {
      // A blade or a bar held dead level shows the width of its own edge: tilt
      // the working end up and cant it in, so the silhouette that reads is the
      // flat of the blade (or the bar's length) rather than a dark stick.
      g.rotation.x -= 0.4 * hipK;
      g.rotation.y += 0.25 * hipK;
      g.rotation.z -= 0.12 * hipK;
      g.position.x -= 0.04;
      g.position.z += 0.06;
    }
    // Sway/bob shrink almost to nothing when aiming so the sights stay
    // centred on the crosshair point.
    const steady = (1 - this.adsT * 0.92) * (p.crouched ? 0.55 : 1);
    const bobK = steady * (p.grounded ? Math.min(1, p.planarSpeed / 5) : 0);
    g.position.x += Math.sin(p.bobPhase * 0.5) * 0.012 * bobK;
    g.position.y += -Math.abs(Math.cos(p.bobPhase * 0.5)) * 0.012 * bobK;
    g.position.x -= p.swayX * 0.5 * steady;
    g.position.y += p.swayY * 0.5 * steady;
    g.rotation.y += p.swayX * 1.5 * steady;
    g.rotation.x += p.swayY * 1.2 * steady;
    // recoil: the gun drives back into the shoulder, the muzzle flips up and
    // rolls; aiming braces it (less rotation keeps the sight picture usable)
    const brace = 1 - this.adsT * 0.6;
    g.position.z += this.vmBack.x * (1 - this.adsT * 0.35);
    g.position.y += this.vmRise.x * 0.06 * brace;
    g.rotation.x += this.vmRise.x * brace;
    g.rotation.y += this.vmSide.x * brace;
    g.rotation.z += this.vmRoll.x * brace;
    // sprint
    g.position.x -= this.sprintT * 0.06;
    g.position.y -= this.sprintT * 0.05;
    g.rotation.y += this.sprintT * 0.75;
    g.rotation.z += this.sprintT * 0.25;
    g.rotation.x -= this.sprintT * 0.2;
    // state animations
    const k = Math.min(1, this.stateT / this.stateDur);
    // bring the gun up and in, muzzle raised and rolled so the magazine well
    // faces the camera. Damped, so cancelling a reload never snaps.
    let pose = 0;
    if (this.state === 'reloading') pose = d.perShell ? Math.min(1, this.stateT / 0.18, (this.stateDur - this.stateT) / 0.18) : Math.sin(k * Math.PI);
    this.reloadPose = THREE.MathUtils.damp(this.reloadPose || 0, pose, 22, dt);
    const s = this.reloadPose;
    g.rotation.x += s * 0.2;
    g.rotation.z += s * 0.34;
    g.rotation.y += s * 0.15;
    g.position.y += s * 0.06;
    g.position.x -= s * 0.07;
    g.position.z += s * 0.04;
    if (this.state === 'forging') {
      // lowered out of view while the forge works on it
      const away = Math.min(1, this.stateT / 0.35);
      g.position.y -= away * 0.55;
      g.rotation.x -= away * 0.7;
    } else if (this.state === 'switching') {
      g.position.y -= (1 - k) * 0.3;
      g.rotation.x -= (1 - k) * 0.6;
    } else if (this.state === 'melee') {
      const s = Math.sin(Math.min(1, k * 1.6) * Math.PI);
      g.position.x -= s * 0.18;
      g.position.z -= s * 0.12;
      g.rotation.y -= s * 0.9;
      g.rotation.z -= s * 0.6;
      // a sidearm swing leads with the elbow and finishes across the body
      if (d.melee) {
        g.rotation.x += s * (d.melee ? 0.35 * (d.windup / 0.4) : 0);
        g.position.y -= s * 0.04;
      }
    } else if (this.state === 'throwing') {
      // Cock the arm back over the shoulder, then follow through downward as
      // the grenade leaves the hand.
      const wind = Math.min(1, this.stateT / this.throwAt);
      const follow = this.stateT < this.throwAt ? 0 : Math.min(1, (this.stateT - this.throwAt) / (this.stateDur - this.throwAt));
      g.position.x -= wind * 0.14 - follow * 0.06;
      g.position.y += wind * 0.10 - follow * 0.16;
      g.position.z += wind * 0.10 - follow * 0.2;
      g.rotation.x += -wind * 0.7 + follow * 1.3;
      g.rotation.z -= wind * 0.35;
    }

    // Magnified scope: once the rifle is at the eye, swap the 3D model for the
    // full-screen scope view (looking through a modelled tube is just black).
    this.scoped = (m.id === 'dmr' || m.id === 'surveyor') && this.adsT > 0.85 && (this.state === 'idle' || this.state === 'melee');
    g.visible = !this.scoped;

    // The grenade rides in the right hand through the windup and is gone the
    // moment it leaves, whichever model happens to be held.
    if (m.handR) this.heldGrenade(m, this.thrown, this.state === 'throwing' && this.stateT < this.throwAt);

    this.animateParts(m, w, d, dt, k);
    updateArms(m);
  }

  // A grenade in the throwing hand. These are the display models (no arms),
  // parented to the hand so they ride the windup; the geometry for each type
  // is built once and reused, so a throw never costs a shader compile.
  heldGrenade(m, id, show) {
    m.grenadeMeshes || (m.grenadeMeshes = {});
    if (show && id && !m.grenadeMeshes[id]) {
      const g = buildThrowable(id);
      g.position.set(0.015, -0.02, -0.035);
      g.rotation.set(0.35, 0, 0.8);
      m.handR.add(g);
      m.grenadeMeshes[id] = g;
    }
    for (const [key, mesh] of Object.entries(m.grenadeMeshes)) mesh.visible = show && key === id;
  }

  // Slide/bolt cycling, shotgun pump, magazine swap with the left hand,
  // plasma core pulse.
  animateParts(m, w, d, dt, k) {
    const ease = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
    this.cycleT = (this.cycleT ?? 1) + dt;
    // Slide / bolt: snaps back on the shot, returns forward. A pistol with an
    // empty magazine locks open until the reload releases it.
    const cyc = Math.max(0, 1 - this.cycleT / 0.07);
    if (m.slide) {
      const locked = w.mag === 0 && !(this.state === 'reloading' && k > 0.85);
      m.slide.position.z = m.slide.userData.rest.z + (locked ? 0.022 : 0.024 * Math.sin(Math.min(1, this.cycleT / 0.07) * Math.PI) * (this.cycleT < 0.07 ? 1 : 0));
    }
    if (m.bolt) {
      // bolt catch: holds open on an empty magazine until the reload slaps it
      const held = CHAMBERED.has(w.id) && w.mag === 0 && !(this.state === 'reloading' && k > 0.88);
      m.bolt.position.z = m.bolt.userData.rest.z + (held ? 0.03 : 0.03 * cyc * cyc);
    }
    // empty reload: bolt/slide release slap rocks the gun near the end
    if (this.state === 'reloading' && this.emptyReload) {
      if (k > 0.88 && !this.slapped) {
        this.slapped = true;
        this.vmRoll.v += 3.2;
        this.vmBack.v += 0.6;
        this.vmRise.v -= 1.5;
      }
    } else {
      this.slapped = false;
    }

    // Shotgun: rack the pump ~0.4 s after each shot (matches the sound) and
    // throw the spent red shell.
    if (m.pump) {
      this.pumpT = (this.pumpT ?? 9) + dt;
      const p = (this.pumpT - 0.38) / 0.22;
      const back = p > 0 && p < 1 ? Math.sin(p * Math.PI) : 0;
      if (p > 0.4 && !this.pumpEjected && this.pumpT < 1) {
        this.pumpEjected = true;
        this.ejectShell(m, 'shell');
      }
      if (this.pumpT < 0.2) this.pumpEjected = false;
      m.pump.position.z = m.pump.userData.rest.z + 0.07 * back;
    }

    // Magazine swap: drop the old mag, left hand fetches a new one from
    // below, seats it, returns to the handguard.
    const L = m.handL;
    if (m.mag) {
      let off = 0;
      let handBlend = 0;
      let visible = true;
      if (this.state === 'reloading') {
        if (k < 0.12) off = 0;
        else if (k < 0.32) off = ease((k - 0.12) / 0.2);
        else if (k < 0.48) { off = 1; visible = false; }
        else if (k < 0.74) off = 1 - ease((k - 0.48) / 0.26);
        else off = 0;
        // hand: leaves at 0.1, follows the new mag from 0.4, back by 0.95
        if (k < 0.1) handBlend = 0;
        else if (k < 0.82) handBlend = ease((k - 0.1) / 0.12);
        else handBlend = 1 - ease((k - 0.82) / 0.13);
      }
      m.mag.position.copy(m.magRest).addScaledVector(m.magDir, off * 0.32);
      m.mag.visible = visible;
      if (L && L.parent === m.group) {
        const grab = m.magRest.clone().addScaledVector(m.magDir, 0.07 + off * 0.32);
        grab.x -= 0.03;
        // dip off-screen to fetch the new magazine (smoothly, no jump)
        if (this.state === 'reloading') grab.y -= 0.12 * Math.sin(Math.PI * THREE.MathUtils.clamp((k - 0.26) / 0.28, 0, 1));
        const want = L.userData.rest.clone().lerp(grab, handBlend);
        L.position.lerp(want, 1 - Math.exp(-35 * dt));
      }
    } else if (L && m.loadPort && L.userData.rest) {
      // shotgun: thumb shells into the loading port, one per cycle
      if (this.state === 'reloading') {
        const ph = Math.max(0, (this.stateT - 0.15) / this.shellTime) % 1;
        const into = Math.sin(ph * Math.PI);
        const portInPump = m.loadPort.clone().sub(m.pump.position);
        const below = portInPump.clone().add(new THREE.Vector3(-0.01, -0.12, 0.03));
        const target = below.lerp(portInPump.add(new THREE.Vector3(0, -0.03, 0)), into);
        L.position.lerp(target, 1 - Math.exp(-35 * dt));
      } else {
        L.position.lerp(L.userData.rest, 1 - Math.exp(-25 * dt));
      }
    }

    if (m.core) {
      const pulse = 0.75 + 0.25 * Math.sin(performance.now() * 0.008) + Math.max(0, 1 - this.cycleT * 4) * 1.2;
      m.core.material.color.setRGB(0.6 * pulse, 3.4 * pulse, 1.3 * pulse);
    }
  }
}
