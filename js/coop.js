// Co-op zombies and rounds. One player's game is the "authority" (normally the
// person hosting): it runs the zombie AI, rounds, barricades and drops and
// sends snapshots. Everyone else shows puppets and reports their hits and
// repairs back. Also handles going down and reviving.
import * as THREE from 'three';
import { isMelee, GRENADES } from './weapons.js';
import { mulberry32 } from './noise.js';
// One list of enemy kinds for both sides of the wire (see zombies.js), so a
// new species cannot be spawnable solo and unserializable in a hosted game.
import { ENEMY_TYPES, killBonus } from './zombies.js';
import { PERKS } from './game.js';

const SNAPSHOT_EVERY = 1 / 12;
const BLEED_OUT = 35;   // seconds before a downed player is out for the round
const REVIVE_TIME = 3;  // seconds holding E
const STATES = ['rising', 'approach', 'breach', 'climb', 'chase', 'attack', 'dead'];
const LIMBS = ['armL', 'armR', 'legL', 'legR'];
const r2 = (v) => Math.round(v * 100) / 100;

export class Coop {
  // net: Multiplayer
  constructor(net) {
    this.net = net;
    this.game = net.game;
    this.authorityId = 0;
    this.nextZombie = 1;
    this.sendT = 0;
    this.bleed = 0;
    this.out = false;     // bled out: back next round
    this.reviveT = 0;
    this.wasBreak = true;
    this.overT = 0;
  }

  get authority() { return this.net.id === this.authorityId; }
  get size() { return this.net.others.size + 1; }

  // --- joining and taking over ----------------------------------------------
  start(msg) {
    const g = this.game;
    this.authorityId = msg.authority;
    g.coop = this;
    this.savedRound = msg.round || 0;
    g.round = this.savedRound;
    g.hud.setRound(g.round);
    if (this.authority) this.takeOver();
  }

  // Become the one who runs the world (first in, or the previous host left).
  takeOver() {
    const g = this.game;
    g.zombies.clear();
    const round = Math.max(g.round, this.savedRound);
    g.round = Math.max(0, round - 1); // replay the round in progress
    g.roundTime = 0;
    g.intermission = this.net.session?.started ? 8 : 4;
    this.nextZombie = 1;
  }

  setAuthority(id) {
    const was = this.authority;
    this.authorityId = id;
    if (!was && this.authority) {
      this.net.say(null, 'You are now running the world.');
      this.takeOver();
    }
  }

  stop() {
    const g = this.game;
    this.standUp();
    g.zombies.clear();
    g.coop = null;
  }

  // --- players as zombie targets (authority) ------------------------------------
  livingPlayers() {
    const g = this.game;
    const list = [];
    if (!g.downed) list.push(g.player);
    for (const o of this.net.others.values()) {
      if (!o.seen || o.down) continue;
      o.target_ = o.target_ || { pos: new THREE.Vector3(), alive: true, remote: o.id };
      o.target_.pos.copy(o.pos);
      list.push(o.target_);
    }
    return list;
  }

  targeting() {
    const living = this.livingPlayers();
    const nobody = { pos: this.game.player.pos, alive: false };
    return {
      target: (z) => {
        let best = nobody, bd = Infinity;
        for (const p of living) {
          const d = (p.pos.x - z.pos.x) ** 2 + (p.pos.z - z.pos.z) ** 2;
          if (d < bd) { bd = d; best = p; }
        }
        return best;
      },
      hurt: (p, amount, from) => {
        if (p.remote) this.net.send({ t: 'hurt', to: p.remote, d: amount, from: [r2(from.x), r2(from.y), r2(from.z)] });
        else this.game.damagePlayer(amount, from);
      },
      grab: (p, from) => {
        if (p.remote) this.net.send({ t: 'grab', to: p.remote, from: [r2(from.x), r2(from.y), r2(from.z)] });
        else this.game.grabPlayer(from);
      }
    };
  }

  spawnFocus() {
    const living = this.livingPlayers();
    return living.length ? living[(Math.random() * living.length) | 0].pos : this.game.player.pos;
  }

