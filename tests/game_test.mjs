import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

const three = new URL('../js/three-module.js', import.meta.url).href;
registerHooks({ resolve: (name, context, next) => next(name === 'three' ? three : name, context) });
const THREE = await import(three);
const { configureMap, ZONES, WALLS, GATES, WINDOWS, STATIONS, WINDOW_SPACING, WINDOW_APPROACH,
  windowApproachClear, zoneAt, zoneIndex } = await import('../js/layout.js');
const { Buildings } = await import('../js/buildings.js');
const { World } = await import('../js/world.js');
const { Game } = await import('../js/game.js');
const { Base, planLightSlots, TORCH } = await import('../js/base.js');
const { WEAPONS, RECOIL, weaponStats, SIDEARM_IDS, GRENADES, POUCH, isMelee } = await import('../js/weapons.js');
const { AudioEngine } = await import('../js/audio.js');
const { KeyBindings, DEFAULT_BINDINGS } = await import('../js/keybinds.js');
const { LocalSplitInputs, splitViewports } = await import('../js/local_split.js');

let checks = 0;
function check(value, message) {
  assert.ok(value, message);
  checks++;
}
const signatures = new Set();
const routeGraphs = new Set();
const weaponPlacements = new Set();
for (let i = 0; i < 128; i++) {
  const seed = Math.imul(i + 1, 0x9e3779b1) >>> 0;
  configureMap(seed);
  const world = new World(seed);
  const signature = () => JSON.stringify([ZONES, GATES, WINDOWS, STATIONS,
    world.getHeight(95, 32), world.getHeight(-82, -73), world.weather]);
  const first = signature();
  signatures.add(first);
  routeGraphs.add(GATES.map(({ a, b }) => `${a}>${b}`).join('|'));
  weaponPlacements.add(STATIONS.filter((s) => s.kind === 'weapon')
    .map((s) => `${s.weapon}:${zoneAt(s.x, s.z)}`).sort().join('|'));
  check(zoneAt(0, 0) === 0, `Seed ${seed}: spawn is inside camp`);
  check(WALLS.filter((w) => w.type === 'gate').length === GATES.length, `Seed ${seed}: every gate cut into a wall`);
  check(WALLS.filter((w) => w.type === 'window' && w.inner >= 0).length === WINDOWS.length,
    `Seed ${seed}: all windows open to the outside`);
  const campWindows = WINDOWS.filter((w) => w.zone === 0);
  const byWall = new Set(campWindows.map((w) => `${w.axis}:${w.c}`));
  check(campWindows.length === 5 && byWall.size >= 2, `Seed ${seed}: camp windows are on multiple outside walls`);
  const roomState = { base: { zoneOpen: ZONES.map((_, i) => i === 0) },
    world: { getHeight: world.getHeight.bind(world), nearColliders: () => [], buildings: { stairs: [] } } };
  for (const wall of WALLS.filter((w) => w.type === 'window' && w.inner === 0)) {
    const outside = { x: (wall.ax + wall.bx) / 2 + wall.nx * 2, z: (wall.az + wall.bz) / 2 + wall.nz * 2 };
    const drop = Game.prototype.powerupPosition.call(roomState, outside);
    check(drop && zoneAt(drop.x, drop.z) === 0 && Math.hypot(drop.x - outside.x, drop.z - outside.z) >= 4,
      `Seed ${seed}: power-up outside a barricade lands inside the playable room`);
  }
  for (const [i, window] of WINDOWS.entries()) {
    check(windowApproachClear(window), `Seed ${seed}: window corridor stays outside every room`);
    check(world.getHeight(window.x + window.nx * WINDOW_APPROACH, window.z + window.nz * WINDOW_APPROACH) >= -2.6,
      `Seed ${seed}: window's zombie spawn is above water`);
    for (const other of WINDOWS.slice(i + 1)) {
      check(Math.hypot(window.x - other.x, window.z - other.z) >= WINDOW_SPACING,
        `Seed ${seed}: windows are at least ${WINDOW_SPACING} metres apart`);
    }
  }
  const rotation = { activeWindows: () => campWindows.map((w) => counted.get(w)) };
  const counted = new Map(campWindows.map((w) => [w, { ...w, spawns: 0 }]));
  for (let i = 0; i < 3 * campWindows.length; i++) {
    Base.prototype.pickWindow.call(rotation, { x: 0, z: 0 }, () => 0).spawns++;
  }
  check([...counted.values()].every((w) => w.spawns === 3),
    `Seed ${seed}: every starting window gets equal spawns even with a biased random choice`);
  for (const [index, gate] of GATES.entries()) {
    const segment = WALLS.find((w) => w.type === 'gate' && w.gate === index);
    check([zoneIndex(gate.a), zoneIndex(gate.b)].every((zone) => segment.zones.includes(zone)),
      `Seed ${seed}: ${gate.a} connects to ${gate.b}`);
  }
  check(STATIONS.every((s) => zoneAt(s.x, s.z) >= 0), `Seed ${seed}: stations are reachable inside a room`);
  check(GATES.slice(4, 7).map((gate) => gate.minPlayers).join(',') === '2,3,4',
    `Seed ${seed}: team doors match the server gate rules`);
  check(ZONES.every((zone) => world.getHeight((zone.x0 + zone.x1) / 2, (zone.z0 + zone.z1) / 2) > -3),
    `Seed ${seed}: all compound centers are above water`);
  check(world.getHeight(195, 195) < -3, `Seed ${seed}: offshore edge is under water`);
  configureMap(seed ^ 0xffffffff);
  configureMap(seed);
  check(signature() === first, `Seed ${seed}: replay produces the same map`);

  if (i % 8 !== 0) continue;
  const surface = { map: null, normalMap: null, roughnessMap: null, aoMap: null, metalnessMap: null };
  const tex = { planks: surface, rock: surface, flagstones: surface, metal: surface };
  world.buildGrid();
  const structures = new Buildings(new THREE.Scene(), world, tex);
  for (const loft of structures.lofts) {
    const x = (loft.x0 + loft.x1) / 2;
    const ground = world.getHeight(x, loft.z);
    check(structures.floorAt(x, loft.z, ground, ground) === ground, 'Ground level remains open under loft');
    const ray = structures.raycast(new THREE.Vector3(x, ground + 1, loft.z), new THREE.Vector3(0, 1, 0), 8);
    check(ray > 0 && ray < 2.1, 'Loft blocks shots from below');
    for (const [edge, foot, side] of [[loft.x0, loft.left, -1], [loft.x1, loft.right, 1]]) {
      const pos = { x: foot + side * 0.18, z: loft.z, y: world.getHeight(foot, loft.z) };
      const steps = Math.ceil((Math.abs(edge - foot) + 0.8) / 0.08);
      for (let n = 0; n < steps; n++) {
        const oldX = pos.x;
        pos.x -= side * 0.08;
        structures.blockStairSides(pos, oldX, pos.z, 0.35);
        pos.y = structures.floorAt(pos.x, pos.z, pos.y, world.getHeight(pos.x, pos.z));
      }
      check(Math.abs(pos.y - loft.top) < 0.01, `Seed ${seed}: stair climb reaches the loft on side ${side}`);
      const intercept = { x: edge + side * 1.25, z: loft.z - 1.55, y: world.getHeight(edge, loft.z) };
      structures.blockStairSides(intercept, intercept.x, loft.z - 2.05, 0.35);
      check(intercept.z <= loft.z - 1.94, `Seed ${seed}: stair side blocks ground entry`);
    }
  }
}
check(signatures.size === 128, 'Every sampled seed produces a distinct island');
check(routeGraphs.size >= 20, 'Room graph changes beyond rotation and wall positions');
check(weaponPlacements.size >= 100, 'Weapon placement changes between runs');
for (let round = 1; round <= 150; round++) {
  check(Game.prototype.roundDuration(round) === 60 + (round - 1) * 25, `Round ${round}: duration`);
}
const audio = new AudioEngine();
audio.ctx = {};
const profileSignatures = new Set();
const swingSignatures = new Set();
for (const [weapon, def] of Object.entries(WEAPONS)) {
  check(RECOIL[weapon] && def.damage > 0, `${weapon}: has damage and a recoil profile`);
  if (def.melee) {
    // A sidearm carries nothing: no magazine, no reload, and the swing is
    // described by reach (metres), windup (seconds) and high (the height on
    // the target it bites at).
    check(def.mag === 0 && def.reserve === 0 && def.reload === 0,
      `${weapon}: a sidearm has no ammo to manage`);
    check(def.reach > 1 && def.windup > 0.2 && def.high > 0.8, `${weapon}: swing reach, windup and strike height`);
    const swings = [];
    audio.noiseHit = (options) => swings.push(options);
    audio.tone = () => {};
    audio.swish(def.id);
    audio.meleeHit(def.id);
    check(swings.length === 2 && swings.every((s) => s.dur > 0), `${weapon}: a windup and a connect are audible`);
    swingSignatures.add(JSON.stringify([def.reach, def.windup, def.damage]));
    continue;
  }
  check(def.mag > 0 && def.reserve >= def.mag, `${weapon}: magazine and reserve`);
  check(weaponStats({ id: weapon, up: true }).damage > def.damage, `${weapon}: Forge increases damage`);
  const hits = [];
  audio.noiseHit = (options) => hits.push(options);
  audio.tone = () => {};
  audio.gun(def.sound);
  check(hits.length >= 1 && hits.every((h) => h.dur > 0), `${weapon}: sound is audible`);
  profileSignatures.add(JSON.stringify([hits[0].freq, hits[0].freqEnd, hits[0].dur]));
}
check(profileSignatures.size === Object.keys(WEAPONS).filter((id) => !WEAPONS[id].melee).length,
  'Every gun has a distinct report');
