// Developer console: ~ (Backquote) toggles it. Cheats live on game.cheats and
// any cheat marks the run as cheated, so it never counts toward records or
// loadout unlocks (see game.js reset/stepDeath/trackProgress).
import { WEAPONS, POUCH, weaponStats } from './weapons.js';
import { PERKS, POWERUPS } from './game.js';

export const devConsole = { open: false };

// Systems whose time counts as "entity processing" in the stats overlay.
const ENTITY_SYSTEMS = ['director.enemies', 'director.bodyPush', 'director.powerups', 'director.throwables',
  'director.turrets', 'effects', 'weapons'];

export function installDevConsole({ engine, game, weapons, zombies, hud, renderer, player, onOpen }) {
  const cheats = game.cheats = { god: false, ammo: false, points: false };
  let timeScale = 1;

  const root = document.createElement('div');
  root.id = 'devConsole';
  root.hidden = true;
  root.innerHTML = '<div class="log" role="log" aria-live="polite"></div><input type="text" spellcheck="false" autocomplete="off" aria-label="Console command">';
  document.body.appendChild(root);
  const log = root.querySelector('.log');
  const input = root.querySelector('input');
  const stats = document.createElement('pre');
  stats.id = 'devStats';
  stats.hidden = true;
  document.body.appendChild(stats);

  const print = (text, cls = '') => {
    const line = document.createElement('div');
    line.textContent = text;
    if (cls) line.className = cls;
    log.appendChild(line);
    while (log.childElementCount > 200) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
  };
  const cheat = () => { game.cheated = true; };
  const toggle = (key, label, arg) => {
    cheats[key] = arg === undefined ? !cheats[key] : ['1', 'on', 'true'].includes(arg);
    if (cheats[key]) cheat();
    return `${label} ${cheats[key] ? 'ON' : 'OFF'}`;
  };
  const alive = () => zombies.list.filter((z) => z.state !== 'dead');
  const num = (v, def) => (v === undefined || v === '' || !Number.isFinite(+v) ? def : +v);

  // name: [usage, description, run(args) -> message]
  const COMMANDS = {
    help: ['help', 'list commands', () => Object.entries(COMMANDS).map(([, [u, d]]) => `  ${u.padEnd(22)} ${d}`).join('\n')],
    god: ['god [on|off]', 'take no damage, cannot be grabbed', ([a]) => toggle('god', 'God mode', a)],
    ammo: ['ammo [on|off]', 'infinite ammo and grenades, no reloads', ([a]) => toggle('ammo', 'Infinite ammo', a)],
    points: ['points [on|off]', 'infinite points', ([a]) => toggle('points', 'Infinite points', a)],
    money: ['money <n>', 'add n points (negative removes)', ([n]) => { cheat(); game.addPoints(num(n, 10000)); return `Points: ${game.points}`; }],
    heal: ['heal', 'restore full health', () => { cheat(); game.health = game.maxHealth; return 'Healed'; }],
    kill: ['kill', 'kill every enemy alive', () => {
      cheat();
      const list = alive();
      for (const z of list) zombies.damage(z, 1e9, 'body', null);
      return `Killed ${list.length}`;
    }],
    spawn: ['spawn [n]', 'spawn n zombies (default 1)', ([n]) => {
      cheat();
      let k = 0;
      for (let i = 0; i < Math.min(50, num(n, 1)); i++) if (game.spawnZombie() !== false) k++;
      return `Spawned ${k}`;
    }],
    round: ['round <n>', 'jump to round n', ([n]) => {
      const r = Math.max(1, Math.floor(num(n, game.round + 1)));
      cheat();
      zombies.clear();
      game.intermission = 0;
      game.startRound(r);
      return `Round ${r}`;
    }],
    skip: ['skip', 'end the current round / break now', () => {
      cheat();
      if (game.intermission > 0) game.intermission = 0.01; else game.roundTime = 0.01;
      return 'Skipping';
    }],
    give: ['give <weapon>', `give a weapon (${Object.keys(WEAPONS).join(', ')})`, ([id]) => {
      if (!WEAPONS[id]) return `Unknown weapon. Try: ${Object.keys(WEAPONS).join(', ')}`;
      cheat();
      weapons.give(id);
      return `Gave ${WEAPONS[id].name}`;
    }],
    perk: ['perk <id>', `grant a perk (${Object.keys(PERKS).join(', ')})`, ([id]) => {
      if (!PERKS[id]) return `Unknown perk. Try: ${Object.keys(PERKS).join(', ')}`;
      cheat();
      game.perks.add(id);
      game.applyPerk(id);
      return `Perk: ${PERKS[id].name}`;
    }],
    powerup: ['powerup <id>', `apply a power-up (${Object.keys(POWERUPS).join(', ')})`, ([id]) => {
      if (!POWERUPS[id]) return `Unknown power-up. Try: ${Object.keys(POWERUPS).join(', ')}`;
      cheat();
      game.applyPowerup(id);
      return `Power-up: ${POWERUPS[id].label}`;
    }],
    timescale: ['timescale <x>', 'game speed 0.1-4 (1 = normal)', ([x]) => {
      timeScale = Math.min(4, Math.max(0.1, num(x, 1)));
      if (timeScale !== 1) cheat();
      return `Time scale ${timeScale}`;
    }],
    tp: ['tp', 'print your position', () => `x ${player.pos.x.toFixed(1)}  y ${player.pos.y.toFixed(1)}  z ${player.pos.z.toFixed(1)}`],
    stats: ['stats [on|off]', 'FPS, frame time, entity & system timings', ([a]) => {
      stats.hidden = a === undefined ? !stats.hidden : !['1', 'on', 'true'].includes(a);
      engine.timings = stats.hidden ? null : new Map();
      renderer.info.autoReset = stats.hidden; // composer passes would each reset it; count the whole frame instead
      return `Stats ${stats.hidden ? 'OFF' : 'ON'}`;
    }],
    status: ['status', 'show active cheats', () =>
      `god ${cheats.god ? 'on' : 'off'}, ammo ${cheats.ammo ? 'on' : 'off'}, points ${cheats.points ? 'on' : 'off'}, timescale ${timeScale}, run cheated: ${!!game.cheated}`],
    clear: ['clear', 'clear the console', () => { log.textContent = ''; return ''; }]
  };

  const history = [];
  let histPos = 0;
  function run(line) {
    const [name, ...args] = line.trim().split(/\s+/);
    if (!name) return;
    print(`> ${line}`, 'cmd');
    const c = COMMANDS[name.toLowerCase()];
    if (!c) { print(`Unknown command "${name}". Type help.`, 'err'); return; }
    try {
      const out = c[2](args);
      if (out) print(out);
    } catch (error) {
      print(String(error), 'err');
    }
  }

  function setOpen(on) {
    devConsole.open = on;
    root.hidden = !on;
    if (on) {
      onOpen?.();
      input.value = '';
      input.focus();
    } else {
      input.blur();
    }
  }

  // Capture phase so ~ toggles even while another handler would swallow it.
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Backquote' || e.repeat) return;
    if (!devConsole.open && e.target.matches?.('input, textarea, select')) return; // typing elsewhere
    e.preventDefault();
    e.stopPropagation();
    setOpen(!devConsole.open);
  }, true);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation(); // typing must not move or shoot
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    else if (e.key === 'Enter') {
      if (input.value.trim()) history.push(input.value);
      histPos = history.length;
      run(input.value);
      input.value = '';
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      histPos = Math.max(0, Math.min(history.length, histPos + (e.key === 'ArrowUp' ? -1 : 1)));
      input.value = history[histPos] ?? '';
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const hit = Object.keys(COMMANDS).filter((k) => k.startsWith(input.value.toLowerCase()));
      if (hit.length === 1) input.value = `${hit[0]} `;
      else if (hit.length) print(hit.join('  '));
    }
  });
  print('Developer console. Type help. ~ or Esc to close.');

  engine.addSystem({ name: 'devTimeScale', phase: 'input', order: 100, update(f) {
    if (timeScale === 1) return;
    if (f.dt) f.dt *= timeScale;
    f.elapsed *= timeScale;
  } });

  engine.addSystem({ name: 'devCheats', phase: 'late', update() {
    if (cheats.god && game.state === 'playing') game.health = game.maxHealth;
    if (cheats.points && game.points < 1e6) { game.points = 1e6; hud.setPoints(game.points); }
    if (cheats.ammo) {
      for (const w of weapons.inventory) {
        const d = weaponStats(w);
        if (w.mag < d.mag) w.mag = d.mag;
        if (w.reserve < d.reserve) w.reserve = d.reserve;
      }
      for (const k in POUCH) if ((weapons.pouch[k] || 0) < POUCH[k]) weapons.pouch[k] = POUCH[k];
    }
  } });

  // Stats overlay: averaged over half a second so the numbers are readable.
  let acc = 0, frames = 0, worst = 0, calls = 0, tris = 0;
  const sums = new Map();
  // First system of the frame, so it reads the whole previous frame (render included).
  engine.addSystem({ name: 'devStats', phase: 'input', order: -1000, update(f) {
    const t = engine.timings;
    if (!t) return;
    acc += f.realDt;
    frames++;
    worst = Math.max(worst, f.realDt);
    for (const [k, v] of t) sums.set(k, (sums.get(k) || 0) + v);
    calls = renderer.info.render.calls; // last frame's totals, all passes
    tris = renderer.info.render.triangles;
    renderer.info.reset();
    if (acc < 0.5) return;
    const avg = (k) => (sums.get(k) || 0) / frames;
    const cpu = [...sums.values()].reduce((a, b) => a + b, 0) / frames;
    const ent = ENTITY_SYSTEMS.reduce((a, k) => a + avg(k), 0);
    const top = [...sums.keys()].sort((a, b) => avg(b) - avg(a)).slice(0, 6);
    stats.textContent = [
      `FPS         ${Math.round(frames / acc)}`,
      `Frame       ${(acc / frames * 1000).toFixed(2)} ms  (worst ${(worst * 1000).toFixed(1)})`,
      `CPU systems ${cpu.toFixed(2)} ms`,
      `Entities    ${ent.toFixed(2)} ms`,
      `Render      ${avg('render').toFixed(2)} ms (submit)`,
      `Enemies     ${alive().length} alive / ${zombies.list.length}`,
      `Turrets     ${game.turrets?.list?.length ?? 0}`,
      `Draw calls  ${calls}   tris ${(tris / 1000).toFixed(0)}k`,
      `Pos         ${player.pos.x.toFixed(1)}, ${player.pos.z.toFixed(1)}`,
      '— slowest systems —',
      ...top.map((k) => `${k.padEnd(20)} ${avg(k).toFixed(2)}`)
    ].join('\n');
    acc = frames = worst = 0;
    sums.clear();
  } });
}
