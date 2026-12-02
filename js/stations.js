// Every kind of thing the player walks up to and presses use on: what it
// looks like (build), what the prompt says and costs (prompt), what a press
// does (interact), and any per-frame animation (update). Game.buildStations,
// promptFor, interact and updateStations look the kind up here instead of
// running an if-chain per kind, so a new station kind is one entry.
//
// Every function runs with `this` = the Game (the director), exactly as the
// methods it came from did. build() gets the station record `st` (the layout
// entry plus its group and height), the group `g` to add meshes to, and the
// shared materials. Gates and windows come from base.js, so they have no
// build/radius: only prompt and interact.
//
// layout.js decides where stations go and which weapon/perk/gadget each one
// sells; content.js checks every station names a kind listed here.
import * as THREE from 'three';
import { WEAPONS, buildWeaponModel, weaponStats, FORGED_NAMES, GADGETS } from './weapons.js';
import { label } from './sprites.js';
import { ZONES } from './layout.js';
// game.js imports this module too; PERKS and the repair numbers are only read
// when a function runs, never while either module loads, so the cycle is safe.
import { PERKS, REPAIR_CAP, REPAIR_POINTS } from './game.js';

export const BOX_PRICE = 950;
export const BOX_POOL = [['smg', 16], ['shotgun', 16], ['rifle', 18], ['dmr', 16], ['lmg', 20], ['plasma', 10],
  ['marshal', 12], ['courier', 14], ['breach', 12], ['sentinel', 12]];
export const AMMO_PRICE = 500; // ammo cache: refills every weapon you carry
export const FORGE_PRICE = 5000;
export const FORGE_TIME = 3.2;