check(swingSignatures.size === SIDEARM_IDS.length, 'Every sidearm swings differently');
check(SIDEARM_IDS.every((id) => WEAPONS[id]?.melee), 'The melee rack is exactly the sidearms');
check(isMelee('melee') && SIDEARM_IDS.every(isMelee) && !isMelee('rifle') && !isMelee('frag'),
  'Melee ids are recognised, guns and grenades are not');
// The grenade pouch: what a run starts with, and the behaviour each item
// needs to be throwable at all. A frag is timed by its fuse; a bottle and a
// canister are timed by how long they keep working after they break.
{
  check(Object.keys(POUCH).join(',') === Object.keys(GRENADES).join(','),
    'The pouch holds exactly the grenade types, in the order a press spends them');
  check(Object.values(POUCH).every((n) => n > 0), 'Every run starts with at least one of each');
  check(GRENADES.frag.fuse > 0.5 && GRENADES.frag.fuse < 3,
    `A frag fuse is readable mid-flight (${GRENADES.frag.fuse} s)`);
  check(GRENADES.molotov.burn > 5 && GRENADES.gas.burn > 5, 'A bottle and a canister keep working after they break');
  check(Object.values(GRENADES).every((g) => g.radius > 2 && g.damage > 0),
    'Every grenade covers a real radius with real damage');
  check(GRENADES.gas.radius > GRENADES.molotov.radius,
    'The gas cloud covers more ground than a burning bottle');
}
const persist = new Map();
const storage = { getItem: (key) => persist.get(key), setItem: (key, value) => persist.set(key, value) };
const bindings = new KeyBindings(storage);
// The layout is Call of Duty's PC one, so the keys themselves are worth
// pinning: an action silently moving off its CoD key is the thing a player
// notices first and the thing a refactor is most likely to break.
const primary = (id) => DEFAULT_BINDINGS[id]?.[1];
check(primary('melee') === 'KeyE' && primary('interact') === 'KeyF', 'Melee is E and use is F, as in Call of Duty');
check(primary('throw') === 'KeyG' && primary('sidearm') === 'KeyQ', 'Lethal equipment is G and tactical equipment is Q');
check(primary('chat') === 'Enter' && primary('reload') === 'KeyR' && primary('crouch') === 'KeyC',
  'Chat is Enter, reload R, crouch C');
