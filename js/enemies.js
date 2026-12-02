// Every enemy kind in one table: when it arrives, how tough and fast it is,
// what a kill pays, and the numbers its AI reads (reach, swing timing, board
// tearing, climbing). The critters' entries are their VERMIN rows (vermin.js,
// which also builds their bodies); the people-shaped dead are defined here.
// A spawned enemy carries its entry as `z.hit`, so zombies.js reads one set of
// field names for every kind.
//
// Adding a kind: add an entry here (or in VERMIN), append its id to
// ENEMY_TYPES in zombies.js (co-op sends the index), and give it a body.
// `node tests/engine_test.mjs` checks the table against those rules.
//
// Arrival: from round `first` the chance is min(cap, base + (round - first) * ramp).
// `roll` decides how that chance is drawn in Game.spawnZombie:
//   'own'   - its own fresh draw, tried in this table's key order;
//   'share' - shares one draw with the other 'share' kinds, cumulatively,
//             in this table's key order (only if no 'own' kind was picked);
//   null    - the default kind when nothing else is picked (exactly one).
// The key order is therefore part of the daily challenge's seeded mix: keep it.
import { VERMIN } from './vermin.js';

// A person-shaped body's hit volumes, in the frames of the groups that carry
// them (the skull centre in z.head, the pelvis and upper chest in z.torso).
const HUMAN_HIT = {
  head: [0, 0.115, 0.01], headR: 0.17,
  bodyA: [0, 0.5, 0.05], bodyB: [0, 0.02, 0.02], bodyR: 0.2
};

// AI numbers every humanoid shares unless its entry overrides them.
// reach: start a swing in the open; breachReach: swipe through a window;
// hitAt: seconds into the swing the blow lands; range: how far it still
// connects; lunge: metres of follow-through; stagger: how much a hit rocks it;
// tearEvery: seconds per board; climbDur / climbHop: getting through a window;
// crawlSpeed: top speed once a lost leg leaves it crawling; grabs: it can
// seize the player (the swing then lands at grabHitAt); armoured: a big hit
// does not interrupt its swing.
// speed is [min, max]; speedSpread, when given, is max - min written exactly
// (1.45 - 1.0 is not 0.45 in floating point, and the daily mix is seeded).
const HUMAN = {
  ...HUMAN_HIT,
  reach: 1.4, breachReach: 1.5, hitAt: 0.5, range: 1.75, lunge: 1.8, stagger: 1,
  tearEvery: 2.1, climbDur: 1.05, climbHop: 0.6, crawlSpeed: 0.95,
  grabs: false, armoured: false, health: 1, damage: 30, points: 0, over: false
};

export const ENEMIES = {
  walker: {
    ...HUMAN, name: 'WALKER', roll: null,
    // Walkers speed up with the round, to round 15.
    speed: [1.0, 1.45], speedSpread: 0.45, speedRamp: 0.035, speedRampCap: 15,
    tearEvery: 2.6
  },
  // Brutes: big, slow-ish, tough, hit hard, grab and hold - one in ~20 from round 7.
  brute: {
    ...HUMAN, name: 'BRUTE', roll: 'own', first: 7, base: 0.04, ramp: 0.008, cap: 0.1,
    health: 3, speed: [1.9, 2.3], speedSpread: 0.4, damage: 50, points: 150,
    reach: 1.9, breachReach: 1.9, hitAt: 0.7, range: 2.2, stagger: 0.4, tearEvery: 1.8,
    grabs: true, grabHitAt: 1.05, armoured: true
  },
  // Spiders from round 5 and hounds from round 8: each takes its own draw, so
  // the humanoid mix below them is unchanged by their arrival.
  ...VERMIN,
  sprinter: {
    ...HUMAN, name: 'SPRINTER', roll: 'share', first: 10, base: 0, ramp: 0.04, cap: 0.25,
    speed: [4.3, 4.8], speedSpread: 0.5, climbDur: 0.75, crawlSpeed: 1.4
  },
  runner: {
    ...HUMAN, name: 'RUNNER', roll: 'share', first: 4, base: 0, ramp: 0.11, cap: 0.65,
    speed: [3.0, 3.6], speedSpread: 0.6, climbDur: 0.75
  }
};

// What a kill pays beyond the flat 60 (solo and co-op both use this).
export const killBonus = (z) => ENEMIES[z.type]?.points ?? 0;

// The chance a spawn roll produces each kind this round (Game.enemyChance).
export function arrivalChance(E, round) {
  return E.roll === null || round < E.first ? 0 : Math.min(E.cap, E.base + (round - E.first) * E.ramp);
}
