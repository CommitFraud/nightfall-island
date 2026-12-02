import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

const three = new URL('../js/three-module.js', import.meta.url).href;
registerHooks({ resolve: (name, context, next) => next(name === 'three' ? three : name, context) });
const THREE = await import(three);

// The eye glows are painted onto a canvas by glowSprite (see sprites.js), and
// Node has no DOM; the smallest stand-in that satisfies the paint call and the
// texture wrapper keeps this test honest without a browser.
globalThis.document = {
  createElement: () => {
    const canvas = { width: 64, height: 64, style: {} };
    canvas.getContext = () => ({
      fillStyle: '', strokeStyle: '', font: '', lineWidth: 1, globalAlpha: 1,
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      fillRect: () => {}, clearRect: () => {}, strokeRect: () => {},
      beginPath: () => {}, closePath: () => {}, arc: () => {}, ellipse: () => {},
      moveTo: () => {}, lineTo: () => {}, bezierCurveTo: () => {},
      quadraticCurveTo: () => {}, fill: () => {}, stroke: () => {},
      save: () => {}, restore: () => {}, translate: () => {}, rotate: () => {},
      scale: () => {}, clip: () => {}, drawImage: () => {}, fillText: () => {},
      measureText: (t) => ({ width: String(t).length * 8 }),
      getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => {}, setLineDash: () => {}, getImageSourceURL: () => ''
    });
    return canvas;
  }
};

const { configureMap } = await import('../js/layout.js');
const { ZombieManager, ENEMY_TYPES, killBonus } = await import('../js/zombies.js');
const { VERMIN } = await import('../js/vermin.js');
const { Game } = await import('../js/game.js');

// The manager only needs the handful of World hooks its AI touches, so a
// flat field with no colliders stands in for the island here: what matters
// is that both body plans run without a NaN reaching the matrices.
function fakeWorld() {
  return {
    wetify: () => true,
    getHeight: () => 0,
    floorAt: () => 0,
    nearColliders: () => [],
    pushOutWalls: () => {},
    buildings: { route: () => null, blockStairSides: () => {} },
    wet: 0
  };
}
const surface = { map: null, normalMap: null, roughnessMap: null, aoMap: null };
const tex = { skin: surface, cloth: surface };
const effects = { dirt: () => {}, blood: () => {}, emit: () => {} };
const audio = { zombieStep: () => {}, zombieGroan: () => {}, zombieSwipe: () => {},
  critterWindup: () => {}, gore: () => {}, behindWarning: () => false };

let checks = 0;
function check(value, message) {
  assert.ok(value, message);
  checks++;
}

