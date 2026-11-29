// Zombie-survival director: rounds, spawning, points, player health, buy
// stations (weapon crates, the Fortune Crate, perk shrines) and power-ups.
import * as THREE from 'three';
import { WEAPONS, buildWeaponModel, weaponStats, FORGED_NAMES } from './weapons.js';
import { LOADOUTS, dailyInfo, stream } from './progression.js';
import { WATER_LEVEL } from './world.js';
import { label, glowSprite } from './sprites.js';
import { Base } from './base.js';
import { ZONES, STATIONS, zoneAt } from './layout.js';

export const DIFFICULTY = {
  easy: { dmg: 0.6, hp: 0.8, spd: 0.9 },
  normal: { dmg: 1, hp: 1, spd: 1 },
  hard: { dmg: 1.4, hp: 1.25, spd: 1.12 }
};

export const PERKS = {
  ironhide: { name: 'Iron Hide', price: 2500, color: [3, 0.35, 0.25], desc: 'max health 250' },
  quickhands: { name: 'Quick Hands', price: 2000, color: [0.3, 2, 3.2], desc: 'reload & swap faster' },
  swift: { name: 'Swift Stride', price: 2000, color: [0.8, 3, 0.5], desc: 'faster, longer sprint' },
  hollow: { name: 'Hollow Points', price: 3000, color: [3, 1.5, 0.2], desc: '+30% weapon damage' }
};

// Balance, tuned for ONE player (the game is solo).
const SOLO = {
  firstRounds: [4, 6, 8, 11, 14], // zombies in rounds 1-5
  perRound: 2.5,                  // extra zombies per round after 5
  maxZombies: 60,
  intermission: 22,               // seconds to restock between rounds
  repairEvery: 0.4                // seconds per board while holding E
};

// Points for nailing boards back up, capped per round.
const REPAIR_POINTS = 10;
const REPAIR_CAP = 400;

const POWERUPS = {
  ammo: { label: 'FULL RESUPPLY', color: [2.4, 2.2, 1.6], weight: 3 },
  double: { label: '2× POINTS', color: [3, 2.4, 0.3], weight: 3, dur: 30 },
  insta: { label: 'DEATH TOUCH', color: [3, 0.4, 0.3], weight: 2, dur: 30 },
  nuke: { label: 'SHOCKWAVE', color: [3, 1.3, 0.3], weight: 1 }
};

const BOX_PRICE = 950;
const BOX_POOL = [['smg', 16], ['shotgun', 16], ['rifle', 18], ['dmr', 16], ['lmg', 20], ['plasma', 10]];
const AMMO_PRICE = 500; // ammo cache: refills every weapon you carry
const FORGE_PRICE = 5000;
const FORGE_TIME = 3.2;

export class Game {
  constructor({ scene, camera, world, player, weapons, zombies, effects, audio, hud, tex }) {
    Object.assign(this, { scene, camera, world, player, weapons, zombies, effects, audio, hud, tex });
    weapons.game = this;
    this.difficulty = 'normal';
    this.damageNumbers = true;
    this.onGameOver = null;
    this.stations = [];
    this.powerups = [];
    this.state = 'menu';
    this.useHeld = false; // E/F held (rebuilding windows)
    this.repairT = 0;
    zombies.effects = effects;
    zombies.onSever = (z, part) => {
      this.run.limbs++;
      if (part[0] === 'l' && z.health > 0 && !z.legCounted) { z.legCounted = true; this.run.crawlers++; }
    };
    this.profile = null;  // set by main.js
    this.mode = 'normal'; // or 'daily'
    this.daily = null;
    this.savedTime = null;
    this.coop = null;     // set while playing in a multiplayer world
    this.downed = false;
    this.base = new Base({ scene, world, tex, audio });
    zombies.base = this.base;
    this.base.listener = player.pos;
    this.buildStations();
    this.reset();
  }

  // --- lifecycle -----------------------------------------------------------
  reset() {
    // a run abandoned with "Restart" still counts toward unlocks
    if (this.run && (this.state === 'playing' || this.state === 'dying') && this.round > 0) this.profile?.record(this.summary());
    if (this.savedTime) {
      this.world.timeOfDay = this.savedTime.tod;
      this.world.freezeTime = this.savedTime.freeze;
      this.savedTime = null;
    }
    this.run = { shots: 0, hits: 0, limbs: 0, crawlers: 0, melee: 0, boards: 0, gates: 0, forged: 0, time: 0, earned: 0, byWeapon: {} };
    this.daily = null;
    this.rng = { spawn: Math.random, box: Math.random, drop: Math.random };
    this.zombies.clear();
    for (const p of this.powerups) this.scene.remove(p.mesh);
    this.powerups = [];
    this.round = 0;
    this.points = 500;
    this.kills = 0;
    this.headshots = 0;
    this.maxHealth = 100;
    this.health = 100;
    this.regenDelay = 0;
    this.perks = new Set();
    this.timers = { double: 0, insta: 0 };
    this.toSpawn = 0;
    this.spawnTimer = 0;
    this.intermission = 3;
    this.deathT = 0;
    this.drops = 0;
    this.dmgMult = 1;
    this.repairPoints = 0;
    this.visited = new Set([0]);
    this.base.reset();
    this.state = 'menu';
    this.player.alive = true;
    this.player.speedMult = 1;
    this.player.sprintMult = 1;
    this.player.stamina = 1;
    this.player.exhausted = false;
    this.player.deathT = 0;
    this.player.pos.set(0, this.world.getHeight(0, 0), 0);
    this.player.vel.set(0, 0, 0);
    this.player.setRotation(-0.6, 0.02);
    this.weapons.reset();
    this.weapons.reloadMult = 1;
    for (const s of this.stations) if (s.kind === 'box') this.closeBox(s, true);
    this.hud.setPerks([]);
    this.hud.setRound(0);
    this.hud.setPoints(this.points);
    this.hud.setHealth(1);
  }