check(primary('slot1') === 'Digit1' && primary('slot2') === 'Digit2', 'Weapon slots stay on 1 and 2');
{
  const keys = Object.values(DEFAULT_BINDINGS).flat();
  check(new Set(keys).size === keys.length, 'No two default bindings share a key');
  check(Object.keys(DEFAULT_BINDINGS).every((id) => !/^(Key|Digit|Arrow|Mouse|Space|Shift|Enter)/.test(id)),
    'Binding ids name actions, not keys');
}
check(bindings.action('ArrowUp') === 'moveForward', 'Default direction aliases work');
check(bindings.bind('moveForward', 'KeyR') && bindings.action('KeyR') === 'moveForward' && bindings.action('KeyW') === 'reload',
  'Rebinding an occupied key swaps the previous key');
check(bindings.bind('fire', 'Mouse4'), 'Mouse buttons can be bound');
check(!bindings.bind('fire', 'Escape'), 'Escape stays reserved for the menu');
check(new KeyBindings(storage).action('Mouse4') === 'fire', 'Bindings survive a reload');
bindings.reset();
check(bindings.action('Mouse0') === 'fire' && bindings.action('Mouse4') === undefined, 'Reset restores defaults');
const local = new LocalSplitInputs(['keyboard', 2, 6, 9]);
const pad = (index, axis, pressed) => ({
  index, connected: true, axes: [axis, 0, 0, 0], id: 'Xbox test device', mapping: 'standard',
  buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === pressed }))
});
local.update([null, pad(6, -1, 3), pad(9, 0, 7), pad(2, 1, 5)]);
check(local.seats[0].controller === null && local.seats[1].controller.held('swap')
  && local.seats[2].controller.held('use') && local.seats[3].controller.held('fire'),
  'Split-screen routes keyboard and each sparse gamepad index to a unique seat');