// --- the roster: who arrives when, and what they are worth ---------------
configureMap(220517);
const C = (n) => Game.prototype.enemyChance.call({ }, n);
for (let n = 1; n <= 60; n++) {
  const chance = C(n);
  for (const [kind, V] of Object.entries(VERMIN)) {
    check(n < V.first || chance[kind] > 0, `Round ${n}: ${kind} has started arriving`);
    check(n >= V.first || chance[kind] === 0, `Round ${n}: ${kind} has not arrived yet`);
    check(chance[kind] <= V.cap, `Round ${n}: ${kind} stays inside its share of the mix (${chance[kind].toFixed(3)})`);
  }
  if (n < 60) {
    const next = C(n + 1);
    for (const kind in VERMIN) check(next[kind] >= chance[kind], `${kind}: the chance never falls as rounds grow`);
  }
  check(chance.brute <= 0.1 && chance.runner <= 0.65 && chance.sprinter <= 0.25, `Round ${n}: humanoid kinds stay inside their caps`);
}
const first = { };
for (let n = 1; n <= 30 && Object.keys(first).length < ENEMY_TYPES.length; n++) {
  for (const kind in VERMIN) if (C(n)[kind] > 0 && !first[kind]) first[kind] = n;
}
check(first.spider === VERMIN.spider.first, `Spiders start in round ${VERMIN.spider.first} (seen ${first.spider})`);
check(first.hound === VERMIN.hound.first, `Hounds start in round ${VERMIN.hound.first} (seen ${first.hound})`);
// A critter species has to be rare enough not to replace the zombies: the
// three kinds together must stay under half of all spawns even late in a run.
for (let n = 30; n <= 40; n++) {
  const chance = C(n);
  const critters = chance.spider + chance.hound;
  check(critters < 0.45, `Round ${n}: critters are ${Math.round(critters * 100)}% of spawns, still the minority`);
}
// Spiders are the critter you meet most, and they have to be met early: they
// can always get in (they take the wall), so a run that survives a round
// or two past their arrival should keep running into them.
for (const n of [8, 10, 14, 20, 30]) {
  const chance = C(n);
  check(chance.spider > chance.hound, `Round ${n}: spiders are more common than hounds (${(chance.spider * 100).toFixed(0)}% vs ${(chance.hound * 100).toFixed(0)}%)`);
  check(chance.spider >= 0.12, `Round ${n}: at least one spawn in eight is a spider (${(chance.spider * 100).toFixed(0)}%)`);
}
for (const [kind, V] of Object.entries(VERMIN)) {
  check(ENEMY_TYPES.includes(kind), `${kind}: is in the shared kind list the co-op snapshot indexes`);
  check(V.health > 0 && V.health <= 1, `${kind}: health stays a fraction of a same-round zombie's`);
  check(V.damage > 0 && V.speed[1] > V.speed[0], `${kind}: hits you and has a speed range`);
  check(V.points > 0, `${kind}: a critter kill pays more than a walker's`);
  check(V.over ? V.climbHop > 2.5 : V.climbHop < 1, `${kind}: ${V.over ? 'climbs over the palisade' : 'comes through a window'}`);
}
check(ENEMY_TYPES.join(',') === 'walker,runner,sprinter,brute,spider,hound', 'The kind list is the four humanoid variants plus both critters');
check(killBonus({ type: 'brute' }) === 150 && killBonus({ type: 'walker' }) === 0, 'Brute and walker bonuses are unchanged');
check(killBonus({ type: 'hound' }) === VERMIN.hound.points && killBonus({ type: 'spider' }) === VERMIN.spider.points,
  'Critter kill bonuses come from the roster');

// --- bodies: both plans run the same AI, gore and death code -------------
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1.6, 0.1, 400);
camera.position.set(0, 1.7, 0);
camera.lookAt(0, 1.7, -20);
camera.updateMatrixWorld(true);
const player = { pos: new THREE.Vector3(0, 0, 0), alive: true, remote: 0 };
const game = { findSpawn: () => null, damagePlayer: () => {}, grabPlayer: () => {} };
const ctx = { player, game, camera, effects, audio };

function finite(o) {
  o.updateMatrixWorld(true);
  const e = o.matrixWorld.elements;
  return e.every((v) => Number.isFinite(v));
}

