// Zombie-survival director: rounds, spawning, points, player health, buy
// stations (weapon crates, the Fortune Crate, perk shrines, the Gadget Bench)
// and power-ups.
import * as THREE from 'three';
import { WEAPONS, buildWeaponModel, weaponStats, FORGED_NAMES, GRENADES, GADGETS, isMelee } from './weapons.js';
import { LOADOUTS, dailyInfo, stream } from './progression.js';
import { label } from './sprites.js';
import { Base } from './base.js';
import { Throwables } from './throwables.js';
import { Turrets } from './turrets.js';
import { ZONES, STATIONS, zoneAt } from './layout.js';
import { killBonus } from './zombies.js';
import { VERMIN } from './vermin.js';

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
const BOX_POOL = [['smg', 16], ['shotgun', 16], ['rifle', 18], ['dmr', 16], ['lmg', 20], ['plasma', 10],
  ['marshal', 12], ['courier', 14], ['breach', 12], ['sentinel', 12]];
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
    // Severed-limb stats count the person-shaped bodies: a spider's leg is
    // not the "crawler" mechanic, so it must not inflate the run stats.
    zombies.onSever = (z, part) => {
      if (z.critter) return;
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
    // The grenade pouch's physics lives here, not in the weapon system: it
    // damages zombies, tears barricades and leaves a fire in the world, which
    // is game state, not hand state.
    this.throwables = new Throwables({ game: this, world, effects, audio, scene, camera });
    // The plant kit lives with the director for the same reason the pouch
    // does: a turret costs points to buy, damages the dead, and its rounds
    // count toward the run's stats, which is round state rather than hand
    // state. It is built before buildStations because the Gadget Bench
    // displays a clone of the same model.
    this.turrets = new Turrets({ game: this, world, zombies: this.zombies, effects, audio, hud, scene, camera });
    this.turretCredit = 0;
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
    this.run = { shots: 0, hits: 0, limbs: 0, crawlers: 0, melee: 0, boards: 0, gates: 0, forged: 0,
      turrets: 0, time: 0, earned: 0, byWeapon: {} };
    // Which enemy kinds this run has met, so a new species is only named once
    // (kept out of run, which is reported and saved as plain numbers).
    this.seenKinds = new Set();
    this.knifeIssued = false;
    this.throwHinted = false; // the throw-guide hint, once per run
    this.daily = null;
    this.rng = { spawn: Math.random, box: Math.random, drop: Math.random };
    this.zombies.clear();
    for (const p of this.powerups) this.scene.remove(p.mesh);
    this.powerups = [];
    this.round = 0;
    this.points = 500;
    this.kills = 0;
    this.headshots = 0;
    this.downed = false;
    this.nearStation = null;
    this.maxHealth = 100;
    this.health = 100;
    this.regenDelay = 0;
    this.perks = new Set();
    this.timers = { double: 0, insta: 0 };
    this.roundTime = 0;
    this.lastStand = false;
    this.campPositions = new Map();
    this.hud.setRoundTime(0);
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
    this.player.grabTime = 0;
    this.player.crouched = false;
    this.player.jumpHeld = false;
    this.player.speedMult = 1;
    this.player.sprintMult = 1;
    this.player.stamina = 1;
    this.player.exhausted = false;
    this.player.deathT = 0;
    this.player.pos.set(0, this.world.getHeight(0, 0), 0);
    this.player.eyeFloor = this.player.pos.y;
    this.player.wasOnStairs = false;
    this.player.vel.set(0, 0, 0);
    this.player.setRotation(-0.6, 0.02);
    this.weapons.reset();
    this.weapons.reloadMult = 1;
    this.throwables.reset();
    // A new run plants nothing and owes nothing: purchases do not survive
    // a restart, and neither do the plants or their colliders.
    this.turrets.reset();
    this.turretCredit = 0;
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
      // A grenade or a generic swing has no WEAPONS entry of its own, so the
      // favourite falls back to the pouch name and the old "Melee" label. A
      // turret's rounds are reported the same way: by the gadget's name.
      favourite: fav ? (fav[0] === 'melee' ? 'Melee' : WEAPONS[fav[0]]?.name ?? GRENADES[fav[0]]?.name ?? GADGETS[fav[0]]?.name) : '—'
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

  repairReward() {
    if (this.repairPoints >= REPAIR_CAP) return 0;
    this.repairPoints += REPAIR_POINTS;
    return REPAIR_POINTS;
  }

  onShotFired() { this.run.shots++; }
  onShotHit() { this.run.hits++; }

  // --- rounds -----------------------------------------------------------
  // How many can be attacking at once, and how fast they arrive.
  maxAlive(n) {
    return Math.round(Math.min(14, 3 + Math.ceil(n * 0.9)) * (1 + 0.35 * ((this.coop?.size || 1) - 1)));
  }

  spawnInterval(n) {
    const team = 1 + 0.35 * ((this.coop?.size || 1) - 1);
    const pace = Math.max(1.3, 9 / (1 + (n - 1) * 0.11) / team);
    return this.lastStand ? pace * 0.45 : pace;
  }

  updateCamping(dt) {
    const players = this.coop ? this.coop.livingPlayers() : [this.player];
    const targets = this.coop?.targeting();
    for (const player of players) {
      const id = player.remote || 0;
      let spot = this.campPositions.get(id);
      if (!spot || Math.hypot(spot.x - player.pos.x, spot.z - player.pos.z) > 4) {
        spot = { x: player.pos.x, z: player.pos.z, seconds: 0, nextDamage: 60 };
        this.campPositions.set(id, spot);
      }
      if (spot.seconds < 45 && spot.seconds + dt >= 45) {
        if (id) this.coop.net.send({ t: 'camp', to: id });
        else this.hud.announce('THE FOG IS CLOSING IN - KEEP MOVING');
      }
      spot.seconds += dt;
      if (spot.seconds >= spot.nextDamage) {
        spot.nextDamage += 2;
        if (targets) targets.hurt(player, 15, player.pos);
        else this.damagePlayer(15, player.pos);
      }
    }
  }

  // Round 1: 2 pistol body shots. Round 7: ~4 rifle body shots / 2 headshots.
  // Linear to round 9, then +7% per round so late rounds still ramp up.
  zombieHealth(n) {
    const base = n < 10 ? 100 + 42 * (n - 1) : 436 * Math.pow(1.07, n - 9);
    return base * this.rules.hp * (this.modId === 'horde' ? 1.4 : 1);
  }

  roundDuration(n = this.round) {
    return 60 + Math.max(0, n - 1) * 25;
  }

  startRound(n) {
    this.round = n;
    this.roundTime = this.roundDuration();
    this.lastStand = false;
    this.campPositions.clear();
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
    this.zombies.clear();
    this.hud.banner(`ROUND ${this.round} SURVIVED`, 'Repair barricades and restock');
    this.audio.roundEnd?.();
  }

  // Zombies rise outside the walls, a few metres beyond a barricaded window
  // of an unlocked compound (windows near the player are favoured).
  findSpawn(random = Math.random, recovering = false) {
    const p = this.coop ? this.coop.spawnFocus() : this.player.pos;
    const win = recovering ? this.base.nearestWindow(p) : this.base.pickWindow(p, random);
    return win ? { ...win.spawn, window: win } : null;
  }

  // Which kind a spawn roll produces this round. Every kind has a first round
  // it can appear in and a ceiling on its share of the mix, so the enemy
  // roster keeps growing as you survive more rounds without one species
  // swamping the others. The critters' numbers live in VERMIN (see vermin.js).
  enemyChance(n) {
    const C = {
      brute: n >= 7 ? Math.min(0.1, 0.04 + (n - 7) * 0.008) : 0,
      sprinter: n >= 11 ? Math.min(0.25, (n - 10) * 0.04) : 0,
      runner: THREE.MathUtils.clamp((n - 4) * 0.11, 0, 0.65)
    };
    for (const kind in VERMIN) {
      const V = VERMIN[kind];
      C[kind] = n < V.first ? 0 : Math.min(V.cap, V.base + (n - V.first) * V.ramp);
    }
    return C;
  }

  // The body a kind is built from, before the difficulty and daily multipliers
  // are applied at the call site. Health scales with the round like a zombie's,
  // then by the kind's own frame (VERMIN[kind].health): a spider goes down to
  // two rifle shots, a hound takes about as many as a walker.
  enemyStats(n, type, rnd) {
    const V = VERMIN[type];
    if (V) {
      return { health: this.zombieHealth(n) * V.health,
        speed: V.speed[0] + rnd() * (V.speed[1] - V.speed[0]), damage: V.damage };
    }
    switch (type) {
      case 'brute': return { health: this.zombieHealth(n) * 3, speed: 1.9 + rnd() * 0.4, damage: 50 };
      case 'sprinter': return { health: this.zombieHealth(n), speed: 4.3 + rnd() * 0.5, damage: 30 };
      case 'runner': return { health: this.zombieHealth(n), speed: 3.0 + rnd() * 0.6, damage: 30 };
      default: return { health: this.zombieHealth(n),
        speed: 1.0 + rnd() * 0.45 + Math.min(n, 15) * 0.035, damage: 30 };
    }
  }

  spawnZombie() {
    const s = this.findSpawn(this.rng.spawn);
    if (!s) return false;
    s.window.spawns++;
    const n = this.round;
    const D = this.rules;
    const rnd = this.rng.spawn;
    const r = rnd();
    const C = this.enemyChance(n);
    let type = 'walker';
    // Brutes: big, slow-ish, tough, hit hard — one in ~20 from round 7.
    if (rnd() < C.brute) type = 'brute';
    // Spiders from round 5 and hounds from round 8; both are drawn fresh so
    // the humanoid mix downstream of them is unchanged by their arrival.
    else if (rnd() < C.spider) type = 'spider';
    else if (rnd() < C.hound) type = 'hound';
    else if (r < C.sprinter) type = 'sprinter';
    else if (r < C.sprinter + C.runner || this.modId === 'sprint') type = 'runner';
    const S = this.enemyStats(n, type, rnd);
    const z = this.zombies.spawn(s.x, s.z, {
      health: S.health,
      speed: S.speed * D.spd,
      type,
      damage: S.damage * D.dmg
    }, this.daily ? rnd : Math.random);
    z.window = s.window;
    // Name the new enemy the first time it turns up in a run: a thing that
    // comes over the wall has to be learned as different from a thing that
    // boards its way in.
    if (!this.seenKinds.has(type)) {
      this.seenKinds.add(type);
      const V = VERMIN[type];
      if (V) {
        this.hud.announce(V.intro);
        this.audio.critterArrival?.(type);
      }
    }
    // A hound almost never comes alone: the pack-mate takes another window and
    // then runs in on your far side (see the flank handling in zombies.js).
    if (type === 'hound' && rnd() < VERMIN.hound.pack) {
      const mate = this.findSpawn(rnd);
      if (!mate) return true;
      mate.window.spawns++;
      const m = this.enemyStats(n, 'hound', rnd);
      const mz = this.zombies.spawn(mate.x, mate.z, {
        health: m.health, speed: m.speed * D.spd, type: 'hound', damage: m.damage * D.dmg
      }, this.daily ? rnd : Math.random);
      mz.window = mate.window;
    }
    return true;
  }

  // --- combat ---------------------------------------------------------------
  hitZombie(z, dmg, part, point, dir, weaponId, opts = {}) {
    // A gadget's stats are not in WEAPONS: a turret aims with a tracking head
    // of its own, but its rounds still multiply on a headshot like a gun's.
    const def = WEAPONS[weaponId] ?? GADGETS[weaponId];
    if (part === 'head' && def && !opts.noHeadMult) dmg *= def.headMult;
    if (part !== 'head' && part !== 'body') dmg *= 0.85; // limbs soak a little less
    // The Headhunter daily halves body shots - but not for something that has
    // no choice: a swing or a blast lands wherever it lands.
    if (this.modId === 'head' && part !== 'head' && !isMelee(weaponId) && !GRENADES[weaponId]) dmg *= 0.5;
    dmg *= this.dmgMult;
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
      // Closing on a zombie with a sidearm, or spending a grenade, is worth
      // more than a shot: it is the hard way to take a kill.
      const kit = isMelee(weaponId) || !!GRENADES[weaponId];
      if (isMelee(weaponId)) this.run.melee++;
      this.run.byWeapon[weaponId] = (this.run.byWeapon[weaponId] || 0) + 1;
      this.addPoints((kit ? 130 : part === 'head' ? 100 : 60) + killBonus(z) +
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
      // Aim at the middle of the body: a hound's centre is its back, a
      // spider's is its abdomen, both far lower than a person's chest.
      c.y += z.coreY;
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

  // A swing: the held item and its stats. A drawn sidearm reports its own
  // id, damage and reach; a gun reports the old 'melee' poke.
  // Returns whether it found a body, so the weapon system can decide whether
  // the view takes the impact.
  meleeHit(w, def) {
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    const id = def?.melee ? w.id : 'melee';
    const reach = def?.melee ? def.reach : 2.1;
    let best = null;
    let bestD = reach;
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
    if (!best) return false;
    const p = best.pos.clone();
    // A swing meets a critter at its own height: the bar bites at a hound's
    // shoulder and a knife at a spider's carapace, not at chest height. See
    // VERMIN[kind].coreY.
    p.y += best.critter ? best.coreY * 1.2 : (def?.melee ? def.high : 1.2);
    this.hitZombie(best, def?.melee ? def.damage : 160, 'body', p, fwd, id);
    this.audio.meleeHit?.(id);
    this.player.shake = Math.max(this.player.shake, id === 'crowbar' ? 0.24 : 0.1);
    return true;
  }

  // Throw the next grenade the pouch has left, from where the player is
  // looking. The weapon system owns the windup and the counts; this owns
  // what the item then does.
  throwGrenade(id) {
    const item = this.throwables.throw(id);
    // The throw guide is easy to miss if you have never sighted one, so the
    // first throw of a run says what it is showing. Once per run, not once
    // per grenade.
    if (item && !this.throwHinted) {
      this.throwHinted = true;
      this.hud.announce('THE ARC SHOWS WHERE THE CASING LANDS');
    }
    return item;
  }

  // --- the plant kit ---------------------------------------------------------
  // The gadget key (Q) arms placement when a purchase is unspent, and the
  // next press steps it off. The click that nails a turret down is routed
  // here too, because main.js has to know placement is up before it lets
  // Left click mean Fire (see handleMouseAction) - the same key means the
  // shot while the ghost is away and the plant while it is standing.
  turretKey() {
    return this.turrets.planKey();
  }

  plantTurret() {
    return this.turrets.placeKey();
  }

  // True while the ghost is standing somewhere: the one question the input
  // layer asks, and it is the turret module's answer rather than a flag the
  // director could forget to clear.
  get planting() {
    return this.turrets.planning;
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

  grabPlayer(from) {
    if (!this.player.alive || this.downed || this.state !== 'playing' || this.player.grabTime > 0) return;
    this.player.grabbed(from);
    this.hud.announce('GRABBED');
    this.audio.zombieSwipe?.();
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
  powerupPosition(pos) {
    let best = null, bestDistance = Infinity;
    for (const [i, room] of ZONES.entries()) {
      if (!this.base.zoneOpen[i]) continue;
      const margin = 2.1;
      const anchorX = THREE.MathUtils.clamp(pos.x, room.x0 + margin, room.x1 - margin);
      const anchorZ = THREE.MathUtils.clamp(pos.z, room.z0 + margin, room.z1 - margin);
      for (const dx of [0, -2.5, 2.5, -5, 5]) {
        for (const dz of [0, -2.5, 2.5, -5, 5]) {
          const x = THREE.MathUtils.clamp(anchorX + dx, room.x0 + margin, room.x1 - margin);
          const z = THREE.MathUtils.clamp(anchorZ + dz, room.z0 + margin, room.z1 - margin);
          const distance = (x - pos.x) ** 2 + (z - pos.z) ** 2;
          if (distance >= bestDistance) continue;
          const y = this.world.getHeight(x, z);
          if (this.world.nearColliders(x, z).some((c) => y + 1.65 > (c.y ?? y)
              && (x - c.x) ** 2 + (z - c.z) ** 2 < (c.r + 0.75) ** 2)) continue;
          if (this.world.buildings.stairs.some((step) => step.max.y > y + 0.3
              && x > step.min.x - 0.65 && x < step.max.x + 0.65 && z > step.min.z - 0.65 && z < step.max.z + 0.65)) continue;
          best = { x, z };
          bestDistance = distance;
        }
      }
    }
    return best;
  }

  maybeDrop(pos) {
    if (this.drops >= 4 || this.rng.drop() > 0.035) return;
    const spot = this.powerupPosition(pos);
    if (!spot) return;
    this.drops++;
    const entries = Object.entries(POWERUPS);
    let r = this.rng.drop() * entries.reduce((s, [, p]) => s + p.weight, 0);
    let type = entries[0][0];
    for (const [k, p] of entries) {
      r -= p.weight;
      if (r <= 0) { type = k; break; }
    }
    this.createPowerup(type, spot.x, spot.z);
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
    g.add(core, ring);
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
        c.y += z.coreY;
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
      const y = d.loft === undefined ? this.world.getHeight(d.x, d.z) : this.world.buildings.lofts[d.loft].top;
      g.position.set(d.x, y, d.z);
      g.rotation.y = d.wallYaw;
      this.scene.add(g);
      const st = { ...d, group: g, y };
      const shadow = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };
      if (d.loft !== undefined) {
        const wall = shadow(new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.85, 0.18), wood));
        wall.position.set(0, 0.93, -0.35);
        g.add(wall);
      }

      if (d.kind === 'weapon') {
        const rack = shadow(new THREE.Mesh(new THREE.BoxGeometry(2, 0.74, 0.15), wood));
        rack.position.y = 1.35;
        g.add(rack);
        for (const x of [-0.62, 0.62]) {
          const hook = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.36), iron));
          hook.position.set(x, 1.22, 0.19);
          g.add(hook);
        }
        const gun = buildWeaponModel(d.weapon).group;
        gun.scale.setScalar(1.8);
        gun.rotation.y = Math.PI / 2;
        gun.position.set(0.25, 1.42, 0.25);
        g.add(gun);
      } else if (d.kind === 'perk') {
        const P = PERKS[d.perk];
        const cabinet = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.9, 0.35), iron));
        cabinet.position.set(0, 1.18, -0.08);
        g.add(cabinet);
        const enamel = new THREE.MeshStandardMaterial({ color: new THREE.Color(...P.color).multiplyScalar(0.28), roughness: 0.8 });
        const plate = new THREE.Mesh(new THREE.BoxGeometry(0.63, 0.68, 0.04), enamel);
        plate.position.set(0, 1.18, 0.11);
        g.add(plate);
      } else if (d.kind === 'forge') {
        // The Forge: a stone furnace, an anvil and a working drop hammer.
        const forgeMetal = new THREE.MeshStandardMaterial({ color: 0x53434b, roughness: 0.8 });
        const body = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 0.6), stone));
        body.position.set(0, 0.75, -0.45);
        const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.5), forgeMetal);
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
        const piece = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.08), forgeMetal);
        piece.position.set(0, 0.71, 0.3);
        piece.visible = false;
        g.add(body, mouth, chimney, hood, block, anvil, waist, horn, post, arm, piece);
        st.forge = { arm, piece, t: 0, strikes: 0 };
      } else if (d.kind === 'ammo') {
        // Ammo cans on a wall shelf with a backplate.
        const pallet = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.12, 0.9), wood));
        pallet.position.y = 0.89;
        const back = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.78, 0.08), iron));
        back.position.set(0, 1.24, -0.44);
        g.add(back);
        g.add(pallet);
        const can = new THREE.MeshStandardMaterial({ color: 0x5b6339, roughness: 0.55, metalness: 0.35 });
        const brass = new THREE.MeshStandardMaterial({ color: 0xc99a45, roughness: 0.3, metalness: 0.9 });
        const cans = [[-0.32, 0.12, -0.18], [0.0, 0.12, -0.18], [0.32, 0.12, -0.18], [-0.32, 0.12, 0.2], [0.32, 0.12, 0.2], [-0.16, 0.45, -0.18], [0.16, 0.45, -0.18]];
        for (const [x, y, z] of cans) {
          const c = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.33, 0.36), can));
          c.position.set(x, y + 0.995, z);
          c.rotation.y = (Math.random() - 0.5) * 0.12;
          g.add(c);
          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.03), iron);
          handle.position.set(x, y + 1.17, z);
          g.add(handle);
        }
        // the open can at the front: brass rounds visible
        const open = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.36), can));
        open.position.set(0, 1.10, 0.2);
        g.add(open);
        for (let i = 0; i < 6; i++) {
          const r = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 8), brass);
          r.position.set(-0.11 + i * 0.044, 1.27, 0.2);
          g.add(r);
        }
      } else if (d.kind === 'gadget') {
        // The Gadget Bench: a workbench with the turret it sells standing on
        // it. The sample is a clone of the plant model, so the bench and the
        // thing you buy are unmistakably the same object, and it shares the
        // turret's materials (already collected by collectWetMaterials, so
        // the bench's sample gets rain in with the rest of the kit).
        const bench = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.13, 0.72), wood));
        bench.position.y = 0.9;
        g.add(bench);
        for (const [x, z] of [[-0.63, -0.25], [0.63, -0.25], [-0.63, 0.25], [0.63, 0.25]]) {
          const leg = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.88, 0.09), iron));
          leg.position.set(x, 0.45, z);
          g.add(leg);
        }
        const sample = this.turrets.probe.clone();
        sample.visible = true; // the probe is kept hidden on purpose (see Turrets)
        sample.scale.setScalar(0.78);
        sample.position.set(0, 0.97, -0.04);
        sample.rotation.y = -0.6;
        g.add(sample);
        st.sample = sample;
        // The sign hangs ABOVE the sample rather than behind it: a label is a
        // Sprite, and sprites are depth tested, so a name set at board height
        // on a bench whose turret stands a head taller reads as a bare iron
        // plate. The sample's lens tops out near two metres, so the board
        // clears it and the price stays legible from the middle of the camp.
        const board = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.44, 0.07), iron));
        board.position.set(0, 2.42, -0.26);
        g.add(board);
        const enamel = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.32, 0.03),
          new THREE.MeshStandardMaterial({ color: 0x113325, roughness: 0.85 }));
        enamel.position.set(0, 2.42, -0.2);
        g.add(enamel);
        // Brackets from the board to the post behind it, so the sign is
        // obviously carried by the bench rather than floating over it.
        for (const x of [-0.6, 0.6]) {
          const bracket = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.52), iron));
          bracket.position.set(x, 2.36, 0);
          g.add(bracket);
        }
        const tag = label(GADGETS[d.gadget].name.toUpperCase(), null, '#8ff2c4');
        tag.position.set(0, 2.44, 0.1);
        tag.scale.set(1.5, 0.46, 1);
        g.add(tag);
      } else {
        // Fortune Crate: banded chest with a hinged lid.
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
      }
      this.world.addCollider({ x: d.x, y, z: d.z,
        r: d.kind === 'box' || d.kind === 'forge' ? 0.95 : d.kind === 'gadget' ? 0.85 : 0.75, top: 1.4 });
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
      if ((this.coop?.size || 1) < g.minPlayers) return { text: `${ZONES[s.gate.b].name} needs ${g.minPlayers} players`, cost: null };
      if (g.round && this.round < g.round) return { text: `${ZONES[s.gate.b].name} — sealed until round ${g.round}`, cost: null };
      return { text: `Open the gate to the ${ZONES[s.gate.b].name}`, cost: g.price };
    }
    if (s.kind === 'ammo') {
      const full = W.inventory.every((w) => w.reserve >= weaponStats(w).reserve);
      return full ? { text: 'Ammo Cache — your ammo is full', cost: null }
        : { text: s.loft === undefined ? 'Refill all weapons' : 'Observation Locker — refill all weapons', cost: s.price ?? AMMO_PRICE };
    }
    if (s.kind === 'window') {
      return { text: this.repairPoints < REPAIR_CAP ? `Hold to rebuild barrier (+${REPAIR_POINTS} per board)` : 'Hold to rebuild barrier', cost: null };
    }
    if (s.kind === 'forge') {
      const w = W.current;
      if (W.state === 'forging') return { text: 'The Forge is working…', cost: null };
      // The Forge upgrades a gun's damage and magazine: a sidearm has neither,
      // and the grenade pouch is not held, so neither is forgeable.
      if (!w) return { text: 'Nothing in hand to forge', cost: null };
      if (weaponStats(w).melee) return { text: 'A sidearm does not take the Forge', cost: null };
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
    if (s.kind === 'gadget') {
      const T = GADGETS[s.gadget];
      // A gadget is aimed by pointing the view, so it only belongs to mouse
      // play: the bench says so rather than selling points worth spending
      // on a plant nobody can make (see refreshInput's turretBinding).
      if (!this.hud.turretBinding) {
        return { text: `${T.name} needs a mouse and keyboard to plant`, cost: null };
      }
      // An unspent purchase is worth naming on the bench that sold it, or
      // the thing you paid for is easy to forget you still owe.
      if (this.turretCredit) {
        return { text: `Plant a turret: ${this.hud.turretBinding}, then click`, cost: null };
      }
      return { text: `Buy ${T.name}`, cost: T.price };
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
      if ((this.coop?.size || 1) < g.def.minPlayers || (g.def.round && this.round < g.def.round)) { this.audio.deny?.(); return; }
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
      if (this.spend(s.price ?? AMMO_PRICE)) {
        this.weapons.refillAll();
        this.audio.pickup?.();
        this.hud.announce('AMMO REFILLED');
      }
      return;
    }
    if (s.kind === 'gadget') {
      const T = GADGETS[s.gadget];
      if (!this.hud.turretBinding) return; // not plantable with these controls
      if (!this.spend(T.price)) return;
      // A purchase is a plant you owe: the key only means something from here
      // on, and the number of them is what caps how many turrets a run can
      // afford to have watching the compounds.
      this.turretCredit++;
      this.hud.announce(`TURRET PURCHASED — PRESS ${this.hud.turretBinding} TO PLACE IT`);
      return;
    }
    if (s.kind === 'forge') {
      const w = this.weapons.current;
      if (!w || w.up || weaponStats(w).melee || this.weapons.state !== 'idle' || !this.spend(FORGE_PRICE)) return;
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
      if (Math.abs(p.y - s.y) < 1.3 && d < nearD) { near = s; nearD = d; }
      if (s.kind === 'box') this.updateBox(s, dt);
      if (s.kind === 'forge') this.updateForge(s, dt);
    }
    // gates and windows compete with stations for the prompt
    const bi = p.y - this.world.getHeight(p.x, p.z) < 1.3 ? this.base.interactable(p) : null;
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
  }

  // The HUD's kit line: what the melee slot and the grenade pouch hold.
  // Written out in words because "2 / 1" next to a weapon box reads as ammo.
  // The kind a press would spend - the one key 3 has picked, or the nearest
  // kind with stock - is bracketed, the way the weapon box shows which of the
  // two guns is held. Brackets rather than a colour because the line is plain
  // text that has to read the same in every skin.
  kitLine() {
    const W = this.weapons;
    const parts = [];
    if (W.sidearm) parts.push(`${WEAPONS[W.sidearm.id].name} ${W.drawnSidearm ? 'drawn' : 'sheathed'}`);
    else parts.push('No sidearm');
    const spend = W.nextThrowable();
    const left = Object.entries(GRENADES).filter(([id]) => W.pouch[id] > 0);
    parts.push(left.length
      ? `Pouch: ${left.map(([id, g]) => (id === spend ? `[${W.pouch[id]} ${g.short}]` : `${W.pouch[id]} ${g.short}`)).join(', ')}`
      : 'Pouch empty');
    // ...and the plant kit, which the turret module is better placed to
    // describe than the director: an unspent purchase is listed as something
    // you still owe, so a bought turret cannot be forgotten about.
    const turret = this.turrets.kitLine();
    if (turret) parts.push(turret);
    return parts.join(' · ');
  }

  // --- per-frame -------------------------------------------------------------
  update(dt, roundDt = dt) {
    const P = this.player;
    if (this.state === 'dying') {
      this.deathT += dt;
      P.deathT = Math.min(1, this.deathT / 1.2);
      if (this.deathT > 2.4) {
        this.state = 'gameover';
        const stats = this.summary();
        const outcome = this.profile?.record(stats) || { records: {}, unlocked: [] };
        this.reset();
        this.state = 'gameover';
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
        this.intermission -= roundDt;
        if (this.intermission <= 0) this.startRound(this.round + 1);
      } else {
        this.roundTime = Math.max(0, this.roundTime - roundDt);
        if (this.roundTime === 0) {
          this.endRound();
        } else {
          if (this.roundTime <= Math.min(30, this.roundDuration() / 4) && !this.lastStand) {
            this.lastStand = true;
            this.spawnTimer = Math.min(this.spawnTimer, 1);
            this.hud.announce('FINAL SURGE');
            this.audio.finalSurge?.();
          }
          this.spawnTimer -= dt;
          if (this.spawnTimer <= 0 && this.zombies.aliveCount < this.maxAlive(this.round)) {
            this.spawnZombie();
            this.spawnTimer = this.spawnInterval(this.round);
          }
          this.updateCamping(dt);
        }
      }
      const resting = this.intermission > 0;
      this.hud.setRoundTime(resting ? this.intermission : this.roundTime, resting, this.lastStand,
        resting ? (this.round ? SOLO.intermission : 8) : this.roundDuration());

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

    // keep the player out of zombie bodies (a critter's body is smaller, and
    // you have to be able to stand near a hound without one being under you)
    for (const z of this.zombies.list) {
      if (z.state === 'dead') continue;
      const dx = P.pos.x - z.pos.x;
      const dz = P.pos.z - z.pos.z;
      const d2 = dx * dx + dz * dz;
      const min = z.pushR;
      if (d2 < min * min && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        P.pos.x = z.pos.x + (dx / d) * min;
        P.pos.z = z.pos.z + (dz / d) * min;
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
      const d = Math.hypot(P.pos.x - pu.mesh.position.x, P.pos.y + 1.1 - pu.mesh.position.y, P.pos.z - pu.mesh.position.z);
      if ((d < 1.6 && P.alive && !this.downed) || pu.t > 26) {
        if (pu.t <= 26) {
          if (this.coop) this.coop.takePowerup(pu);
          else this.applyPowerup(pu.type);
        }
        this.scene.remove(pu.mesh);
        this.powerups.splice(i, 1);
      }
    }

    // Out of ammo for everything carried: the fight is not over, so the
    // combat knife is issued and drawn by itself. It stays out until you
    // restock at the ammo cache and pick a gun slot again.
    if (this.state === 'playing' && this.weapons.outOfAmmo()) {
      if (!this.weapons.sidearm) this.weapons.giveSidearm('knife');
      if (!this.weapons.drawnSidearm) this.weapons.drawSidearm();
      if (!this.knifeIssued) {
        this.knifeIssued = true;
        this.hud.announce('NO AMMO LEFT — COMBAT KNIFE ISSUED');
        this.audio.knifeIssue?.();
      }
    } else if (this.state === 'playing') {
      this.knifeIssued = false;
    }

    this.updateStations(dt);
    // Grenades keep flying, burning and hissing through the restock break too:
    // a bottle that is still burning at the end of a round stays where it is.
    this.throwables.update(dt);
    // Planted turrets keep watching through the break as well: that is the
    // point of putting one beside a barricade, it works the compounds while
    // your hands are busy on boards and your back is against the wall.
    this.turrets.update(dt);
    this.base.update(dt, this.round, this.coop?.size || 1);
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
          const points = this.repairReward();
          if (points) this.addPoints(points);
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
      this.hud.setAmmo(d.name, w.mag, w.reserve, d.mag, this.weapons.state === 'reloading', d.melee);
    }
    // One line under the weapon box: what the melee slot and the grenade
    // pouch are holding, so spending a grenade is visible rather than
    // something you have to remember.
    this.hud.setKit(this.kitLine());
    const inRound = this.state === 'playing' && this.intermission <= 0;
    const pressure = inRound ? Math.min(1, this.zombies.aliveCount / 16 + this.round / 40 + (this.lastStand ? 0.3 : 0)) : 0;
    this.audio.setDanger?.(pressure, this.state === 'playing' ? this.health / this.maxHealth : 1);
  }
}