  start() {
    if (this.state === 'gameover') this.reset();
    if (this.state === 'menu') {
      this.state = 'playing';
      // multiplayer world: points, guns and gates come from the host's save
      if (this.mode === 'world') return;
      this.intermission = 2.5;
      if (this.mode === 'daily') this.startDaily();
      else this.hud.banner('SURVIVE', 'The dead rise at nightfall…');
      this.applyLoadout(this.mode === 'daily' ? 'survivor' : this.profile?.data.loadout);
    }
  }

  applyLoadout(id) {
    const L = LOADOUTS[id] || LOADOUTS.survivor;
    this.points = L.points;
    this.hud.setPoints(this.points);
    for (const w of L.weapons) this.weapons.give(w);
    if (L.perk) {
      this.perks.add(L.perk);
      this.applyPerk(L.perk);
    }
  }

  // Seeded run: the same zombie mix and Fortune Crate results for everyone
  // playing today, plus one rule twist.
  startDaily() {
    this.daily = dailyInfo();
    const seed = this.daily.seed;
    this.rng = { spawn: stream(seed, 0), box: stream(seed, 1), drop: stream(seed, 2) };
    const mod = this.daily.mod.id;
    if (mod === 'night') {
      this.savedTime = { tod: this.world.timeOfDay, freeze: this.world.freezeTime };
      this.world.timeOfDay = 0.75;
      this.world.freezeTime = true;
    } else if (mod === 'walls') {
      for (const w of this.base.windows) w.boards.forEach((b, k) => { b.present = k < 2; });
      this.base.refreshBoards(true);
    }
    this.hud.banner(this.daily.mod.name.toUpperCase(), `Daily challenge · ${this.daily.mod.desc}`);
  }

  get modId() {
    return this.daily?.mod.id;
  }

  // Difficulty used by this run (the daily is always Normal, so scores compare).
  get rules() {
    return DIFFICULTY[this.daily ? 'normal' : this.difficulty];
  }

  summary() {
    const r = this.run;
    const fav = Object.entries(r.byWeapon).sort((a, b) => b[1] - a[1])[0];
    return {
      ...r,
      mode: this.mode,
      daily: this.daily,
      round: this.round,
      points: this.points,
      kills: this.kills,
      headshots: this.headshots,
      accuracy: r.shots ? Math.min(100, Math.round((r.hits / r.shots) * 100)) : 0,
      favourite: fav ? (fav[0] === 'melee' ? 'Melee' : WEAPONS[fav[0]].name) : '—'
    };
  }

  // Save unlock progress while playing and announce new loadouts at once.
  trackProgress() {
    if (this.state !== 'playing' || !this.profile || this.round === 0) return;
    const names = this.profile.track({ round: this.round, kills: this.kills, headshots: this.headshots, boards: this.run.boards });
    if (names.length) {
      this.hud.announce(`LOADOUT UNLOCKED: ${names.join(', ').toUpperCase()}`);
      this.audio.powerup?.();
    }
  }

  onShotFired() { this.run.shots++; }
  onShotHit() { this.run.hits++; }

  // --- rounds -----------------------------------------------------------
  zombieCount(n) {
    const solo = n <= 5 ? SOLO.firstRounds[n - 1] : Math.min(SOLO.maxZombies, Math.round(SOLO.firstRounds[4] + (n - 5) * SOLO.perRound));
    return Math.round(solo * (1 + 0.6 * ((this.coop?.size || 1) - 1)));
  }

  // How many can be attacking at once, and how fast they arrive.
  maxAlive(n) {
    return Math.round(Math.min(14, 3 + Math.ceil(n * 0.9)) * (1 + 0.35 * ((this.coop?.size || 1) - 1)));
  }

  spawnInterval(n) {
    return Math.max(1.3, 4 - n * 0.25) / (1 + 0.4 * ((this.coop?.size || 1) - 1));
  }

  // Round 1: 2 pistol body shots. Round 7: ~4 rifle body shots / 2 headshots.
  // Linear to round 9, then +7% per round so late rounds still ramp up.
  zombieHealth(n) {
    const base = n < 10 ? 100 + 42 * (n - 1) : 436 * Math.pow(1.07, n - 9);
    return base * this.rules.hp * (this.modId === 'horde' ? 1.4 : 1);
  }

  startRound(n) {
    this.round = n;
    this.toSpawn = this.zombieCount(n);
    this.spawnTimer = 1.2;
    this.drops = 0;
    this.repairPoints = 0;
    this.hud.setRound(n, true);
    this.hud.banner(`ROUND ${n}`);
    // the daily re-seeds each round so the mix never depends on how you played
    if (this.daily) this.rng.spawn = stream(this.daily.seed, 100 + n);
    this.audio.roundStart?.(n);
  }

  endRound() {
    this.intermission = SOLO.intermission;
    this.hud.setRound(this.round, true);
    // the barricades are put back up between rounds (the daily "Thin Walls"
    // rule only gets its 2 boards back)
    const keep = this.modId === 'walls' ? 2 : 99;
    let fixed = false;
    for (const w of this.base.windows) {
      if (w.busy) continue;
      w.boards.forEach((b, k) => {
        if (b.present || k >= keep) return;
        b.present = true;
        b.anim = { type: 'fix', t: -k * 0.12, p: w.in.clone().setY(w.y + 0.4) };
        fixed = true;
      });
    }
    if (fixed) this.audio.boardFix?.();
    this.hud.banner(`ROUND ${this.round} SURVIVED`, 'Barricades restored · restock while you can');
    this.audio.roundEnd?.();
  }

