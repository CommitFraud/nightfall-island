// Engine core: event bus, system ordering and fault isolation, content
// registries, and the cross-table content rules for 32 generated maps.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const three = new URL('../js/three-module.js', import.meta.url).href;
registerHooks({ resolve: (name, context, next) => next(name === 'three' ? three : name, context) });
const { Engine, PHASES } = await import('../js/engine.js');
const { Events } = await import('../js/events.js');
const { Registry } = await import('../js/registry.js');
const { createContent, crossCheck, loadContent } = await import('../js/content.js');
const { configureMap, STATIONS } = await import('../js/layout.js');
const { WEAPONS, RECOIL } = await import('../js/weapons.js');
const { ENEMY_TYPES } = await import('../js/zombies.js');

let checks = 0;
const check = (v, m) => { assert.ok(v, m); checks++; };
const throws = (fn, re, m) => { assert.throws(fn, re, m); checks++; };
const quiet = () => {};

// --- events --------------------------------------------------------------------
{
  const ev = new Events({ report: quiet });
  const got = [];
  const off = ev.on('x', (p) => got.push(p));
  ev.once('x', (p) => got.push(`once:${p}`));
  ev.on('x', () => { throw new Error('bad listener'); });
  ev.emit('x', 1);
  off();
  ev.emit('x', 2);
  check(JSON.stringify(got) === '[1,"once:1"]', 'listeners run, once fires once, off unsubscribes');
  check(ev.emit('nobody', 0) === 0, 'emitting with no listeners is a no-op');
}
{
  const ev = new Events({ strict: true });
  ev.on('y', () => { throw new Error('boom'); });
  throws(() => ev.emit('y'), /boom/, 'strict events rethrow');
}

// --- systems ------------------------------------------------------------------
{
  const e = new Engine({ report: quiet });
  const order = [];
  e.addSystem({ name: 'present', phase: 'present', update: () => order.push('present') });
  e.addSystem({ name: 'b', update: () => order.push('b') });
  e.addSystem({ name: 'a', update: () => order.push('a') });
  e.addSystem({ name: 'early', order: -1, update: () => order.push('early') });
  e.addSystem({ name: 'in', phase: 'input', update: () => order.push('in') });
  e.addSystem({ name: 'off', enabled: () => false, update: () => order.push('off') });
  e.step({});
  check(order.join() === 'in,early,b,a,present', `phase, order, then registration order (got ${order})`);
  check(PHASES.join() === 'input,simulate,late,present', 'phase list is stable');

  let errors = 0;
  e.events.on('engine:systemError', () => errors++);
  e.addSystem({ name: 'broken', phase: 'late', update: () => { throw new Error('x'); } });
  order.length = 0;
  e.step({});
  e.step({});
  check(order.filter((s) => s === 'present').length === 2, 'a throwing system does not stop the frame');
  check(errors === 1, 'a broken system is reported once, not every frame');
  e.removeSystem('broken');
  check(!e.system('broken'), 'systems can be removed');
  throws(() => e.addSystem({ name: 'a', update() {} }), /already/, 'duplicate system names are refused');
  throws(() => e.addSystem({ name: 'z', phase: 'later', update() {} }), /phase/, 'unknown phases are refused');
  throws(() => e.addSystem({ name: 'z' }), /update/, 'a system needs an update');

  e.provide('world', 42);
  check(e.get('world') === 42 && e.has('world'), 'services resolve');
  throws(() => e.provide('world', 1), /already/, 'services cannot be silently replaced');
  throws(() => e.get('nope'), /Unknown service/, 'missing services fail loudly');

  const strict = new Engine({ strict: true });
  strict.addSystem({ name: 'bad', update: () => { throw new Error('strict'); } });
  throws(() => strict.step({}), /strict/, 'strict engines rethrow (tests)');
}

