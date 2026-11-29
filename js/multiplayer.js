// Multiplayer client. The host's server.py keeps the world; this connects to
// it, shows the other players, and syncs gates, coins, chat and your save.
//
// Zombies and rounds are shared through coop.js.
import * as THREE from 'three';
import { gunMaterials } from './gunmodels.js';
import { buildWeaponModel, rayWorld, WEAPONS } from './weapons.js';
import { label, glowSprite } from './sprites.js';
import { PERKS } from './game.js';
import { Coop } from './coop.js';

const PROTOCOL = 3;
const SEND_EVERY = 1 / 15;

// Is this page being served by a multiplayer host?
export async function serverInfo() {
  try {
    const r = await fetch('api/info', { cache: 'no-store' });
    if (!r.ok) return null;
    const info = await r.json();
    return info.server === 'nightfall' ? info : null;
  } catch {
    return null;
  }
}

// --- the other players -----------------------------------------------------
function soldier(name) {
  const M = gunMaterials();
  // the viewmodel camo is bright; dim it so it doesn't glare in the world
  const camo = M.sleeve.clone();
  camo.color.set(0x77785f);
  const skin = new THREE.MeshStandardMaterial({ color: 0xc9967a, roughness: 0.65 });
  const root = new THREE.Group();
  const mesh = (geo, mat, x, y, z, parent = root) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  const capsule = (r, len) => new THREE.CapsuleGeometry(r, len, 5, 14);
  const legs = [-1, 1].map((sx) => {
    const leg = new THREE.Group();
    leg.position.set(sx * 0.11, 0.92, 0);
    root.add(leg);
    mesh(capsule(0.085, 0.62), camo, 0, -0.39, 0, leg);
    mesh(new THREE.BoxGeometry(0.14, 0.13, 0.27), M.rubber, 0, -0.85, -0.04, leg);
    return leg;
  });
  const torso = new THREE.Group();
  torso.position.y = 0.92;
  root.add(torso);
  mesh(capsule(0.17, 0.34), camo, 0, 0.32, 0, torso).scale.set(1.15, 1, 0.8);
  mesh(new THREE.BoxGeometry(0.36, 0.34, 0.3), M.pad, 0, 0.34, 0, torso); // plate carrier
  mesh(new THREE.BoxGeometry(0.3, 0.32, 0.12), M.pouch, 0, 0.32, 0.2, torso); // backpack
  for (const x of [-0.1, 0, 0.1]) mesh(new THREE.BoxGeometry(0.08, 0.11, 0.05), M.pouch, x, 0.24, -0.17, torso);
  mesh(new THREE.SphereGeometry(0.12, 22, 16), skin, 0, 0.75, 0, torso);
  mesh(new THREE.SphereGeometry(0.14, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), M.olive, 0, 0.775, 0, torso);
  // arms and weapon pitch together around the shoulders
  const aim = new THREE.Group();
  aim.position.set(0, 0.52, 0);
  torso.add(aim);
  const limb = (a, b, r, mat) => {
    const d = new THREE.Vector3().subVectors(b, a);
    const m = mesh(capsule(r, d.length()), mat, 0, 0, 0, aim);
    m.position.copy(a).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  limb(V(0.22, 0, 0), V(0.24, -0.2, -0.06), 0.062, camo);
  limb(V(0.24, -0.2, -0.06), V(0.11, -0.14, -0.26), 0.048, camo);
  limb(V(-0.22, 0, 0), V(-0.18, -0.18, -0.2), 0.062, camo);
  limb(V(-0.18, -0.18, -0.2), V(0.04, -0.11, -0.48), 0.048, camo);
  mesh(new THREE.SphereGeometry(0.05, 12, 10), M.glove, 0.1, -0.13, -0.27, aim);
  mesh(new THREE.SphereGeometry(0.05, 12, 10), M.glove, 0.05, -0.11, -0.49, aim);
  const gunHolder = new THREE.Group();
  gunHolder.position.set(0.09, -0.09, -0.32);
  aim.add(gunHolder);
  const flash = glowSprite([3, 2, 0.8], 0.45);
  flash.visible = false;
  aim.add(flash);
  const tag = label(name, '', '#d8f6ff');
  tag.position.y = 2.25;
  tag.scale.set(1.7, 0.53, 1);
  root.add(tag);
  return { root, legs, torso, aim, gunHolder, flash, tag };
}

export class Multiplayer {
  constructor({ scene, world, player, weapons, effects, audio, hud, game }) {
    Object.assign(this, { scene, world, player, weapons, effects, audio, hud, game });
    this.ws = null;
    this.id = 0;
    this.name = '';
    this.worldName = '';
    this.codes = [];
    this.others = new Map();
    this.coop = null;
    this.sendT = 0;
    this.saveT = 0;
    this.lastSave = '';
    this.onClosed = null;
    this.chatLog = document.getElementById('chatLog');
    world.coins.forEach((c, i) => { c.id = i; }); // same seed = same order for everyone
  }

  get connected() {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN && this.id > 0;
  }

  // Resolves once the server lets us in; rejects with its reason otherwise.
  join(name, password) {
    this.leave();
    return new Promise((resolve, reject) => {
      const endpoint = new URL('ws', location.href);
      endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(endpoint);
      this.ws = ws;
      let settled = false;
      const timer = setTimeout(() => {
        settled = true;
        ws.close();
        reject(new Error('Couldn’t connect to the host in time. Try joining again.'));
      }, 8000);
      ws.onopen = () => ws.send(JSON.stringify({ t: 'join', v: PROTOCOL, name, password }));
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.t === 'denied') {
          clearTimeout(timer);
          settled = true;
          reject(new Error(msg.reason));
        } else if (msg.t === 'welcome') {
          clearTimeout(timer);
          settled = true;
          this.enter(msg);
          resolve();
        } else this.receive(msg);
      };
      ws.onclose = () => {
        clearTimeout(timer);
        if (this.ws !== ws) return; // an older connection we closed ourselves
        const was = this.id > 0;
        this.ws = null;
        this.cleanup();
        if (!settled) reject(new Error('Could not reach the server.'));
        else if (was) this.onClosed?.('Lost connection to the server.');
      };
    });
  }

  leave() {
    const ws = this.ws;
    if (ws) {
      this.sendSave(true);
      this.ws = null;
      ws.close();
    }
    this.cleanup();
  }

  cleanup() {
    this.coop?.stop();
    this.coop = null;
    for (const o of this.others.values()) this.scene.remove(o.model.root);
    this.others.clear();
    this.id = 0;
    this.session = null;
    this.lastSave = '';
    this.chatLog.textContent = '';
  }

  send(message) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  // Set the local game up from the host's copy of the world.
  enter(msg) {
    const { game, weapons, player, world } = this;
    this.id = msg.id;
    this.name = msg.name;
    this.worldName = msg.world;
    this.codes = msg.codes || [];
    this.publicInvite = msg.publicInvite || '';
    game.reset();
    game.mode = 'world';
    world.dayLength = msg.dayLength;
    world.timeOfDay = msg.time;
    world.freezeTime = false;
    for (const i of msg.gates) this.openGate(i);
    for (const i of msg.coins) this.removeCoin(i);
    const s = msg.save;
    if (s) {
      const inv = s.inventory.filter((w) => WEAPONS[w.id]);
      if (inv.length) {
        weapons.inventory = inv.map((w) => ({ id: w.id, mag: w.mag, reserve: w.reserve, up: w.up }));
        weapons.select(Math.min(s.index, inv.length - 1), true);
      }
      game.points = s.points;
      this.hud.setPoints(game.points);
      for (const p of s.perks) {
        if (!PERKS[p]) continue;
        game.perks.add(p);
        game.applyPerk(p);
      }
      player.pos.set(s.pos[0], Math.max(s.pos[1], world.getHeight(s.pos[0], s.pos[2])), s.pos[2]);
      player.setRotation(s.yaw, 0);
    } else {
      // new to this world: arrive near the middle, not on top of each other
      const a = this.id * 2.4;
      player.pos.set(Math.cos(a) * 2, world.getHeight(Math.cos(a) * 2, Math.sin(a) * 2), Math.sin(a) * 2);
    }
    for (const p of msg.players) this.addPlayer(p.id, p.name, p.s);
    this.coop = new Coop(this);
    game.state = 'playing';
    this.coop.start(msg);
    this.say(null, s ? `Welcome back to ${msg.world}, ${msg.name}.` : `Welcome to ${msg.world}, ${msg.name}.`);
  }

  receive(msg) {
    if (msg.t === 'lobby') {
      const previous = this.session;
      this.session = msg;
      this.onLobby?.(msg, previous);
    } else if (msg.t === 'startDenied') {
      this.onStartDenied?.();
    } else if (msg.t === 'state') {
      const o = this.others.get(msg.id);
      if (o) this.applyState(o, msg.s);
    } else if (msg.t === 'join') {
      this.addPlayer(msg.id, msg.name, null);
      this.say(null, `${msg.name} joined.`);
      this.lastState = null; // resend so the newcomer sees us straight away
    } else if (msg.t === 'leave') {
      const o = this.others.get(msg.id);
      if (o) this.scene.remove(o.model.root);
      this.others.delete(msg.id);
      this.say(null, `${msg.name} left.`);
    } else if (msg.t === 'gate') {
      this.openGate(msg.i);
      this.say(null, `${msg.name} opened a gate.`);
    } else if (msg.t === 'coin') {
      this.removeCoin(msg.i);
    } else if (msg.t === 'chat') {
      this.say(msg.name, msg.text);
    } else if (msg.t === 'time') {
      this.world.timeOfDay = msg.time;
    } else this.coop?.receive(msg);
  }

  openGate(i) {
    const g = this.game.base.gates[i];
    if (g && !g.open) this.game.base.openGate(g);
  }

  removeCoin(id) {
    const w = this.world;
    const i = w.coins.findIndex((c) => c.id === id);
    if (i < 0) return;
    w.coins[i].mesh.parent?.remove(w.coins[i].mesh);
    w.coins.splice(i, 1);
    w.collected++;
  }

  addPlayer(id, name, state) {
    const model = soldier(name);
    model.root.visible = false;
    this.scene.add(model.root);
    const o = { id, name, model, pos: new THREE.Vector3(), target: new THREE.Vector3(), yaw: 0, pitch: 0, tyaw: 0, tpitch: 0, weapon: '', shots: null, phase: 0, flashT: 0, seen: false };
    this.others.set(id, o);
    if (state) this.applyState(o, state);
  }

  applyState(o, s) {
    o.down = s.dn || 0;
    o.target.set(s.p[0], s.p[1], s.p[2]);
    o.tyaw = s.yaw;
    o.tpitch = s.pitch;
    if (!o.seen) {
      o.seen = true;
      o.pos.copy(o.target);
      o.yaw = s.yaw;
      o.model.root.visible = true;
    }
    const key = `${s.w}${s.up ? '+' : ''}`;
    if (key !== o.weapon) {
      o.weapon = key;
      o.model.gunHolder.clear();
      const gun = buildWeaponModel(s.w).group;
      gun.traverse((m) => { if (m.isMesh) m.castShadow = true; });
      o.model.gunHolder.add(gun);
      o.muzzleZ = s.w === 'pistol' ? -0.18 : -0.6;
      o.model.flash.position.set(0.09, -0.04, -0.32 + o.muzzleZ);
    }
    if (o.shots !== null && s.sh > o.shots) this.remoteShot(o);
    o.shots = s.sh;
  }

  remoteShot(o) {
    o.flashT = 0.06;
    const dir = new THREE.Vector3(-Math.sin(o.yaw) * Math.cos(o.pitch), Math.sin(o.pitch), -Math.cos(o.yaw) * Math.cos(o.pitch));
    const eye = o.pos.clone().add(new THREE.Vector3(0, 1.45, 0));
    const from = o.model.flash.getWorldPosition(new THREE.Vector3());
    const dist = rayWorld(this.world, eye, dir, 120);
    this.effects.tracer(from, eye.addScaledVector(dir, dist), o.weapon.endsWith('+') ? [2.6, 0.7, 4] : [2.4, 1.7, 0.8], 0.02);
    const d = o.pos.distanceTo(this.player.pos);
    const vol = 0.5 / (1 + d * 0.12);
    this.audio.noiseHit?.({ dur: 0.14, vol, freq: 2600, freqEnd: 450 });
    this.audio.tone?.({ dur: 0.1, vol: vol * 0.6, freq: 140, freqEnd: 50 });
  }

  // --- local events -----------------------------------------------------------
  gateOpened(index) { this.send({ t: 'gate', i: index }); }

  coinCollected(id) { this.send({ t: 'coin', i: id }); }

  chat(text) {
    if (text.trim()) this.send({ t: 'chat', text: text.trim().slice(0, 120) });
  }

  say(name, text) {
    const line = document.createElement('div');
    if (name) {
      const who = document.createElement('b');
      who.textContent = `${name}: `;
      line.append(who);
    } else line.className = 'system';
    line.append(document.createTextNode(text)); // never parsed as HTML
    this.chatLog.append(line);
    while (this.chatLog.childElementCount > 8) this.chatLog.firstElementChild.remove();
    setTimeout(() => line.classList.add('old'), 9000);
  }

  snapshot() {
    const { player, game, weapons } = this;
    return {
      pos: [+player.pos.x.toFixed(2), +player.pos.y.toFixed(2), +player.pos.z.toFixed(2)],
      yaw: +player.yaw.toFixed(3),
      points: game.points,
      inventory: weapons.inventory.map((w) => ({ id: w.id, mag: w.mag, reserve: w.reserve, up: !!w.up })),
      index: weapons.index,
      perks: [...game.perks]
    };
  }

  sendSave(force = false) {
    if (!this.connected || !this.session?.started) return;
    const data = this.snapshot();
    const text = JSON.stringify(data);
    if (!force && text === this.lastSave) return;
    this.lastSave = text;
    this.send({ t: 'save', data });
  }

  // Runs every frame, even while your own menu is open.
  update(dt) {
    if (!this.connected || !this.session?.started) return;
    const { player, weapons, game } = this;

    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = SEND_EVERY;
      const w = weapons.current;
      const s = {
        p: [+player.pos.x.toFixed(2), +player.pos.y.toFixed(2), +player.pos.z.toFixed(2)],
        yaw: +player.yaw.toFixed(3), pitch: +player.pitch.toFixed(3),
        w: w?.id || 'pistol', up: !!w?.up, sh: game.run.shots,
        dn: game.downed ? (this.coop?.out ? 2 : 1) : 0
      };
      const text = JSON.stringify(s);
      if (text !== this.lastState) {
        this.lastState = text;
        this.send({ t: 'state', s });
      }
    }
    this.saveT -= dt;
    if (this.saveT <= 0) {
      this.saveT = 2;
      this.sendSave();
    }

    this.coop?.update(dt);

    // smooth the others between updates and animate their walk
    const k = 1 - Math.exp(-14 * dt);
    for (const o of this.others.values()) {
      const px = o.pos.x, pz = o.pos.z;
      if (o.pos.distanceToSquared(o.target) > 64) o.pos.copy(o.target);
      else o.pos.lerp(o.target, k);
      o.yaw += Math.atan2(Math.sin(o.tyaw - o.yaw), Math.cos(o.tyaw - o.yaw)) * k;
      o.pitch += (o.tpitch - o.pitch) * k;
      const speed = dt > 0 ? Math.hypot(o.pos.x - px, o.pos.z - pz) / dt : 0;
      o.phase += Math.min(speed, 8) * dt * 2.2;
      const swing = Math.sin(o.phase) * Math.min(0.7, speed * 0.16);
      const m = o.model;
      m.legs[0].rotation.x = swing;
      m.legs[1].rotation.x = -swing;
      m.root.position.copy(o.pos);
      m.root.rotation.set(o.down ? 1.45 : 0, o.yaw, 0, 'YXZ'); // downed: lying on their back
      if (o.down) m.root.position.y += 0.22;
      m.root.visible = o.seen && o.down !== 2;
      m.aim.rotation.x = o.pitch;
      o.flashT -= dt;
      m.flash.visible = o.flashT > 0;
    }
  }

  // positions for the minimap
  markers() {
    return [...this.others.values()].filter((o) => o.seen && o.down !== 2).map((o) => ({ x: o.pos.x, z: o.pos.z, down: !!o.down }));
  }
}