  // Zombies rise outside the walls, a few metres beyond a barricaded window
  // of an unlocked compound (windows near the player are favoured).
  findSpawn(random = Math.random) {
    const p = this.coop ? this.coop.spawnFocus() : this.player.pos;
    for (let i = 0; i < 30; i++) {
      const win = this.base.pickWindow(p, random);
      if (!win) return null;
      const d = 4.5 + Math.random() * 6;
      const side = (Math.random() - 0.5) * 6;
      const x = win.x + win.nx * d + win.nz * side;
      const z = win.z + win.nz * d + win.nx * side;
      if (zoneAt(x, z, 1.2) >= 0) continue; // never inside a compound (open or locked)
      if (this.world.getHeight(x, z) < WATER_LEVEL + 0.4) continue;
      if (this.world.blocked(x, z, 0.6)) continue;
      return { x, z, window: win };
    }
    return null;
  }

  spawnZombie() {
    const s = this.findSpawn();
    if (!s) return false;
    const n = this.round;
    const D = this.rules;
    const rnd = this.rng.spawn;
    const r = rnd();
    const runnerP = THREE.MathUtils.clamp((n - 4) * 0.11, 0, 0.65);
    const sprinterP = n >= 11 ? Math.min(0.25, (n - 10) * 0.04) : 0;
    // Brutes: big, slow-ish, tough, hit hard — one in ~20 from round 7.
    const bruteP = n >= 7 ? Math.min(0.1, 0.04 + (n - 7) * 0.008) : 0;
    let type = 'walker';
    let speed = 1.0 + rnd() * 0.45 + Math.min(n, 15) * 0.035;
    let health = this.zombieHealth(n);
    let damage = 30; // four hits to go down at 100 health
    if (rnd() < bruteP) {
      type = 'brute';
      speed = 1.9 + rnd() * 0.4;
      health *= 3;
      damage = 50;
    } else if (r < sprinterP) { type = 'sprinter'; speed = 4.3 + rnd() * 0.5; }
    else if (r < sprinterP + runnerP || this.modId === 'sprint') { type = 'runner'; speed = 3.0 + rnd() * 0.6; }
    const z = this.zombies.spawn(s.x, s.z, {
      health,
      speed: speed * D.spd,
      type,
      damage: damage * D.dmg
    }, this.daily ? rnd : Math.random);
    z.window = s.window;
    return true;
  }

  // --- combat ---------------------------------------------------------------
  hitZombie(z, dmg, part, point, dir, weaponId, opts = {}) {
    const def = WEAPONS[weaponId];
    if (part === 'head' && def && !opts.noHeadMult) dmg *= def.headMult;
    if (part !== 'head' && part !== 'body') dmg *= 0.85; // limbs soak a little less
    if (this.modId === 'head' && part !== 'head' && weaponId !== 'melee') dmg *= 0.5;    dmg *= this.dmgMult;
    if (this.timers.insta > 0) dmg = 1e7;
    if (this.coop && !this.coop.authority) {
      this.coop.reportHit(z, dmg, part, point, dir, weaponId);
      return;
    }
    const killed = this.zombies.damage(z, dmg, part, dir, point);
    this.effects.blood(point, dir || new THREE.Vector3(0, 1, 0), killed && part === 'head');
    this.hud.hitmarker(killed, part === 'head');
    this.audio.hit?.(part === 'head', killed);
    if (this.damageNumbers) this.hud.damageNumber(point, dmg, part === 'head', this.timers.insta > 0);
    if (killed) {
      this.kills++;
      if (part === 'head') this.headshots++;
      if (weaponId === 'melee') this.run.melee++;
      this.run.byWeapon[weaponId] = (this.run.byWeapon[weaponId] || 0) + 1;
      this.addPoints((weaponId === 'melee' ? 130 : part === 'head' ? 100 : 60) + (z.type === 'brute' ? 150 : 0) +
        (this.modId === 'head' && part === 'head' ? 50 : 0));
      if (part === 'head') {
        const up = new THREE.Vector3(0, 1, 0);
        this.effects.blood(z.headC, up, true);
        this.effects.blood(z.headC, up, true);
      }
      this.maybeDrop(z.pos);
    } else {
      this.addPoints(10);
    }
  }

  explode(p, radius, damage, weaponId) {
    let struck = false;    for (const z of this.zombies.list) {
      if (z.state === 'dead') continue;
      const c = z.pos.clone();
      c.y += 1;
      const d = c.distanceTo(p);
      if (d > radius) continue;
      if (!struck) { struck = true; this.onShotHit(); }
      const dir = c.clone().sub(p).normalize();
      // close blasts tear limbs off (legs first: survivors start crawling)
      if (d < radius * 0.6 && Math.random() < 0.65 && (!this.coop || this.coop.authority)) {
        const parts = ['legL', 'legR', 'armL', 'armR'];
        this.zombies.sever(z, parts[Math.random() < 0.6 ? (Math.random() * 2) | 0 : 2 + ((Math.random() * 2) | 0)], dir);
      }
      this.hitZombie(z, damage * (1 - (d / radius) * 0.6), 'body', c, dir, weaponId);
    }
  }