  // --- snapshots -------------------------------------------------------------------
  snapshot() {
    const g = this.game;
    const zombies = g.zombies.list.map((z) => {
      if (!z.nid) z.nid = this.nextZombie++;
      const p = z.root.position;
      // The limb bits follow the body plan: four humanoid limbs, or a
      // critter's own channels in order (see z.channels in zombies.js).
      let lost = 0;
      (z.critter ? z.channels : LIMBS).forEach((l, i) => { if (z.lost[l]) lost |= 1 << i; });
      return [z.nid, z.lookSeed, ENEMY_TYPES.indexOf(z.type), r2(p.x), r2(p.y), r2(p.z), r2(z.yaw), STATES.indexOf(z.state),
        r2(z.attackT || 0), lost, z.deathHead ? 1 : 0, r2(z.speed), !!z.grabbing];
    });
    return {
      t: 'sim', r: g.round, rt: r2(g.roundTime), surge: g.lastStand, i: r2(Math.max(0, g.intermission)), z: zombies,
      b: g.base.windows.map((w) => w.boards.reduce((m, b, k) => (b.present ? m | (1 << k) : m), 0)),
      p: g.powerups.map((pu) => [pu.id, pu.type, r2(pu.x), r2(pu.z)])
    };
  }

  applySnapshot(s) {
    if (this.authority) return;
    const g = this.game;
    const Z = g.zombies;
    const onBreak = s.i > 0;
    if (s.r !== g.round) {
      g.round = s.r;
      g.hud.setRound(s.r, true);
      if (!onBreak && s.r > 0) {
        g.hud.banner(`ROUND ${s.r}`);
        g.events.emit('round:start', { round: s.r });
      }
    }
    if (onBreak && !this.wasBreak && s.r > 0) {
      g.hud.banner(`ROUND ${s.r} SURVIVED`, 'Restock while you can');
      g.events.emit('round:end', { round: s.r });
      this.newRound();
    }
    this.wasBreak = onBreak;
    g.intermission = s.i;
    if (!onBreak && s.surge && !g.lastStand) {
      g.hud.announce('FINAL SURGE');
      g.events.emit('round:surge', { round: s.r });
      g.lastStand = true;
    }
    if (onBreak || !s.surge) g.lastStand = false;
    g.roundTime = Number.isFinite(s.rt) ? s.rt : 0;

    // zombies
    const known = new Map(Z.list.map((z) => [z.nid, z]));
    for (const [nid, seed, type, x, y, z, yaw, state, attackT, lost, head, speed, grabbing] of s.z) {
      let q = known.get(nid);
      known.delete(nid);
      if (!q) {
        if (STATES[state] === 'dead') continue;
        q = Z.spawn(x, z, { health: 1e9, speed, type: ENEMY_TYPES[type] || 'walker', damage: 0 }, mulberry32(seed));
        q.nid = nid;
        q.pos.set(x, y, z);
        q.net = { pos: new THREE.Vector3(x, y, z), yaw };
        q.root.position.set(x, y, z);
      }
      q.net.pos.set(x, y, z);
      q.net.yaw = yaw;
      q.speed = speed;
      q.attackT = attackT;
      q.grabbing = grabbing;
      (q.critter ? q.channels : LIMBS).forEach((l, i) => { if (lost & (1 << i) && !q.lost[l]) Z.sever(q, l, null); });
      if (STATES[state] === 'dead') {
        if (q.state !== 'dead') {
          q.deathHead = !!head;
          if (head) { q.head.visible = false; q.stump.visible = true; }
          Z.startDeath(q, null, 0);
        }
      } else if (q.state !== 'dead') q.state = STATES[state];
    }
    for (const q of known.values()) {
      if (q.state === 'dead') continue; // let the body finish falling
      Z.group.remove(q.root);
      Z.list.splice(Z.list.indexOf(q), 1);
    }

    // barricades
    s.b.forEach((mask, i) => {
      const w = g.base.windows[i];
      if (!w) return;
      const want = [...Array(w.boards.length).keys()].filter((k) => mask & (1 << k)).length;
      let have = g.base.boardsLeft(w);
      while (have > want && g.base.tearBoard(w)) have--;
      while (have < want && g.base.repairBoard(w)) have++;
    });

    // power-up drops
    const ids = new Set(s.p.map((p) => p[0]));
    for (let i = g.powerups.length - 1; i >= 0; i--) {
      if (!ids.has(g.powerups[i].id)) {
        g.scene.remove(g.powerups[i].mesh);
        g.powerups.splice(i, 1);
      }
    }
    for (const [id, type, x, z] of s.p) {
      if (!g.powerups.some((p) => p.id === id) && !this.taken?.has(id)) g.createPowerup(type, x, z, id);
    }
  }

