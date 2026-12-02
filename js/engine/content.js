// The game's content, registered and cross-checked in one place.
//
// The tables themselves stay where they always were (WEAPONS in weapons.js,
// VERMIN in vermin.js, ...); the registries adopt them by reference. What
// this file adds is the list of rules that used to live only in people's
// heads: "a new gun also needs a recoil row, a forged name and a model",
// "a new enemy goes at the END of ENEMY_TYPES or co-op breaks". Each rule is
// checked at boot and in tests/engine_test.mjs.
import { WEAPONS, RECOIL, FORGED_NAMES, GRENADES, POUCH, GADGETS, SIDEARM_IDS } from '../weapons.js';
import { BUILDERS } from '../gunmodels.js';
import { PERKS, POWERUPS, BOX_POOL } from '../game.js';
import { STATION_KINDS } from '../stations.js';
import { VERMIN } from '../vermin.js';
import { ENEMY_TYPES } from '../zombies.js';
import { ENEMIES } from '../enemies.js';
import { LOADOUTS, DAILY_MODS } from '../progression.js';
import { Registry } from './registry.js';

// Co-op snapshots send an enemy's kind as its index in ENEMY_TYPES, so these
// positions are part of the wire protocol: append, never insert or reorder.
export const WIRE_ENEMY_TYPES = ['walker', 'runner', 'sprinter', 'brute', 'spider', 'hound'];

export function createContent() {
  return {
    weapons: new Registry('weapon', {
      name: 'string', damage: 'number', mag: 'number', reserve: 'number', rpm: 'number',
      price: 'number', sound: 'string', melee: 'boolean?'
    }, WEAPONS),
    grenades: new Registry('grenade', { name: 'string', short: 'string', radius: 'number', damage: 'number' }, GRENADES),
    gadgets: new Registry('gadget', {
      name: 'string', price: 'number', damage: 'number', rpm: 'number', range: 'number', headMult: 'number', sound: 'string'
    }, GADGETS),
    perks: new Registry('perk', { name: 'string', price: 'number', desc: 'string', color: 'array', apply: 'function', reviveMult: 'number?' }, PERKS),
    powerups: new Registry('powerup', { label: 'string', color: 'array', weight: 'number', dur: 'number?', apply: 'function?', hudClass: 'string?' }, POWERUPS),
    critters: new Registry('critter', {
      name: 'string', intro: 'string', first: 'number', base: 'number', ramp: 'number', cap: 'number',
      health: 'number', speed: 'array', damage: 'number', points: 'number', legs: 'array', coreY: 'number', pushR: 'number'
    }, VERMIN),
    // Every kind, critters included: the numbers spawning, the AI and the hit
    // code read off z.hit (enemies.js). `roll` is checked in crossCheck.
    enemies: new Registry('enemy', {
      name: 'string', health: 'number', speed: 'array', speedSpread: 'number?', damage: 'number', points: 'number',
      reach: 'number', range: 'number', hitAt: 'number', lunge: 'number', stagger: 'number', climbDur: 'number',
      climbHop: 'number', tearEvery: 'number?', intro: 'string?',
      head: 'array', headR: 'number', bodyA: 'array', bodyB: 'array', bodyR: 'number'
    }, ENEMIES),
    loadouts: new Registry('loadout', {
      name: 'string', desc: 'string', weapons: 'array', points: 'number', perk: 'string?',
      need: 'string?', stat: 'string?', goal: 'number?'
    }, LOADOUTS),
    dailyMods: new Registry('daily mod', { name: 'string', desc: 'string' },
      Object.fromEntries(DAILY_MODS.map((m) => [m.id, m])))
  };
}