// --- registry -----------------------------------------------------------------
{
  const table = { a: { name: 'A', n: 1 } };
  const r = new Registry('thing', { name: 'string', n: 'number', extra: 'boolean?' }, table);
  r.register('b', { name: 'B', n: 2 });
  check(table.b && r.get('b') === table.b, 'registering writes through to the shared table');
  check(r.ids().join() === 'a,b', 'ids keep insertion order');
  throws(() => r.register('c', { name: 'C', n: '3' }), /"n" must be a number/, 'wrong types name the field');
  throws(() => r.register('d', { name: 'D' }), /"n"/, 'missing required fields are refused');
  throws(() => r.register('a', { name: 'A', n: 1 }), /already/, 'duplicate ids are refused');
  throws(() => r.register('Bad-Id', { name: 'x', n: 1 }), /lowerCamel/, 'ids are lowerCamel');
  throws(() => r.get('zzz'), /Unknown thing/, 'unknown ids fail loudly');
  throws(() => new Registry('x', { a: 'nonsense' }), /unknown type/, 'schemas are checked');
}

// --- content rules ------------------------------------------------------------
{
  const content = createContent();
  check(content.weapons.get('smg') === WEAPONS.smg, 'weapon registry adopts WEAPONS by reference');
  check(content.weapons.ids().length === Object.keys(WEAPONS).length, 'every weapon is registered');
  for (let i = 0; i < 32; i++) {
    const seed = Math.imul(i + 7, 0x9e3779b1) >>> 0;
    configureMap(seed);
    const problems = crossCheck(STATIONS);
    check(problems.length === 0, `seed ${seed}: content rules hold (${problems.join('; ')})`);
  }
  loadContent(STATIONS);
  checks++;

  // The rules catch the mistakes they exist for.
  WEAPONS.testgun = { ...WEAPONS.smg, name: 'Test Gun' };
  check(crossCheck().some((p) => p.includes('"testgun" has no model builder'))
    && crossCheck().some((p) => p.includes('"testgun" has no RECOIL')), 'a gun without model/recoil is caught');
  delete WEAPONS.testgun;
  const saved = ENEMY_TYPES.slice();
  ENEMY_TYPES.splice(1, 0, 'ghoul');
  check(crossCheck().some((p) => p.includes('ENEMY_TYPES[1] must stay "runner"')), 'inserting an enemy kind mid-list is caught');
  ENEMY_TYPES.splice(0, ENEMY_TYPES.length, ...saved);
  check(crossCheck().length === 0 && RECOIL.smg, 'tables restored');
}

// --- director steps -----------------------------------------------------------
{
  const { Game, DIRECTOR_STEPS } = await import('../js/game.js');
  const names = DIRECTOR_STEPS.map(([n]) => n);
  check(names.join() === 'death,rounds,enemies,bodyPush,powerups,knifeIssue,stations,throwables,turrets,base,repair,discovery,hud',
    `director steps keep the original frame order (got ${names})`);
  check(new Set(names).size === names.length && DIRECTOR_STEPS.every(([, fn]) => typeof fn === 'function'),
    'director steps are unique functions');

  // update() runs every step in order with (dt, roundDt).
  const calls = [];
  const saved = DIRECTOR_STEPS.map((s) => s[1]);
  DIRECTOR_STEPS.forEach((s) => { s[1] = function (dt, roundDt) { calls.push(`${s[0]}:${dt}:${roundDt}`); }; });
  Game.prototype.update.call({}, 0.1, 0.2);
  DIRECTOR_STEPS.forEach((s, i) => { s[1] = saved[i]; });
  check(calls.length === names.length && calls.every((c, i) => c === `${names[i]}:0.1:0.2`), 'update() runs each step once, in order');

  // Body push: a player standing inside a zombie is moved to its edge.
  const P = { pos: { x: 0.1, z: 0 } };
  Game.prototype.stepBodyPush.call({ player: P, zombies: { list: [{ state: 'chase', pos: { x: 0, z: 0 }, pushR: 0.6 }] } });
  check(Math.abs(Math.hypot(P.pos.x, P.pos.z) - 0.6) < 1e-9, 'bodyPush moves the player to the body radius');

  // Knife issue: out of ammo while playing draws the knife and announces once.
  const said = [];
  const W = { sidearm: null, drawnSidearm: false, outOfAmmo: () => true,
    giveSidearm(id) { this.sidearm = { id }; }, drawSidearm() { this.drawnSidearm = true; } };
  const g = { state: 'playing', weapons: W, knifeIssued: false, hud: { announce: (t) => said.push(t) }, events: new Events({ strict: true }) };
  let issued = 0;
  g.events.on('knife:issued', () => issued++);
  Game.prototype.stepKnifeIssue.call(g);
  Game.prototype.stepKnifeIssue.call(g);
  check(W.sidearm?.id === 'knife' && W.drawnSidearm && said.length === 1 && issued === 1,
    'knifeIssue gives, draws, announces and emits knife:issued once');
  W.outOfAmmo = () => false;
  Game.prototype.stepKnifeIssue.call(g);
  check(!g.knifeIssued, 'knifeIssue re-arms after a restock');
}