  // --- guest actions -----------------------------------------------------------
  reportHit(z, dmg, part, point, dir, weaponId) {
    const g = this.game;
    g.effects.blood(point, dir || new THREE.Vector3(0, 1, 0), false);
    if (dir) g.zombies.addWound(z, part, point, dir);
    z.flinch = Math.min(1, z.flinch + 0.35);
    g.events.emit('enemy:hit', { enemy: z, part, killed: false, damage: dmg, weaponId });
    g.hud.hitmarker(false, part === 'head');
    if (g.damageNumbers) g.hud.damageNumber(point, dmg, part === 'head', g.timers.insta > 0);
    this.net.send({
      t: 'hit', z: z.nid, d: dmg, part, w: weaponId,
      point: [r2(point.x), r2(point.y), r2(point.z)], dir: dir ? [r2(dir.x), r2(dir.y), r2(dir.z)] : [0, 0, 1]
    });
  }

  repair(win) {
    this.net.send({ t: 'repair', w: this.game.base.windows.indexOf(win) });
  }

  takePowerup(pu) {
    (this.taken || (this.taken = new Set())).add(pu.id);
    if (this.authority) {
      this.game.applyPowerup(pu.type);
      this.net.send({ t: 'power', type: pu.type });
    } else this.net.send({ t: 'pickup', id: pu.id });
  }

  // --- messages --------------------------------------------------------------
  receive(msg) {
    const g = this.game;
    if (msg.t === 'sim') this.applySnapshot(msg);
    else if (msg.t === 'auth') this.setAuthority(msg.id);
    else if (msg.t === 'camp') g.hud.announce('THE FOG IS CLOSING IN - KEEP MOVING');
    else if (msg.t === 'grab') g.grabPlayer(new THREE.Vector3(...msg.from));
    else if (msg.t === 'hurt') {
      g.damagePlayer(msg.d, new THREE.Vector3(...msg.from));
    } else if (msg.t === 'award') {
      g.addPoints(msg.points);
      if (msg.kill) {
        g.kills++;
        if (msg.head) g.headshots++;
        g.run.byWeapon[msg.w] = (g.run.byWeapon[msg.w] || 0) + 1;
        g.hud.hitmarker(true, msg.head);
      }
      if (msg.board) g.run.boards++;
    } else if (msg.t === 'power') {
      g.applyPowerup(msg.type);
    } else if (msg.t === 'revive') {
      this.standUp();
      g.health = Math.ceil(g.maxHealth / 2);
      g.hud.announce(`REVIVED BY ${msg.name.toUpperCase()}`);
    } else if (!this.authority) {
      return;
    } else if (msg.t === 'hit') {
      this.applyRemoteHit(msg);
    } else if (msg.t === 'repair') {
      const w = g.base.windows[msg.w];
      const player = this.net.others.get(msg.from);
      if (!player?.seen || player.down || !w || w.busy || !g.base.zoneOpen[w.zone]) return;
      if (Math.abs(player.pos.y - w.y) > 1.3) return;
      if (Math.hypot(player.pos.x - w.in.x, player.pos.z - w.in.z) > 2.4) return;
      if (!g.base.repairBoard(w)) return;
      const points = g.repairReward();
      this.net.send({ t: 'award', to: msg.from, points, board: true });
    } else if (msg.t === 'pickup') {
      const i = g.powerups.findIndex((p) => p.id === msg.id);
      if (i < 0) return;
      const [pu] = g.powerups.splice(i, 1);
      g.scene.remove(pu.mesh);
      g.applyPowerup(pu.type);
      this.net.send({ t: 'power', type: pu.type });
    }
  }