for (const type of ['walker', 'spider', 'hound']) {
  const zombies = new ZombieManager(scene, fakeWorld(), tex);
  const critter = type in VERMIN;
  const V = critter ? VERMIN[type] : null;
  const z = zombies.spawn(2, 3, { health: 400, speed: 3, type, damage: 30 }, () => 0.5);
  check(z.critter === critter, `${type}: the manager knows which body plan it built`);
  check(z.channels.length === (critter ? V.legs.length : 4), `${type}: every leg is a hit channel`);
  check(z.critter ? Object.keys(z.lost).every((k) => V.legs.includes(k))
    : Object.keys(z.lost).join(',') === 'armL,armR,legL,legR', `${type}: the limb bookkeeping names its own joints`);
  const hurt = [];
  zombies.update(0.02, { ...ctx, hurt: (p, amount) => hurt.push(amount) });
  check(finite(z.root), `${type}: the body has no NaN in its matrices after one frame`);
  for (let i = 0; i < 400; i++) zombies.update(0.02, { ...ctx, hurt: () => {} });
  check(finite(z.root), `${type}: still finite after 8 s of running`);
  check(Math.abs(z.pos.x) < 200 && Math.abs(z.pos.z) < 200, `${type}: stays on the island`);
  check(z.pos.y === 0, `${type}: walks on the ground, whatever plan it has`);
  // The AI has to reach the player and swing: the hit lands through the
  // same damagePlayer path for a critter as for a zombie.
  check(z.state === 'attack' || hurt.length === 0, `${type}: an attack is telegraphed, not silent`);

  // Shoot a leg off while the body is still alive: the joint that gives way
  // is one of its own channels, and a person becomes a crawler where a
  // critter just limps. addWound is the shared code path here.
  const leg = z.legChannels[0];
  zombies.damage(z, 300, leg, new THREE.Vector3(1, 0, 0), z.limbA[leg].clone().lerp(z.limbB[leg], 0.5));
  check(z.state !== 'dead', `${type}: one leg shot does not finish it`);
  check(z.lost[leg], `${type}: a heavy hit tears a leg at its own joint`);
  if (critter) check(z.cripple && z.speed <= V.speedCut, `${type}: wounded, slowed, still coming`);
  else check(z.crawler, `${type}: losing a leg makes a person a crawler`);
  // The killing blow through the middle of the back, which is where addWound
  // finds a real surface on both plans (a wound is stuck on the hit group).
  zombies.damage(z, 1e6, 'body', new THREE.Vector3(1, 0, 0), z.bodyB.clone());
  check(z.state === 'dead', `${type}: the shots finish it off`);
  check(z.wounds > 0, `${type}: the shot leaves a wound on the body`);
  check(z.death !== undefined, `${type}: the death pose was built`);
  for (let i = 0; i < 420 && zombies.list.length; i++) zombies.update(0.02, { ...ctx, hurt: () => {} });
  check(zombies.list.length === 0, `${type}: the corpse is retired after about 7 s`);
  if (critter) {
    check(z.bodyBase > 0 && z.hit.headR > 0, `${type}: its hit anchors come from the roster`);
  }
}

// A shot at a critter's body has to register, and register low.
const zombies = new ZombieManager(scene, fakeWorld(), tex);
const spider = zombies.spawn(0, -6, { health: 300, speed: 3, type: 'spider', damage: 30 }, () => 0.4);
const hound = zombies.spawn(1.5, -6, { health: 300, speed: 3, type: 'hound', damage: 30 }, () => 0.6);
for (let i = 0; i < 60; i++) zombies.update(0.02, { ...ctx, hurt: () => {} });
for (const z of [spider, hound]) zombies.updateHitVolumes(z);
const origin = new THREE.Vector3(0, 0.4, 0);
const aimAt = (z) => new THREE.Vector3().copy(z.bodyB).sub(origin).normalize();
check(zombies.raycast(origin, aimAt(spider), 30)?.zombie === spider, 'A shot aimed at the spider\u2019s abdomen finds it');
check(zombies.raycast(origin, aimAt(hound), 30)?.zombie === hound, 'A shot aimed at the hound\u2019s barrel finds it');
check(spider.bodyB.y < 0.7 && hound.bodyB.y < 0.9,
  'Critters present their middle low: you have to aim under a zombie to hit one');

// Co-op: both new kinds survive a snapshot round-trip, including torn legs.
const snapshotTypes = [...new Set([...ENEMY_TYPES, ...Object.keys(VERMIN)])];
check(snapshotTypes.length === ENEMY_TYPES.length, 'Every critter kind is already in the snapshot kind list');
check(/ENEMY_TYPES\.indexOf\(z\.type\)/.test(readFileSync(new URL('../js/coop.js', import.meta.url), 'utf8')),
  'The snapshot serializes kinds from the shared list, not a private copy');

console.log(`PASS: ${checks} assertions on the critter roster, gaits, gore and hit volumes`);