// --- enemies table --------------------------------------------------------------
{
  const { Game } = await import('../js/game.js');
  const { ENEMIES, killBonus } = await import('../js/enemies.js');
  const { VERMIN } = await import('../js/vermin.js');
  const { mulberry32 } = await import('../js/noise.js');
  // The hand-written roll and stats this table replaced, kept as the reference:
  // the table must give the same kind, the same numbers and the same number of
  // draws, or every seeded daily changes.
  const oldChance = (n) => {
    const C = { brute: n >= 7 ? Math.min(0.1, 0.04 + (n - 7) * 0.008) : 0,
      sprinter: n >= 11 ? Math.min(0.25, (n - 10) * 0.04) : 0,
      runner: Math.min(0.65, Math.max(0, (n - 4) * 0.11)) };
    for (const k in VERMIN) { const V = VERMIN[k]; C[k] = n < V.first ? 0 : Math.min(V.cap, V.base + (n - V.first) * V.ramp); }
    return C;
  };
  const oldRoll = (n, rnd, sprint) => {
    const r = rnd(), C = oldChance(n);
    if (rnd() < C.brute) return 'brute';
    if (rnd() < C.spider) return 'spider';
    if (rnd() < C.hound) return 'hound';
    if (r < C.sprinter) return 'sprinter';
    return r < C.sprinter + C.runner || sprint ? 'runner' : 'walker';
  };
  const zh = (n) => 50 + n * 37.5;
  const oldStats = (n, type, rnd) => {
    const V = VERMIN[type];
    if (V) return { health: zh(n) * V.health, speed: V.speed[0] + rnd() * (V.speed[1] - V.speed[0]), damage: V.damage };
    if (type === 'brute') return { health: zh(n) * 3, speed: 1.9 + rnd() * 0.4, damage: 50 };
    if (type === 'sprinter') return { health: zh(n), speed: 4.3 + rnd() * 0.5, damage: 30 };
    if (type === 'runner') return { health: zh(n), speed: 3.0 + rnd() * 0.6, damage: 30 };
    return { health: zh(n), speed: 1.0 + rnd() * 0.45 + Math.min(n, 15) * 0.035, damage: 30 };
  };
  let same = true, rolls = 0;
  const seen = new Set();
  for (const sprint of [false, true]) {
    const g = { modId: sprint ? 'sprint' : 'none', zombieHealth: zh,
      enemyChance: Game.prototype.enemyChance, enemyStats: Game.prototype.enemyStats };
    for (let n = 0; n <= 40 && same; n++) {
      const a = mulberry32(n * 7919 + (sprint ? 1 : 0)), b = mulberry32(n * 7919 + (sprint ? 1 : 0));
      for (let i = 0; i < 400 && same; i++, rolls++) {
        const t = Game.prototype.rollEnemyType.call(g, n, a);
        const o = oldRoll(n, b, sprint);
        const s1 = g.enemyStats(n, t, a), s2 = oldStats(n, o, b);
        same = t === o && JSON.stringify(s1) === JSON.stringify(s2) && a() === b();
        seen.add(t);
      }
    }
  }
  check(same, `the table rolls the same kinds and stats as the old code, draw for draw (${rolls} rolls)`);
  check(seen.size === 6, `every kind turns up across rounds 0-40 (${[...seen]})`);
  check(killBonus({ type: 'brute' }) === 150 && killBonus({ type: 'walker' }) === 0
    && killBonus({ type: 'spider' }) === VERMIN.spider.points && killBonus({ type: 'nope' }) === 0, 'kill bonuses come from the table');
  check(ENEMIES.spider === VERMIN.spider, 'critter rows are the VERMIN rows, not copies');

  ENEMY_TYPES.push('ghoul');
  check(crossCheck().some((p) => p.includes('"ghoul" has no ENEMIES entry')), 'a kind with no table entry is caught');
  ENEMY_TYPES.pop();
  const rollWas = ENEMIES.runner.roll;
  ENEMIES.runner.roll = null;
  check(crossCheck().some((p) => p.includes('exactly one enemy kind')), 'two default kinds are caught');
  ENEMIES.runner.roll = rollWas;
  check(crossCheck().length === 0, 'enemy table restored');
}