  applyRemoteHit(msg) {
    const g = this.game;
    const z = g.zombies.list.find((q) => q.nid === msg.z);
    if (!z || z.state === 'dead') return;
    const point = new THREE.Vector3(...msg.point);
    const dir = new THREE.Vector3(...msg.dir).normalize();
    // A guest's part name is trusted only if that body has it: a hound's
    // legs are named like a spider's, not like a person's arms and legs.
    const part = msg.part === 'head' || msg.part === 'body' || z.channels.includes(msg.part) ? msg.part : 'body';
    const killed = g.zombies.damage(z, g.timers.insta > 0 ? 1e7 : msg.d, part, dir, point);
    g.effects.blood(point, dir, killed && part === 'head');
    let points = 10;
    if (killed) {
      // Closing on a zombie with a sidearm or spending a grenade is the hard
      // way to take a kill, in co-op exactly as in solo. Brutes and critters
      // pay their own bonus (see killBonus in zombies.js).
      points = (isMelee(msg.w) || !!GRENADES[msg.w] ? 130 : part === 'head' ? 100 : 60) + killBonus(z);
      g.maybeDrop(z.pos);
    }
    this.net.send({ t: 'award', to: msg.from, points, kill: killed, head: killed && part === 'head', w: msg.w });
  }

  // --- downed / revive / game over ---------------------------------------------
  goDown() {
    const g = this.game;
    if (g.downed) return;
    g.downed = true;
    this.out = false;
    this.bleed = BLEED_OUT;
    g.player.deathT = 0.65; // camera drops to the ground
    g.weapons.trigger = false;
    g.weapons.ads = false;
    g.hud.banner('YOU’RE DOWN', 'A teammate can revive you (hold E beside you)');
    g.events.emit('player:downed');
  }

  standUp() {
    const g = this.game;
    g.downed = false;
    this.out = false;
    g.player.deathT = 0;
    g.regenDelay = 0;
  }

  // between rounds everyone who was out comes back
  newRound() {
    if (!this.game.downed) return;
    this.standUp();
    this.game.health = this.game.maxHealth;
    this.game.player.pos.set(0, this.game.world.getHeight(0, 0), 0);
    this.game.hud.announce('BACK IN THE FIGHT');
  }

  nearbyDowned() {
    if (this.game.downed) return null;
    const p = this.game.player.pos;
    for (const o of this.net.others.values()) {
      if (o.down === 1 && o.pos.distanceTo(p) < 2.2 && Math.abs(o.pos.y - p.y) < 1.3) return o;
    }
    return null;
  }

  revivePrompt() {
    if (this.game.downed) return { text: this.out ? 'You’re out until the next round' : `Bleeding out: ${Math.ceil(this.bleed)} s`, cost: null };
    const o = this.nearbyDowned();
    return o ? { text: `Hold to revive ${o.name}${this.reviveT > 0 ? ` ${Math.round((this.reviveT / REVIVE_TIME) * 100)}%` : ''}`, cost: null } : null;
  }

  // every frame
  update(dt) {
    const g = this.game;
    if (g.state !== 'playing') return;
    if (this.authority) {
      // fallen players return when a round ends
      const onBreak = g.intermission > 0 && g.round > 0;
      if (onBreak && !this.wasBreak) this.newRound();
      this.wasBreak = onBreak;
      this.sendT -= dt;
      if (this.sendT <= 0) {
        this.sendT = SNAPSHOT_EVERY;
        this.net.send(this.snapshot());
      }
      // everyone down = game over (after a moment)
      const allDown = g.downed && [...this.net.others.values()].every((o) => !o.seen || o.down);
      this.overT = allDown ? this.overT + dt : 0;
      if (this.overT > 2) {
        this.overT = -Infinity;
        this.net.send({ t: 'over' });
      }
    }
    if (g.downed && !this.out) {
      this.bleed -= dt;
      if (this.bleed <= 0) this.out = true;
    }
    const o = g.useHeld ? this.nearbyDowned() : null;
    this.reviveT = o ? this.reviveT + dt * [...g.perks].reduce((m, p) => m * (PERKS[p].reviveMult ?? 1), 1) : 0;
    if (o && this.reviveT >= REVIVE_TIME) {
      this.reviveT = 0;
      o.down = 0;
      this.net.send({ t: 'revive', to: o.id });
      g.addPoints(100);
    }
  }
}