export const STATION_KINDS = {
  // A gate between compounds (base.js builds it; base.interactable finds it).
  gate: {
    prompt(s) {
      const g = s.gate.def;
      if ((this.coop?.size || 1) < g.minPlayers) return { text: `${ZONES[s.gate.b].name} needs ${g.minPlayers} players`, cost: null };
      if (g.round && this.round < g.round) return { text: `${ZONES[s.gate.b].name} — sealed until round ${g.round}`, cost: null };
      return { text: `Open the gate to the ${ZONES[s.gate.b].name}`, cost: g.price };
    },
    interact(s) {
      const g = s.gate;
      if ((this.coop?.size || 1) < g.def.minPlayers || (g.def.round && this.round < g.def.round)) { this.events.emit('purchase:denied', { cost: null }); return; }
      if (!this.spend(g.def.price)) return;
      this.base.openGate(g);
      this.run.gates++;
      this.events.emit('gate:opened', { index: g.index });
      this.hud.announce(`${ZONES[g.b].name.toUpperCase()} OPEN`);
    }
  },

  // A boarded window: hold use to rebuild it (Game.stepRepair does the work).
  window: {
    prompt(s) {
      return { text: this.repairPoints < REPAIR_CAP ? `Hold to rebuild barrier (+${REPAIR_POINTS} per board)` : 'Hold to rebuild barrier', cost: null };
    },
    interact() {}, // hold to rebuild (see Game.stepRepair)
  },

  // A wall buy: a rack with the gun on it. Buying again refills at half price.
  weapon: {
    radius: 0.75, mapColor: '#e8c27a',
    build(st, g, { shadow, wood, iron, stone }) {
      const rack = shadow(new THREE.Mesh(new THREE.BoxGeometry(2, 0.74, 0.15), wood));
      rack.position.y = 1.35;
      g.add(rack);
      for (const x of [-0.62, 0.62]) {
        const hook = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.36), iron));
        hook.position.set(x, 1.22, 0.19);
        g.add(hook);
      }
      const gun = buildWeaponModel(st.weapon).group;
      gun.scale.setScalar(1.8);
      gun.rotation.y = Math.PI / 2;
      gun.position.set(0.25, 1.42, 0.25);
      g.add(gun);
    },
    prompt(s) {
      const W = this.weapons;
      const def = WEAPONS[s.weapon];
      return W.owns(s.weapon)
        ? { text: `Refill ${def.name} ammo`, cost: def.price / 2 }
        : { text: `Buy ${def.name}`, cost: def.price };
    },
    interact(s) {
      const def = WEAPONS[s.weapon];
      const owned = this.weapons.owns(s.weapon);
      if (this.spend(owned ? def.price / 2 : def.price)) this.weapons.give(s.weapon);
    }
  },

  // A perk cabinet in the perk's colour. One of each per run.
  perk: {
    radius: 0.75, mapColor: '#ff7ad9',
    build(st, g, { shadow, wood, iron, stone }) {
      const P = PERKS[st.perk];
      const cabinet = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.9, 0.35), iron));
      cabinet.position.set(0, 1.18, -0.08);
      g.add(cabinet);
      const enamel = new THREE.MeshStandardMaterial({ color: new THREE.Color(...P.color).multiplyScalar(0.28), roughness: 0.8 });
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.63, 0.68, 0.04), enamel);
      plate.position.set(0, 1.18, 0.11);
      g.add(plate);
    },
    prompt(s) {
      const P = PERKS[s.perk];
      return this.perks.has(s.perk) ? { text: `${P.name} — already yours`, cost: null } : { text: `${P.name}: ${P.desc}`, cost: P.price };
    },
    interact(s) {
      if (this.perks.has(s.perk)) return;
      if (!this.spend(PERKS[s.perk].price)) return;
      this.perks.add(s.perk);
      this.applyPerk(s.perk);
      this.hud.announce(PERKS[s.perk].name.toUpperCase());
      this.events.emit('perk:bought', { id: s.perk });
    }
  },

  // The Forge: a stone furnace, an anvil and a working drop hammer.
  forge: {
    radius: 0.95, mapColor: '#b06cff',
    build(st, g, { shadow, wood, iron, stone }) {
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
    },
    prompt(s) {
      const W = this.weapons;
      const w = W.current;
      if (W.state === 'forging') return { text: 'The Forge is working…', cost: null };
      // The Forge upgrades a gun's damage and magazine: a sidearm has neither,
      // and the grenade pouch is not held, so neither is forgeable.
      if (!w) return { text: 'Nothing in hand to forge', cost: null };
      if (weaponStats(w).melee) return { text: 'A sidearm does not take the Forge', cost: null };
      return w.up
        ? { text: `${weaponStats(w).name} is already forged`, cost: null }
        : { text: `Forge your ${weaponStats(w).name} into the ${FORGED_NAMES[w.id]}`, cost: FORGE_PRICE };
    },
    interact(s) {
      const w = this.weapons.current;
      if (!w || w.up || weaponStats(w).melee || this.weapons.state !== 'idle' || !this.spend(FORGE_PRICE)) return;
      this.weapons.startForge(FORGE_TIME, (d) => {
        this.run.forged++;
        this.hud.announce(d.name.toUpperCase());
        this.events.emit('forge:done', { weapon: d });
      });
      s.forge.t = FORGE_TIME;
      s.forge.strikes = 0;
    },
    // Three hammer blows with sparks while a weapon is being forged.
    update(s, dt) {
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
        this.events.emit('forge:strike');
      }
    }
  },

  // The Ammo Cache: refills every weapon you carry.
  ammo: {
    radius: 0.75, mapColor: '#9be05a',
    build(st, g, { shadow, wood, iron, stone }) {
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
    },
    prompt(s) {
      const W = this.weapons;
      const full = W.inventory.every((w) => w.reserve >= weaponStats(w).reserve);
      return full ? { text: 'Ammo Cache — your ammo is full', cost: null }
        : { text: s.loft === undefined ? 'Refill all weapons' : 'Observation Locker — refill all weapons', cost: s.price ?? AMMO_PRICE };
    },
    interact(s) {
      if (this.weapons.inventory.every((w) => w.reserve >= weaponStats(w).reserve)) return;
      if (this.spend(s.price ?? AMMO_PRICE)) {
        this.weapons.refillAll();
        this.events.emit('ammo:refilled');
        this.hud.announce('AMMO REFILLED');
      }
    }
  },

  // The Gadget Bench: buys a turret you then plant (see turrets.js).
  gadget: {
    radius: 0.85, mapColor: '#57e6a4',
    build(st, g, { shadow, wood, iron, stone }) {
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
      const tag = label(GADGETS[st.gadget].name.toUpperCase(), null, '#8ff2c4');
      tag.position.set(0, 2.44, 0.1);
      tag.scale.set(1.5, 0.46, 1);
      g.add(tag);
    },
    prompt(s) {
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
    },
    interact(s) {
      const T = GADGETS[s.gadget];
      if (!this.hud.turretBinding) return; // not plantable with these controls
      if (!this.spend(T.price)) return;
      // A purchase is a plant you owe: the key only means something from here
      // on, and the number of them is what caps how many turrets a run can
      // afford to have watching the compounds.
      this.turretCredit++;
      this.hud.announce(`TURRET PURCHASED — PRESS ${this.hud.turretBinding} TO PLACE IT`);
    }
  },

  // The Fortune Crate: a random gun from BOX_POOL.
  box: {
    radius: 0.95, mapColor: '#6fe0ff',
    build(st, g, { shadow, wood, iron, stone }) {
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
    },
    prompt(s) {
      if (s.boxState === 'idle') return { text: 'Open the Fortune Crate', cost: BOX_PRICE };
      if (s.boxState === 'offer') return { text: `Take ${WEAPONS[s.result].name}`, cost: 0 };
      return null;
    },
    interact(s) {
      if (s.boxState === 'idle') {
        if (!this.spend(BOX_PRICE)) return;
        s.boxState = 'cycling';
        s.t = 0;
        s.swapT = 0;
        this.events.emit('box:opened');
      } else if (s.boxState === 'offer') {
        this.weapons.give(s.result);
        this.events.emit('box:taken', { weapon: s.result });
        this.closeBox(s);
      }
    },
    update(s, dt) {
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
          this.events.emit('box:tick');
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
          this.events.emit('box:revealed', { weapon: pick });
        }
      } else if (s.boxState === 'offer') {
        const m = s.models[s.result];
        m.position.y = 1.4 - Math.min(1, s.t / 8) * 0.8; // sinks back as time runs out
        m.visible = s.t < 6 || Math.sin(s.t * 20) > 0;
        if (s.t > 8) this.closeBox(s);
      } else if (s.boxState === 'closing' && s.t > 0.6) {
        s.boxState = 'idle';
      }
    },
    // Shut the lid (instantly on a new run) and hide the offered gun.
    close(s, instant = false) {
      s.boxState = instant ? 'idle' : 'closing';
      s.t = 0;
      for (const m of Object.values(s.models)) m.visible = false;
      if (instant) s.lid.rotation.x = 0;
    }
  }
};