// --- station kinds --------------------------------------------------------------
{
  const { Game } = await import('../js/game.js');
  const { STATION_KINDS, BOX_PRICE } = await import('../js/stations.js');
  check(Object.keys(STATION_KINDS).join() === 'gate,window,weapon,perk,forge,ammo,gadget,box', 'station kinds are listed');
  const kinds = new Set();
  for (let i = 0; i < 32; i++) { configureMap(Math.imul(i + 7, 0x9e3779b1) >>> 0); STATIONS.forEach((s) => kinds.add(s.kind)); }
  check([...kinds].every((k) => STATION_KINDS[k]?.build), `every placed station kind has a body (${[...kinds]})`);
  check(crossCheck([{ kind: 'vending', x: 1, z: 2 }]).some((p) => p.includes('unknown kind "vending"')), 'a station of unknown kind is caught');

  // promptFor / interact / closeBox route through the table.
  const events = new Events({ strict: true });
  const got = [];
  events.on('box:opened', () => got.push('opened'));
  const lid = { rotation: { x: 1 } }, model = { visible: true };
  const box = { kind: 'box', boxState: 'idle', lid, models: { smg: model } };
  let paid = 0;
  const g = { state: 'playing', nearStation: box, events, spend: (c) => { paid += c; return true; } };
  check(Game.prototype.promptFor.call(g, box).cost === BOX_PRICE, 'the crate prices itself through the table');
  Game.prototype.interact.call(g);
  check(box.boxState === 'cycling' && paid === BOX_PRICE && got.join() === 'opened', 'interact opens the crate through the table');
  Game.prototype.closeBox.call(g, box, true);
  check(box.boxState === 'idle' && lid.rotation.x === 0 && !model.visible, 'closeBox shuts the crate at once on a new run');
  check(Game.prototype.promptFor.call({ repairPoints: 0 }, { kind: 'window' }).text.includes('+10 per board'), 'windows prompt through the table');
}