  meleeHit() {
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    let best = null;
    let bestD = 2.1;
    for (const z of this.zombies.list) {
      if (z.state === 'dead') continue;
      const to = z.pos.clone().sub(this.player.pos);
      to.y = 0;
      const d = to.length();
      if (d > bestD) continue;
      to.normalize();
      if (to.x * fwd.x + to.z * fwd.z < 0.45) continue;
      best = z;
      bestD = d;
    }
    if (best) {
      const p = best.pos.clone();
      p.y += 1.2;
      this.hitZombie(best, 160, 'body', p, fwd, 'melee');
      this.audio.meleeHit?.();
      this.player.shake = Math.max(this.player.shake, 0.1);
    }
  }

  damagePlayer(amount, from) {
    if (!this.player.alive || this.downed || this.state !== 'playing') return;
    this.health -= amount;
    this.regenDelay = 2.8;
    this.player.shake = 0.35;
    this.hud.hurt(from, this.player, this.camera);
    this.audio.playerHurt?.();
    if (this.health <= 0 && this.coop) {
      this.health = 0;
      this.coop.goDown(); // teammates can revive you
      return;
    }
    if (this.health <= 0) {
      this.health = 0;
      this.player.alive = false;
      this.state = 'dying';
      this.deathT = 0;
      this.audio.death?.();
    }
  }

  addPoints(n) {
    if (this.timers.double > 0 && n > 0) n *= 2;
    if (n > 0 && this.modId === 'night') n = Math.round(n * 1.25);
    if (n > 0 && this.modId === 'horde') n *= 2;
    if (n > 0) this.run.earned += n;
    this.points += n;
    this.hud.setPoints(this.points);
    this.hud.pointsPop(n);
  }

  spend(n) {
    if (this.points < n) {
      this.audio.deny?.();
      this.hud.denyFlash();
      return false;
    }
    this.points -= n;
    this.hud.setPoints(this.points);
    this.hud.pointsPop(-n);
    this.audio.buy?.();
    return true;
  }

  // --- power-ups ------------------------------------------------------------
  maybeDrop(pos) {
    if (this.drops >= 4 || this.rng.drop() > 0.035) return;
    this.drops++;
    const entries = Object.entries(POWERUPS);
    let r = this.rng.drop() * entries.reduce((s, [, p]) => s + p.weight, 0);
    let type = entries[0][0];
    for (const [k, p] of entries) {
      r -= p.weight;
      if (r <= 0) { type = k; break; }
    }
    this.createPowerup(type, pos.x, pos.z);
  }