// Every rule that spans two tables. Returns a list of problems (empty = ok).
export function crossCheck(stations = []) {
  const problems = [];
  const need = (ok, message) => { if (!ok) problems.push(message); };

  for (const [id, w] of Object.entries(WEAPONS)) {
    need(BUILDERS[id], `weapon "${id}" has no model builder in gunmodels.js BUILDERS`);
    if (w.melee) {
      need(SIDEARM_IDS.includes(id), `melee weapon "${id}" is missing from SIDEARM_IDS`);
      continue;
    }
    need(RECOIL[id], `gun "${id}" has no RECOIL row (weapons.js)`);
    need(FORGED_NAMES[id], `gun "${id}" has no FORGED_NAMES entry (the Forge would show undefined)`);
  }
  for (const [id, p] of Object.entries(POWERUPS)) need(p.dur || p.apply, `power-up "${id}" does nothing (give it dur or apply)`);
  for (const [id] of BOX_POOL) need(WEAPONS[id] && !WEAPONS[id].melee, `Fortune Crate pool names unknown gun "${id}"`);
  for (const id of Object.keys(POUCH)) need(GRENADES[id], `POUCH starts with unknown grenade "${id}"`);
  for (const [id, L] of Object.entries(LOADOUTS)) {
    for (const w of L.weapons) need(WEAPONS[w], `loadout "${id}" gives unknown weapon "${w}"`);
    if (L.perk) need(PERKS[L.perk], `loadout "${id}" gives unknown perk "${L.perk}"`);
    if (L.need) need(L.stat && L.goal, `loadout "${id}" has an unlock text but no stat/goal`);
  }
  WIRE_ENEMY_TYPES.forEach((t, i) => need(ENEMY_TYPES[i] === t,
    `ENEMY_TYPES[${i}] must stay "${t}" (co-op sends the index): append new kinds at the end`));
  need(new Set(ENEMY_TYPES).size === ENEMY_TYPES.length, 'ENEMY_TYPES has a duplicate');
  for (const kind of Object.keys(VERMIN)) need(ENEMY_TYPES.includes(kind), `critter "${kind}" is missing from ENEMY_TYPES (co-op could not send it)`);
  for (const kind of ENEMY_TYPES) need(ENEMIES[kind], `enemy kind "${kind}" has no ENEMIES entry (enemies.js)`);
  for (const [kind, E] of Object.entries(ENEMIES)) {
    need(ENEMY_TYPES.includes(kind), `enemy "${kind}" is missing from ENEMY_TYPES (co-op could not send it)`);
    need([null, 'own', 'share'].includes(E.roll ?? null), `enemy "${kind}" has unknown roll "${E.roll}"`);
    if (E.roll) need(['first', 'base', 'ramp', 'cap'].every((f) => typeof E[f] === 'number'), `enemy "${kind}" rolls but lacks first/base/ramp/cap`);
    if (!E.over) need(typeof E.tearEvery === 'number', `enemy "${kind}" goes through windows but has no tearEvery`);
    if (!VERMIN[kind]) need(['breachReach', 'crawlSpeed'].every((f) => typeof E[f] === 'number'), `humanoid "${kind}" lacks breachReach/crawlSpeed`);
    if (E.grabs) need(typeof E.grabHitAt === 'number', `enemy "${kind}" grabs but has no grabHitAt`);
  }
  need(Object.values(ENEMIES).filter((E) => (E.roll ?? null) === null).length === 1,
    'exactly one enemy kind must be the default (roll: null) - see enemies.js');
  for (const [kind, K] of Object.entries(STATION_KINDS)) {
    need(typeof K.prompt === 'function' && typeof K.interact === 'function', `station kind "${kind}" needs prompt and interact`);
    // gates and windows are built by base.js; anything layout.js places needs a body
    if (K.build) need(typeof K.radius === 'number' && typeof K.mapColor === 'string', `station kind "${kind}" needs radius and mapColor`);
  }
  for (const s of stations) {
    need(STATION_KINDS[s.kind]?.build, `station at ${s.x},${s.z} has unknown kind "${s.kind}" (stations.js)`);
    if (s.kind === 'weapon') need(WEAPONS[s.weapon], `station sells unknown weapon "${s.weapon}"`);
    if (s.kind === 'perk') need(PERKS[s.perk], `station sells unknown perk "${s.perk}"`);
    if (s.kind === 'gadget') need(GADGETS[s.gadget], `station sells unknown gadget "${s.gadget}"`);
  }
  return problems;
}

// Boot-time gate: build the registries (which validate each entry) and run
// the cross-table rules. Throws one error listing every problem.
export function loadContent(stations) {
  const content = createContent();
  const problems = crossCheck(stations);
  if (problems.length) throw new Error(`Content check failed:\n- ${problems.join('\n- ')}`);
  return content;
}