// --- perks and power-ups ------------------------------------------------------------
{
  const { Game, PERKS, POWERUPS } = await import('../js/game.js');
  const { HUD } = await import('../js/hud.js');
  // The values the old applyPerk if-chain set, per perk.
  const old = { ironhide: 'max250 hp250', quickhands: 'reload0.5', swift: 'speed1.15 sprint1.8', hollow: 'dmg1.3' };
  for (const id of Object.keys(PERKS)) {
    const g = { maxHealth: 100, health: 80, dmgMult: 1, weapons: { reloadMult: 1 }, player: { speedMult: 1, sprintMult: 1 },
      perks: new Set([id]), hud: { setPerks: (list) => { g.shown = list.map((p) => p.name).join(); } } };
    Game.prototype.applyPerk.call(g, id);
    const got = [g.maxHealth !== 100 && `max${g.maxHealth} hp${g.health}`, g.weapons.reloadMult !== 1 && `reload${g.weapons.reloadMult}`,
      g.player.speedMult !== 1 && `speed${g.player.speedMult} sprint${g.player.sprintMult}`, g.dmgMult !== 1 && `dmg${g.dmgMult}`].filter(Boolean).join();
    check(got === old[id] && g.shown === PERKS[id].name, `perk "${id}" does what it did (${got})`);
  }
  const placed = new Set();
  for (let i = 0; i < 32; i++) { configureMap(Math.imul(i + 7, 0x9e3779b1) >>> 0); STATIONS.forEach((s) => s.perk && placed.add(s.perk)); }
  check(Object.keys(PERKS).every((p) => placed.has(p)), 'every perk is sold somewhere (layout.js places a cabinet for it)');

  // Power-ups: timers, instant effects, the co-op guest shortcut, and the HUD pills.
  const fake = (authority = true) => {
    const ev = new Events({ strict: true });
    const g = { timers: {}, said: [], points: 0, kills: 0, events: ev, refilled: 0, flashed: 0,
      coop: authority ? null : { authority: false },
      hud: { announce: (t) => g.said.push(t), flashScreen: () => g.flashed++ },
      weapons: { refillAll: () => g.refilled++ }, effects: { explosion: () => {} },
      zombies: { list: [{ state: 'chase', pos: { clone: () => ({ y: 0 }) }, coreY: 1 }, { state: 'dead' }], damage: (z) => { z.state = 'dead'; } },
      addPoints: (n) => { g.points += n; } };
    return g;
  };
  const g = fake();
  for (const t of Object.keys(POWERUPS)) Game.prototype.applyPowerup.call(g, t);
  check(g.said.join() === Object.values(POWERUPS).map((p) => p.label).join() && g.refilled === 1
    && g.timers.double === 30 && g.timers.insta === 30 && g.flashed === 1 && g.kills === 1 && g.points === 400,
    'ammo refills, 2x and Death Touch start 30 s timers, Shockwave kills the living and pays 400');
  const guest = fake(false);
  Game.prototype.applyPowerup.call(guest, 'nuke');
  check(guest.kills === 0 && guest.points === 400 && guest.flashed === 1, 'a co-op guest\'s Shockwave pays but leaves the killing to the host');
  const html = {};
  HUD.prototype.setPowerups.call({ el: {}, put: (k, el, kind, v) => { html[k] = v; } }, { double: 12.2, insta: 0.5 }, POWERUPS);
  check(html.pu === '<div class="pu">2× POINTS 13</div><div class="pu insta">DEATH TOUCH 1</div>', `HUD pills unchanged (${html.pu})`);
}

// --- input actions ----------------------------------------------------------------
{
  const { readFileSync } = await import('node:fs');
  const { ACTIONS, PAD_ACTIONS, TOUCH_ACTIONS, createActions } = await import('../js/input_actions.js');
  const { DEFAULT_BINDINGS } = await import('../js/keybinds.js');
  const { BUTTONS } = await import('../js/controller_support.js');
  // Bound ids that are held controls, handled per device in main.js.
  const HELD = ['moveForward', 'moveBack', 'moveLeft', 'moveRight', 'sprint', 'jump', 'crouch', 'fire', 'ads', 'chat'];
  for (const id of Object.keys(DEFAULT_BINDINGS)) {
    check(ACTIONS[id] || HELD.includes(id), `key binding "${id}" does something (an ACTIONS entry or a held control)`);
  }
  for (const [button, action] of Object.entries(PAD_ACTIONS)) {
    check(BUTTONS[button] !== undefined && ACTIONS[action], `controller ${button} -> ${action} names a real button and action`);
  }
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const [button, action] of Object.entries(TOUCH_ACTIONS)) {
    check(html.includes(`data-touch="${button}"`) && ACTIONS[action], `touch ${button} -> ${action} names a real button and action`);
  }

  // act() runs the action with the game and weapons, then reports it.
  const calls = [];
  const spy = (name) => (...a) => calls.push(`${name}(${a})`);
  const weapons = new Proxy({}, { get: (_, k) => spy(k) });
  const game = { interact: spy('interact'), turretKey: spy('turretKey') };
  const ev = new Events({ strict: true });
  const seen = [];
  ev.on('input:action', (p) => seen.push(`${p.action}@${p.source}`));
  const act = createActions(ev, { game, weapons });
  for (const a of Object.keys(ACTIONS)) act(a, 'pad');
  check(calls.join() === 'reload(),interact(),melee(),sidearmKey(),throwGrenade(),turretKey(),select(0),select(1),cycleThrowable(),cycle(1),cycle(-1)',
    `every action calls the handler it replaced (${calls})`);
  check(seen.length === Object.keys(ACTIONS).length && seen[0] === 'reload@pad', 'every action is reported as input:action');
  check(act('moveForward', 'mouse') === false && seen.length === Object.keys(ACTIONS).length, 'held controls pass through act() untouched');
}