  createPowerup(type, x, z, id = ++this.powerupId || (this.powerupId = 1)) {
    const def = POWERUPS[type];
    if (!def) return;
    const g = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.28, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(...def.color) })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.45, 0.025, 8, 32),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(...def.color) })
    );
    g.add(core, ring, glowSprite(def.color.map((c) => c * 0.3), 2.2));
    const tag = label(def.label, null, '#fff3c0');
    tag.position.y = 0.85;
    tag.scale.set(1.8, 0.56, 1);
    g.add(tag);
    g.position.set(x, this.world.getHeight(x, z) + 1.1, z);
    this.scene.add(g);
    this.powerups.push({ id, type, x, z, mesh: g, core, ring, t: 0 });
    this.audio.powerupSpawn?.();
  }

  applyPowerup(type) {
    const def = POWERUPS[type];
    this.hud.announce(def.label);
    this.audio.powerup?.();
    if (type === 'ammo') this.weapons.refillAll();
    else if (type === 'double') this.timers.double = def.dur;
    else if (type === 'insta') this.timers.insta = def.dur;
    else if (type === 'nuke') {
      this.hud.flashScreen();
      this.audio.explosion?.(false);
      if (this.coop && !this.coop.authority) { this.addPoints(400); return; }
      for (const z of this.zombies.list) {
        if (z.state === 'dead') continue;
        const c = z.pos.clone();
        c.y += 1;
        this.effects.explosion(c, 1.5);
        this.zombies.damage(z, 1e9, 'body', null);
        this.kills++;
      }
      this.addPoints(400);
    }
  }

  // --- stations ---------------------------------------------------------------
  buildStations() {
    const T = this.tex;
    const wood = new THREE.MeshStandardMaterial({ map: T.planks.map, normalMap: T.planks.normalMap, roughness: 0.8 });
    const iron = new THREE.MeshStandardMaterial({ color: 0x2a2a2c, metalness: 0.8, roughness: 0.45 });
    const stone = new THREE.MeshStandardMaterial({ map: T.rock.map, normalMap: T.rock.normalMap, roughness: 0.9 });
    for (const d of STATIONS) {
      const g = new THREE.Group();
      const y = this.world.getHeight(d.x, d.z);
      g.position.set(d.x, y, d.z);
      // face the middle of the compound it stands in
      const zr = ZONES[Math.max(0, zoneAt(d.x, d.z))];
      g.rotation.y = Math.atan2((zr.x0 + zr.x1) / 2 - d.x, (zr.z0 + zr.z1) / 2 - d.z);
      this.scene.add(g);
      const st = { ...d, group: g, y };
      const shadow = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };

      if (d.kind === 'weapon') {
        const def = WEAPONS[d.weapon];
        const crate = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.75, 0.7), wood));
        crate.position.y = 0.37;
        g.add(crate);
        for (const sx of [-0.58, 0.58]) {
          const band = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.77, 0.72), iron));
          band.position.set(sx, 0.37, 0);
          g.add(band);
        }
        const gun = buildWeaponModel(d.weapon).group;
        gun.scale.setScalar(2.2);
        gun.position.y = 1.25;
        g.add(gun);
        st.display = gun;
        const glow = glowSprite([0.5, 0.42, 0.25], 2.2);
        glow.position.y = 1.25;
        g.add(glow);
        st.label = label(def.name, `${def.price}  ·  ammo ${def.price / 2}`);
      } else if (d.kind === 'perk') {
        const P = PERKS[d.perk];
        const base = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 0.3, 10), stone));
        base.position.y = 0.15;
        const col = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 1.2, 10), stone));
        col.position.y = 0.9;
        const cap = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.3, 0.15, 10), iron));
        cap.position.y = 1.55;
        const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(...P.color) });
        for (const by of [0.55, 0.95, 1.3]) {
          const band = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.018, 6, 24), glowMat);
          band.rotation.x = Math.PI / 2;
          band.position.y = by;
          g.add(band);
        }
        const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), glowMat);
        orb.position.y = 2.0;
        const halo = glowSprite(P.color.map((c) => c * 0.35), 2.4);
        halo.position.y = 2.0;
        g.add(base, col, cap, orb, halo);
        st.orb = orb;
        st.label = label(P.name, `${P.price}  ·  ${P.desc}`);
      } else if (d.kind === 'forge') {
        // The Forge: a stone furnace with a glowing violet core, an anvil and
        // a drop hammer that works while it upgrades your weapon.
        const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 0.5, 3.4) });
        const body = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 0.6), stone));
        body.position.set(0, 0.75, -0.45);
        const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.5), glowMat);
        mouth.position.set(0, 0.75, -0.14);
        const chimney = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.9, 0.4), stone));
        chimney.position.set(0.4, 1.9, -0.5);
        const hood = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.1, 0.35), iron));
        hood.position.set(0, 1.1, -0.1);
        const block = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.45, 10), wood));
        block.position.set(0, 0.22, 0.3);
        const anvil = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.16, 0.24), iron));
        anvil.position.set(0, 0.6, 0.3);
        const waist = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.18), iron));
        waist.position.set(0, 0.49, 0.3);
        const horn = shadow(new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.28, 10), iron));
        horn.rotation.z = Math.PI / 2;
        horn.position.set(-0.45, 0.62, 0.3);
        const post = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.5, 0.1), iron));
        post.position.set(0.62, 0.75, 0.2);
        const arm = new THREE.Group();
        arm.position.set(0.62, 1.42, 0.3);
        const shaft = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.07, 0.07), wood));
        shaft.position.x = -0.33;
        const head = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.26, 0.18), iron));
        head.position.x = -0.62;
        arm.add(shaft, head);
        arm.rotation.z = -0.35;
        const halo = glowSprite([0.22, 0.07, 0.45], 2.6);
        halo.position.set(0, 0.9, 0);
        const piece = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.08), glowMat);
        piece.position.set(0, 0.71, 0.3);
        piece.visible = false;
        g.add(body, mouth, chimney, hood, block, anvil, waist, horn, post, arm, halo, piece);
        st.forge = { arm, piece, halo, t: 0, strikes: 0 };
        st.label = label('The Forge', `${FORGE_PRICE}  ·  upgrade your weapon`, '#e2c4ff');
      } else if (d.kind === 'ammo') {
        // Ammo cache: olive ammo cans stacked on a pallet, one lid open
        // showing belted brass, under a dim work light.
        const pallet = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.12, 0.9), wood));
        pallet.position.y = 0.06;
        g.add(pallet);
        const can = new THREE.MeshStandardMaterial({ color: 0x5b6339, roughness: 0.55, metalness: 0.35 });
        const brass = new THREE.MeshStandardMaterial({ color: 0xc99a45, roughness: 0.3, metalness: 0.9 });
        const cans = [[-0.32, 0.12, -0.18], [0.0, 0.12, -0.18], [0.32, 0.12, -0.18], [-0.32, 0.12, 0.2], [0.32, 0.12, 0.2], [-0.16, 0.45, -0.18], [0.16, 0.45, -0.18]];
        for (const [x, y, z] of cans) {
          const c = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.33, 0.36), can));
          c.position.set(x, y + 0.165, z);
          c.rotation.y = (Math.random() - 0.5) * 0.12;
          g.add(c);
          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.03), iron);
          handle.position.set(x, y + 0.34, z);
          g.add(handle);
        }
        // the open can at the front: brass rounds visible
        const open = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.36), can));
        open.position.set(0, 0.27, 0.2);
        g.add(open);
        for (let i = 0; i < 6; i++) {
          const r = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 8), brass);
          r.position.set(-0.11 + i * 0.044, 0.44, 0.2);
          g.add(r);
        }
        const glow = glowSprite([0.45, 0.42, 0.2], 1.8);
        glow.position.y = 0.9;
        g.add(glow);
        st.label = label('Ammo Cache', `${AMMO_PRICE}  ·  refill all weapons`, '#d8f0b0');
      } else {
        // Fortune Crate: banded chest with a hinged lid and a light beacon.
        const chest = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.6, 0.8), wood));
        chest.position.y = 0.3;
        g.add(chest);
        for (const sx of [-0.8, 0, 0.8]) {
          const band = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.62, 0.82), iron));
          band.position.set(sx, 0.3, 0);
          g.add(band);
        }
        const lid = new THREE.Group();
        lid.position.set(0, 0.6, -0.4);
        const lidMesh = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.16, 0.8), wood));
        lidMesh.position.set(0, 0.08, 0.4);
        lid.add(lidMesh);
        for (const sx of [-0.8, 0.8]) {
          const band = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.18, 0.82), iron);
          band.position.set(sx, 0.08, 0.4);
          lid.add(band);
        }
        g.add(lid);
        st.lid = lid;
        const innerGlow = new THREE.Mesh(
          new THREE.PlaneGeometry(1.5, 0.65),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1.6, 2.4) })
        );
        innerGlow.rotation.x = -Math.PI / 2;
        innerGlow.position.y = 0.595;
        g.add(innerGlow);
        const beam = new THREE.Mesh(
          new THREE.CylinderGeometry(0.5, 0.5, 60, 16, 1, true),
          new THREE.ShaderMaterial({
            uniforms: { uColor: { value: new THREE.Color(0.25, 1.2, 1.8) } },
            vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
            fragmentShader: 'uniform vec3 uColor; varying float vY; void main(){ float a = pow(1.0 - vY, 2.0) * 0.22; gl_FragColor = vec4(uColor * a, 1.0); }',
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
          })
        );
        beam.position.y = 30;
        g.add(beam);
        st.beam = beam;
        st.models = {};
        for (const [id] of BOX_POOL) {
          const m = buildWeaponModel(id).group;
          m.scale.setScalar(2);
          m.rotation.y = Math.PI / 2;
          m.visible = false;
          g.add(m);
          st.models[id] = m;
        }
        st.boxState = 'idle';
        st.label = label('Fortune Crate', `${BOX_PRICE}  ·  random weapon`, '#bfefff');
      }
      st.label.position.y = d.kind === 'perk' ? 2.7 : d.kind === 'forge' ? 2.75 : 2.1;
      g.add(st.label);
      this.world.addCollider({ x: d.x, z: d.z, r: d.kind === 'box' || d.kind === 'forge' ? 0.95 : 0.75, top: 1.4 });
      this.stations.push(st);
    }
  }

  closeBox(s, instant = false) {
    s.boxState = instant ? 'idle' : 'closing';
    s.t = 0;
    for (const m of Object.values(s.models)) m.visible = false;
    if (instant) s.lid.rotation.x = 0;
  }

  promptFor(s) {
    const W = this.weapons;
    if (s.kind === 'gate') {
      const g = s.gate.def;
      if (g.round && this.round < g.round) return { text: `${ZONES[s.gate.b].name} — sealed until round ${g.round}`, cost: null };
      return { text: `Open the gate to the ${ZONES[s.gate.b].name}`, cost: g.price };
    }
    if (s.kind === 'ammo') {
      const full = W.inventory.every((w) => w.reserve >= weaponStats(w).reserve);
      return full ? { text: 'Ammo Cache — your ammo is full', cost: null } : { text: 'Refill all weapons', cost: AMMO_PRICE };
    }
    if (s.kind === 'window') {
      return { text: this.repairPoints < REPAIR_CAP ? `Hold to rebuild barrier (+${REPAIR_POINTS} per board)` : 'Hold to rebuild barrier', cost: null };
    }
    if (s.kind === 'forge') {
      const w = W.current;
      if (W.state === 'forging') return { text: 'The Forge is working…', cost: null };
      return w.up
        ? { text: `${weaponStats(w).name} is already forged`, cost: null }
        : { text: `Forge your ${weaponStats(w).name} into the ${FORGED_NAMES[w.id]}`, cost: FORGE_PRICE };
    }
    if (s.kind === 'weapon') {
      const def = WEAPONS[s.weapon];
      return W.owns(s.weapon)
        ? { text: `Refill ${def.name} ammo`, cost: def.price / 2 }
        : { text: `Buy ${def.name}`, cost: def.price };
    }
    if (s.kind === 'perk') {
      const P = PERKS[s.perk];
      return this.perks.has(s.perk) ? { text: `${P.name} — already yours`, cost: null } : { text: `${P.name}: ${P.desc}`, cost: P.price };
    }
    if (s.boxState === 'idle') return { text: 'Open the Fortune Crate', cost: BOX_PRICE };
    if (s.boxState === 'offer') return { text: `Take ${WEAPONS[s.result].name}`, cost: 0 };
    return null;
  }

  interact() {
    const s = this.nearStation;
    if (!s || this.state !== 'playing') return;
    if (s.kind === 'gate') {
      const g = s.gate;
      if (g.def.round && this.round < g.def.round) { this.audio.deny?.(); return; }
      if (!this.spend(g.def.price)) return;
      this.base.openGate(g);
      this.run.gates++;
      this.onGateOpened?.(g.index);
      this.hud.announce(`${ZONES[g.b].name.toUpperCase()} OPEN`);
      return;
    }
    if (s.kind === 'window') return; // hold to rebuild (see update)
    if (s.kind === 'ammo') {
      if (this.weapons.inventory.every((w) => w.reserve >= weaponStats(w).reserve)) return;
      if (this.spend(AMMO_PRICE)) {
        this.weapons.refillAll();
        this.audio.pickup?.();
        this.hud.announce('AMMO REFILLED');
      }
      return;
    }
    if (s.kind === 'forge') {
      const w = this.weapons.current;
      if (w.up || this.weapons.state !== 'idle' || !this.spend(FORGE_PRICE)) return;
      this.weapons.startForge(FORGE_TIME, (d) => {
        this.run.forged++;
        this.hud.announce(d.name.toUpperCase());
        this.audio.forgeDone?.();
      });
      s.forge.t = FORGE_TIME;
      s.forge.strikes = 0;
      return;
    }
    if (s.kind === 'weapon') {
      const def = WEAPONS[s.weapon];
      const owned = this.weapons.owns(s.weapon);
      if (this.spend(owned ? def.price / 2 : def.price)) this.weapons.give(s.weapon);
    } else if (s.kind === 'perk') {
      if (this.perks.has(s.perk)) return;
      if (!this.spend(PERKS[s.perk].price)) return;
      this.perks.add(s.perk);
      this.applyPerk(s.perk);
      this.hud.announce(PERKS[s.perk].name.toUpperCase());
      this.audio.perk?.();
    } else if (s.boxState === 'idle') {
      if (!this.spend(BOX_PRICE)) return;
      s.boxState = 'cycling';
      s.t = 0;
      s.swapT = 0;
      this.audio.boxOpen?.();
    } else if (s.boxState === 'offer') {
      this.weapons.give(s.result);
      this.audio.pickup?.();
      this.closeBox(s);
    }
  }

  applyPerk(id) {
    if (id === 'ironhide') {
      this.maxHealth = 250;
      this.health = 250;
    } else if (id === 'quickhands') {
      this.weapons.reloadMult = 0.5;
    } else if (id === 'swift') {
      this.player.speedMult = 1.15;
      this.player.sprintMult = 1.8;
    } else if (id === 'hollow') {
      this.dmgMult = 1.3;
    }
    this.hud.setPerks([...this.perks].map((p) => PERKS[p]));
  }

  updateStations(dt) {
    const p = this.player.pos;
    let near = null;
    let nearD = 2.5;
    for (const s of this.stations) {
      const d = Math.hypot(p.x - s.x, p.z - s.z);
      s.label.material.opacity = THREE.MathUtils.clamp(1 - (d - 10) / 12, 0, 1);
      if (d < nearD) { near = s; nearD = d; }
      if (s.display) s.display.rotation.y += dt * 0.8;
      if (s.orb) {
        s.orb.rotation.y += dt * 1.5;
        s.orb.position.y = 2.0 + Math.sin(performance.now() * 0.002) * 0.08;
      }
      if (s.kind === 'box') this.updateBox(s, dt);
      if (s.kind === 'forge') this.updateForge(s, dt);    }
    // gates and windows compete with stations for the prompt
    const bi = this.base.interactable(p);
    if (bi && bi.d < nearD) near = bi;
    const help = this.coop?.revivePrompt();
    this.nearStation = this.state === 'playing' && !this.downed && !help ? near : null;
    const pr = help || (this.nearStation ? this.promptFor(this.nearStation) : null);
    this.hud.prompt(pr, this.points);
  }

  // Three hammer blows with sparks while a weapon is being forged.
  updateForge(s, dt) {
    const F = s.forge;
    if (F.t <= 0) {
      F.arm.rotation.z = THREE.MathUtils.damp(F.arm.rotation.z, -0.35, 6, dt);
      F.piece.visible = false;
      F.halo.scale.setScalar(2.6 + Math.sin(performance.now() * 0.003) * 0.15);
      return;
    }
    F.t -= dt;
    F.piece.visible = true;
    const elapsed = FORGE_TIME - F.t;
    const cycle = (elapsed % 0.9) / 0.9;
    // slow lift, fast drop
    F.arm.rotation.z = cycle < 0.75 ? 0.04 - (cycle / 0.75) * 0.95 : -0.91 + ((cycle - 0.75) / 0.25) * 1.0;
    const strikes = Math.floor((elapsed + 0.02) / 0.9);
    if (strikes > F.strikes) {
      F.strikes = strikes;
      const p = F.piece.getWorldPosition(new THREE.Vector3());
      this.effects.sparks(p);
      this.effects.emit(p, { count: 18, color: [2, 0.7, 3.5], speed: 4, size: 0.04, life: 0.45, additive: true, gravity: 7 });
      this.audio.forgeStrike?.();
    }
    F.halo.scale.setScalar(3.4 + Math.random() * 0.5);
  }

  updateBox(s, dt) {
    s.t += dt;
    if (s.boxState === 'cycling' || s.boxState === 'offer') {
      s.lid.rotation.x = THREE.MathUtils.damp(s.lid.rotation.x, -1.9, 8, dt);
    } else {
      s.lid.rotation.x = THREE.MathUtils.damp(s.lid.rotation.x, 0, 8, dt);
    }
    if (s.boxState === 'cycling') {
      s.swapT -= dt;
      const rise = Math.min(1, s.t / 3);
      if (s.swapT <= 0) {
        s.swapT = 0.06 + rise * 0.3;
        const ids = Object.keys(s.models);
        s.shown = ids[(Math.random() * ids.length) | 0];
        for (const [id, m] of Object.entries(s.models)) m.visible = id === s.shown;
        this.audio.tick?.();
      }
      for (const m of Object.values(s.models)) m.position.y = 0.5 + rise * 0.9;
      if (s.t > 3.4) {
        const pool = BOX_POOL.filter(([id]) => !this.weapons.owns(id));
        let r = this.rng.box() * pool.reduce((a, [, w]) => a + w, 0);
        let pick = pool[0][0];
        for (const [id, w] of pool) { r -= w; if (r <= 0) { pick = id; break; } }
        s.result = pick;
        for (const [id, m] of Object.entries(s.models)) m.visible = id === pick;
        s.boxState = 'offer';
        s.t = 0;
        this.audio.boxReveal?.();
      }
    } else if (s.boxState === 'offer') {
      const m = s.models[s.result];
      m.position.y = 1.4 - Math.min(1, s.t / 8) * 0.8; // sinks back as time runs out
      m.visible = s.t < 6 || Math.sin(s.t * 20) > 0;
      if (s.t > 8) this.closeBox(s);
    } else if (s.boxState === 'closing' && s.t > 0.6) {
      s.boxState = 'idle';
    }
    s.beam.material.uniforms.uColor.value.setRGB(0.25, 1.2, 1.8).multiplyScalar(s.boxState === 'idle' ? 1 : 2);
  }

  // --- per-frame -------------------------------------------------------------
  update(dt) {
    const P = this.player;
    if (this.state === 'dying') {
      this.deathT += dt;
      P.deathT = Math.min(1, this.deathT / 1.2);
      if (this.deathT > 2.4) {
        this.state = 'gameover';
        const stats = this.summary();
        const outcome = this.profile?.record(stats) || { records: {}, unlocked: [] };
        this.onGameOver?.({ ...stats, ...outcome });
      }
    }

    if (this.state === 'playing') {
      this.run.time += dt;
      this.trackProgress();
      // round flow
      if (this.coop && !this.coop.authority) {
        // the host runs the rounds
      } else if (this.intermission > 0) {
        this.intermission -= dt;
        if (this.intermission <= 0) this.startRound(this.round + 1);
      } else {
        this.spawnTimer -= dt;
        if (this.toSpawn > 0 && this.spawnTimer <= 0 && this.zombies.aliveCount < this.maxAlive(this.round)) {
          if (this.spawnZombie()) this.toSpawn--;
          this.spawnTimer = this.spawnInterval(this.round);
        }
        if (this.toSpawn === 0 && this.zombies.aliveCount === 0) this.endRound();
      }

      // health regen
      this.regenDelay -= dt;
      if (!this.downed && this.regenDelay <= 0 && this.health < this.maxHealth) {
        this.health = Math.min(this.maxHealth, this.health + 60 * dt);
      }
      for (const k of Object.keys(this.timers)) this.timers[k] = Math.max(0, this.timers[k] - dt);
    }

    if (this.state === 'playing' || this.state === 'dying') {
      const ctx = { player: P, game: this, camera: this.camera, effects: this.effects, audio: this.audio };
      if (!this.coop) this.zombies.update(dt, ctx);
      else if (this.coop.authority) this.zombies.update(dt, { ...ctx, ...this.coop.targeting() });
      else this.zombies.updatePuppets(dt, ctx);
    }

    // keep the player out of zombie bodies
    for (const z of this.zombies.list) {
      if (z.state === 'dead') continue;
      const dx = P.pos.x - z.pos.x;
      const dz = P.pos.z - z.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 0.55 && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        P.pos.x = z.pos.x + (dx / d) * 0.74;
        P.pos.z = z.pos.z + (dz / d) * 0.74;
      }
    }

    // power-ups
    for (let i = this.powerups.length - 1; i >= 0; i--) {
      const pu = this.powerups[i];
      pu.t += dt;
      pu.core.rotation.y += dt * 2;
      pu.core.rotation.x += dt * 1.3;
      pu.ring.rotation.y += dt * 1.2;
      pu.mesh.position.y += Math.sin(pu.t * 3) * 0.003;
      pu.mesh.visible = pu.t < 20 || Math.sin(pu.t * 18) > -0.2;
      const d = Math.hypot(P.pos.x - pu.mesh.position.x, P.pos.z - pu.mesh.position.z);
      if ((d < 1.6 && P.alive && !this.downed) || pu.t > 26) {
        if (pu.t <= 26) {
          if (this.coop) this.coop.takePowerup(pu);
          else this.applyPowerup(pu.type);
        }
        this.scene.remove(pu.mesh);
        this.powerups.splice(i, 1);
      }
    }

    this.updateStations(dt);
    this.base.update(dt, this.round);
    this.base.updateTorches(dt, 1 - this.world.day, P.pos);

    // Hold E at a broken window to nail boards back up (one every 0.75 s).
    const ns = this.nearStation;
    if (ns?.kind === 'window' && this.useHeld && this.state === 'playing') {
      this.repairT += dt;
      if (this.repairT >= SOLO.repairEvery) {
        this.repairT = 0;
        // can't rebuild while a zombie is climbing through
        if (this.coop && !this.coop.authority) {
          this.coop.repair(ns.win);
        } else if (!ns.win.busy && this.base.repairBoard(ns.win)) {
          this.run.boards++;
          if (this.repairPoints < REPAIR_CAP) {
            this.repairPoints += REPAIR_POINTS;
            this.addPoints(REPAIR_POINTS);
          }
        }
      }
    } else {
      this.repairT = SOLO.repairEvery * 0.7; // first board goes up quickly
    }

    // Name a compound the first time you walk into it.
    if (this.state === 'playing') {
      const zi = zoneAt(P.pos.x, P.pos.z);
      if (zi > 0 && !this.visited.has(zi)) {
        this.visited.add(zi);
        this.hud.banner(ZONES[zi].name.toUpperCase(), '');
      }
    }

    // HUD
    this.hud.setHealth(this.health / this.maxHealth);
    this.hud.setStamina(P.stamina, P.exhausted);
    this.hud.setPowerups(this.timers);
    const w = this.weapons.current;
    if (w) {
      const d = weaponStats(w);
      this.hud.setAmmo(d.name, w.mag, w.reserve, d.mag, this.weapons.state === 'reloading');
    }
    this.audio.setDanger?.(this.state === 'playing' ? Math.min(1, this.zombies.aliveCount / 10) : 0,
      this.state === 'playing' && this.health / this.maxHealth < 0.4);
  }
}