local.update([pad(2, 1, 5)]);
check(local.seats[2].controller.pad === null && local.seats[1].controller.held('swap'),
  'A disconnected gamepad cannot steal another seat');
assert.throws(() => new LocalSplitInputs(['keyboard', 'keyboard']), /one seat/);
assert.throws(() => new LocalSplitInputs([2, 2]), /one seat/);
for (const [width, height] of [[1919, 1079], [720, 1281]]) {
  for (let players = 2; players <= 4; players++) {
    const viewports = splitViewports(width, height, players);
    check(viewports.length === players && viewports.reduce((area, v) => area + v.width * v.height, 0) === width * height,
      `${players} split-screen viewports cover the full display at ${width} × ${height}`);
  }
}
// Torch light pool: slots are sticky, so a few centimetres of player movement
// cannot re-park a full-brightness light onto a different torch (the old pop).
{
  const torches = [];
  for (let i = 0; i < 24; i++) torches.push({ x: i * 4.2, z: (i % 2) * 0.9 });
  let owned = planLightSlots(8, torches, 6.4, 0.4, new Array(8).fill(-1));
  check(owned.every((t) => t >= 0) && new Set(owned).size === 8, 'Every light gets its own torch');
  let moved = 0;
  for (let step = 0; step < 40; step++) {
    const next = planLightSlots(8, torches, 6.4 + step * 0.02, 0.4 + Math.sin(step) * 0.25, owned);
    for (let s = 0; s < 8; s++) if (next[s] !== owned[s]) moved++;
    owned = next;
  }
  check(moved === 0, `A 0.8 m walk keeps every light parked on its torch (moved ${moved})`);
  // Walking a long way must still hand lights over, one step at a time: hysteresis
  // keeps a slot on its torch until a rival is clearly closer, so a march along
  // the line should leave every light within a couple of torches of the player.
  for (let x = 7.4; x <= 40; x += 1) owned = planLightSlots(8, torches, x, 0.4, owned);
  const dist = owned.map((t) => Math.hypot(torches[t].x - 40, torches[t].z - 0.4)).sort((a, b) => b - a);
  const ideal = torches.map((t) => Math.hypot(t.x - 40, t.z - 0.4)).sort((a, b) => b - a)[8 - 1];
  check(dist[0] <= ideal + 0.01,
    `After walking the line the pool still covers the closest torches (farthest ${dist[0].toFixed(1)} m, ideal ${ideal.toFixed(1)} m)`);
}
// Rain scheduling: bounded, comes in bursts, and storm maps keep a drizzle
// floor between squalls while clear maps do not.
{
  configureMap(20261127);
  const w = new World(20261127);
  check(w.squalls.length > 4 && w.squalls.every((s, i) => i === 0 || s.start > w.squalls[i - 1].start),
    'Squalls are scheduled ahead of time and in order');
  let bad = 0, wet = 0, dry = 0;
  for (let t = 0; t < 3600; t += 0.5) {
    const v = w.rainLevelAt(t);
    if (!(v >= 0 && v <= 1)) bad++;
    if (v < 0.02) dry++; else wet++;
  }
  check(bad === 0 && wet > 300 && dry > 2000,
    `Rain arrives in bursts: ${wet} raining samples, ${dry} dry out of 7200`);
  const sq = w.squalls[0];
  check(w.rainLevelAt(sq.start - 5) < 0.02, 'A squall has not started before its window');
  check(w.rainLevelAt(sq.start + sq.len / 2) > 0.3, 'A squall is raining inside its window');
  check(w.rainLevelAt(sq.start + sq.len + 30) < 0.02, 'A squall ends and leaves');
  let storm = null, clear = null;
  for (let seed = 1; seed < 60 && (!storm || !clear); seed++) {
    configureMap(seed);
    const cand = new World(seed);
    if (cand.weather === 1 && !storm) storm = cand;
    else if (cand.weather === 0 && !clear) clear = cand;
  }
  if (storm && clear) {
    const before = (x) => x.squalls.length ? x.squalls[0].start - 10 : 5;
    check(storm.rainLevelAt(before(storm)) > 0.1 && clear.rainLevelAt(before(clear)) < 0.02,
      'Storm maps drizzle between squalls, clear maps stay dry');
  }
}
// Torch reach: under r155+ physically-correct falloff a point light delivers
// intensity / distance^decay (the distance argument only windows the far end),
// so the kit has to stay above the night sky light - World.hemi at its
// storm-night value of 0.31 - well down the palisade, or a visible torch
// lights nothing around it. The old 9 @ decay 1.6 was already under the sky
// at 10 m, which is what the capture probe measured as 2 of 255 at 16 m.
{
  const litAt = (d) => TORCH.intensity / Math.max(Math.pow(d, TORCH.decay), 0.01)
    * Math.pow(Math.max(0, 1 - Math.pow(d / TORCH.distance, 4)), 2);
  check(litAt(12) > 0.31, `A camp torch out-lights the night sky at 12 m (${litAt(12).toFixed(2)})`);
  check(litAt(20) > 0.1, `A camp torch still reads at 20 m (${litAt(20).toFixed(2)})`);
  check(litAt(2) < 12, `A torch does not bleach the boards it stands in (${litAt(2).toFixed(1)})`);
}
// Rain audio: the sheet sits under the rest of the ambience and the drops
// carry the sense of rain. Half a full downpour's wash used to sit at 0.44
// with a 0.19 Hz sweep on the filter, which reads as a repeating woosh.
{
  const a = new AudioEngine();
  a.ctx = { currentTime: 0 };
  let wash = -1;
  a.rainGain = { gain: { cancelScheduledValues: () => {}, linearRampToValueAtTime: (v) => { wash = v; } } };
  a.rainCut = { frequency: { setTargetAtTime: () => {} } };
  a.setRain(1);
  check(wash > 0 && wash <= 0.25, `Heavy rain keeps the wash under the mix (${wash.toFixed(2)})`);
  a.setRain(0);
  check(wash === 0, 'A dry world leaves the wash silent');
  let hits = [];
  a.noiseHit = (o) => hits.push(o);
  a.bird = a.cricket = a.howl = () => {};
  a.day = 1;
  a.rainL = 1;
  a.nextDrop = 0;
  for (let i = 0; i < 1800; i++) { // 60 s of frames at 30 fps
    a.ctx.currentTime = i / 30;
    a.ambience(1 / 30);
  }
  const dense = hits.length;
  check(dense > 700 && dense < 1800, `A downpour lands ${dense} drop hits over 60 s`);
  const short = hits.filter((h) => h.dur < 0.16).length;
  check(short === dense, 'Every rain drop is a short strike, not a sustained wash');
  check(hits.some((h) => h.pan > 0) && hits.some((h) => h.pan < 0), 'Rain lands on both sides');
  check(hits.filter((h) => h.type === 'bandpass').length > dense / 3,
    'Most rain reads as a strike on a hard surface, with the soil thuds as the minority');
  hits = [];
  a.rainL = 0.1;
  a.nextDrop = 0;
  for (let i = 0; i < 1800; i++) { a.ctx.currentTime = i / 30; a.ambience(1 / 30); }
  check(hits.length < dense / 2, `A light drizzle thins out to ${hits.length} hits`);
}
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
check(ids.length === new Set(ids).size, 'No duplicate UI element IDs');
console.log(`PASS: ${checks} assertions across 128 generated maps, stairs, rounds, weapons and UI identifiers`);