// --- shippable file layout -------------------------------------------------------------
{
  // server.py, make_release.py and the updater already on players' machines
  // only accept js/<name>.js: a subfolder 404s online and blocks updates.
  const { readdirSync } = await import('node:fs');
  const entries = readdirSync(new URL('../js/', import.meta.url), { withFileTypes: true });
  const nested = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  check(nested.length === 0, `js/ has no subfolders (found ${nested})`);
  const bad = entries.filter((e) => e.isFile() && e.name.endsWith('.js') && !/^[A-Za-z0-9_-]+\.js$/.test(e.name)).map((e) => e.name);
  check(bad.length === 0, `every js/ file name is one the server and updater accept (${bad})`);
}

// --- events and sound cues ---------------------------------------------------------
{
  const { readFileSync, readdirSync } = await import('node:fs');
  const { AUDIO_CUES, wireAudioCues } = await import('../js/audio_cues.js');
  const { AudioEngine } = await import('../js/audio.js');
  // Every event name any module emits, read from the source.
  const dir = new URL('../js/', import.meta.url);
  const source = readdirSync(dir).filter((f) => f.endsWith('.js') && !f.startsWith('three-'))
    .map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  const emitted = new Set([...source.matchAll(/\.emit\('([a-zA-Z:]+)'/g)].map((m) => m[1]));
  for (const type of Object.keys(AUDIO_CUES)) {
    check(emitted.has(type), `sound cue "${type}" listens for an event something emits`);
  }
  for (const type of ['game:over', 'gate:opened', 'enemy:killed', 'enemy:severed', 'shot:fired', 'shot:hit']) {
    check(emitted.has(type), `"${type}" is emitted`);
  }

  // Every cue calls a real AudioEngine method (a typo would be a silent ?. no-op).
  const called = [];
  const spy = new Proxy({}, { get: (_, name) => (...args) => called.push([name, args]) });
  const ev = new Events({ strict: true });
  const off = wireAudioCues(ev, spy);
  for (const type of Object.keys(AUDIO_CUES)) {
    called.length = 0;
    ev.emit(type, { round: 3, type: type === 'powerup:taken' ? 'nuke' : 'spider', part: 'head', killed: true, weaponId: 'knife' });
    check(called.length > 0 && called.every(([m]) => typeof AudioEngine.prototype[m] === 'function'),
      `cue "${type}" plays real AudioEngine methods (${called.map(([m]) => m)})`);
  }
  ev.emit('enemy:hit', { part: 'head', killed: true });
  check(JSON.stringify(called.at(-1)) === '["hit",[true,true]]', 'enemy:hit passes head/killed through');
  ev.emit('powerup:taken', { type: 'nuke' });
  check(called.slice(-2).map(([m]) => m).join() === 'powerup,explosion', 'a Shockwave pickup still plays the blast');
  off();
  called.length = 0;
  ev.emit('round:start', { round: 1 });
  check(called.length === 0, 'wireAudioCues can be unwired');
}

console.log(`PASS: ${checks} assertions on the engine core, content registries, content rules, director steps and event cues`);
