import { mulberry32 } from './noise.js';

export const ZONES = [];
export const GATES = [];
export const WINDOWS = [];
export const STATIONS = [];
export const LOFTS = [];
export const SHELTERS = [];
export const GATE_W = 3.2;
export const WINDOW_W = 1.8;
export const WINDOW_SPACING = 9;
export const WINDOW_APPROACH = 4.2;
export const WALL_H = 2.5;
export const SILL_H = 0.95;

const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const soloNames = ['Orchard', 'Quarry', 'Watchtower', 'Chapel Ruins', 'Mill Yard', 'Pump House', 'Harbor Stores', 'Kiln'];
const teamNames = ['Supply Depot', 'Radio Relay', 'Field Infirmary', 'Boatworks', 'Generator Hall', 'Cold Store'];
const key = (x, z) => `${x},${z}`;

export function configureMap(seed) {
  const next = mulberry32(seed);
  const choose = (items) => items[Math.floor(next() * items.length)];
  const shuffle = (items) => {
    const pool = [...items], result = [];
    while (pool.length) result.push(pool.splice(Math.floor(next() * pool.length), 1)[0]);
    return result;
  };
  const boundaries = () => {
    const center = 14 + Math.floor(next() * 3);
    const a = [0, 0, -center, center, 0, 0];
    for (const i of [1, 0]) a[i] = a[i + 1] - 25 - Math.floor(next() * 6);
    for (const i of [4, 5]) a[i] = a[i - 1] + 25 + Math.floor(next() * 6);
    return a;
  };
  const xs = boundaries(), zs = boundaries();
  const right = shuffle(directions);
  const reserve = new Set([key(...right[0]), key(...right[2])]);
  const groups = new Map();
  const add = (id, name, x, z) => {
    const zone = { id, name, gx: x, gz: z, x0: xs[x + 2], x1: xs[x + 3], z0: zs[z + 2], z1: zs[z + 3] };
    ZONES.push(zone);
    groups.set(key(x, z), zone);
    return zone;
  };
  const neighbors = (zone) => directions.map(([dx, dz]) => [zone.gx + dx, zone.gz + dz])
    .filter(([x, z]) => Math.abs(x) <= 2 && Math.abs(z) <= 2);
  function connect(a, b, price, options = {}) {
    const axis = a.gx === b.gx ? 'z' : 'x';
    const c = axis === 'x' ? Math.max(a.x0, b.x0) : Math.max(a.z0, b.z0);
    const min = axis === 'x' ? Math.max(a.z0, b.z0) : Math.max(a.x0, b.x0);
    const max = axis === 'x' ? Math.min(a.z1, b.z1) : Math.min(a.x1, b.x1);
    GATES.push({ a: a.id, b: b.id, axis, c, at: min + (max - min) * (0.26 + next() * 0.48), price, ...options });
  }

  for (const list of [ZONES, GATES, WINDOWS, STATIONS, LOFTS, SHELTERS]) list.length = 0;
  const camp = add('camp', 'Base Camp', 0, 0);
  const squad = key(...right[1]);
  const core = [camp];
  const names = shuffle(soloNames);
  for (let i = 0; i < 4; i++) {
    const open = core.flatMap((from) => neighbors(from)
      .filter(([x, z]) => !groups.has(key(x, z)) && !reserve.has(key(x, z)) && key(x, z) !== squad)
      .map(([x, z]) => ({ from, x, z })));
    const { from, x, z } = choose(open);
    const room = add(`solo${i}`, names[i], x, z);
    core.push(room);
    connect(from, room, [750, 950, 1150, 1350][i], i > 1 ? { round: i === 2 ? 5 : 8 } : {});
  }
  const squadNames = shuffle(teamNames), squadRooms = [];
  for (let i = 0; i < 3; i++) {
    const candidates = (i ? squadRooms : [camp]).flatMap((from) => neighbors(from)
      .filter(([x, z]) => !groups.has(key(x, z)) && !reserve.has(key(x, z)) && (i || key(x, z) === squad))
      .map(([x, z]) => ({ from, x, z })));
    const { from, x, z } = choose(candidates);
    const room = add(`team${i}`, squadNames[i], x, z);
    squadRooms.push(room);
    connect(from, room, [500, 750, 1000][i], { minPlayers: i + 2 });
  }
  const loops = core.flatMap((a, i) => core.slice(i + 1).filter((b) => Math.abs(a.gx - b.gx) + Math.abs(a.gz - b.gz) === 1
    && !GATES.some((g) => (g.a === a.id && g.b === b.id) || (g.a === b.id && g.b === a.id))).map((b) => [a, b]));
  if (loops.length && next() > 0.25) connect(...choose(loops), 1250, { round: 8 });

  const exterior = buildPieces().filter((w) => (w.neg < 0) !== (w.pos < 0));
  const points = exterior.flatMap((w) => {
    const samples = [];
    for (let at = w.a + 2 + next() * 0.4; at < w.b - 2; at += 1.25) {
      const side = w.neg < 0 ? -1 : 1;
      const point = { axis: w.axis, c: w.c, at, zone: Math.max(w.neg, w.pos),
        x: w.axis === 'x' ? w.c : at, z: w.axis === 'z' ? w.c : at,
        nx: w.axis === 'x' ? side : 0, nz: w.axis === 'z' ? side : 0 };
      if (windowApproachClear(point)) samples.push(point);
    }
    return samples;
  });
  const wallsByZone = ZONES.map(() => new Map());
  for (const point of shuffle(points)) {
    const walls = wallsByZone[point.zone];
    const edge = key(point.axis, point.c);
    if (!walls.has(edge)) walls.set(edge, []);
    walls.get(edge).push(point);
  }
  const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const campCandidates = [...wallsByZone[0].values()].flat();
  function spaceCamp(start) {
    if (WINDOWS.length === 5) return true;
    for (let i = start; i <= campCandidates.length - (5 - WINDOWS.length); i++) {
      const point = campCandidates[i];
      if (WINDOWS.some((other) => distance(point, other) < WINDOW_SPACING)) continue;
      WINDOWS.push(point);
      if (spaceCamp(i + 1)) return true;
      WINDOWS.pop();
    }
    return false;
  }
  if (!spaceCamp(0)) throw new Error('Could not space the starting barricades');
  function placeWindow(walls) {
    let chosen, best = -Infinity;
    for (const [face, candidates] of walls) {
      const used = WINDOWS.filter((w) => key(w.axis, w.c) === face).length;
      for (const point of candidates) {
        const width = WINDOWS.reduce((nearest, selected) => Math.min(nearest, distance(point, selected)), Infinity);
        if (width < WINDOW_SPACING) continue;
        const score = Math.min(width, 45) - used * 50;
        if (score > best) { chosen = point; best = score; }
      }
    }
    if (chosen) WINDOWS.push(chosen);
    return !!chosen;
  }
  while (WINDOWS.length < 16) {
    let added = false;
    for (const walls of wallsByZone.slice(1)) {
      if (WINDOWS.length < 16 && placeWindow(walls)) added = true;
    }
    if (!added) throw new Error('Could not space the exterior barricades');
  }
  WALLS.splice(0, WALLS.length, ...buildWalls());

  const upper = choose(core.slice(1).filter((z) => z.x1 - z.x0 >= 24 && z.z1 - z.z0 >= 24));
  const cacheLoft = next() < 0.5 ? 0 : 1;
  for (const [index, room] of [camp, upper].entries()) {
    const x = (room.x0 + room.x1) / 2 + (next() - 0.5) * 1.2;
    const z = (room.z0 + room.z1) / 2 + (next() < 0.5 ? -1 : 1) * (5.1 + next() * 2.7);
    LOFTS.push({ x0: x - 4, x1: x + 4, z, width: 6, left: x - 10, right: x + 10 });
    const side = next() < 0.5 ? -1 : 1;
    STATIONS.push({ ...(index === cacheLoft ? { kind: 'ammo', price: 325 } : { kind: 'weapon', weapon: 'surveyor' }),
      x, z: z + side * 2.58, wallYaw: side > 0 ? Math.PI : 0, loft: index });
  }
  for (const room of shuffle(ZONES.filter((z) => z !== upper)).slice(0, 4)) {
    SHELTERS.push([(room.x0 + room.x1) / 2 + (next() - 0.5) * 5,
      (room.z0 + room.z1) / 2 + (next() - 0.5) * 4]);
  }

  const rackSlots = shuffle(WALLS.filter((w) => w.type === 'wall').flatMap((w) => {
    const result = [];
    for (let at = w.a + 1.4; at <= w.b - 1.4; at += 2.8) {
      for (const [zone, side] of [[w.neg, -1], [w.pos, 1]]) {
        if (zone < 0) continue;
        const x = w.axis === 'x' ? w.c + side * 0.55 : at;
        const z = w.axis === 'z' ? w.c + side * 0.55 : at;
        const nearStair = LOFTS.some((l) => x > l.left - 1 && x < l.right + 1 && Math.abs(z - l.z) < 3.5);
        if (!nearStair) result.push({ x, z, zone, wallYaw: w.axis === 'x' ? side * Math.PI / 2 : side > 0 ? 0 : Math.PI });
      }
    }
    return result;
  }));
  function place(item, zone) {
    const index = rackSlots.findIndex((s) => s.zone === zone
      && STATIONS.every((p) => p.loft !== undefined || Math.hypot(p.x - s.x, p.z - s.z) > 2.2));
    if (index < 0) throw new Error(`Generated room has no station space: ${zone}`);
    STATIONS.push({ ...item, ...rackSlots.splice(index, 1)[0] });
  }
  const starter = shuffle(['smg', 'marshal', 'courier', 'shotgun']);
  const guns = shuffle([...starter.slice(2), 'rifle', 'breach', 'dmr', 'sentinel', 'lmg']);
  starter.slice(0, 2).forEach((weapon) => place({ kind: 'weapon', weapon }, 0));
  guns.forEach((weapon, i) => place({ kind: 'weapon', weapon }, (i % 4) + 1));
  place({ kind: 'box' }, choose([0, 1, 2]));
  [0, 1, 2, 3, 4, 5].forEach((zone) => place({ kind: 'ammo' }, zone));
  shuffle(['ironhide', 'swift', 'quickhands', 'hollow']).forEach((perk, zone) => place({ kind: 'perk', perk }, zone));
  place({ kind: 'forge' }, choose([3, 4]));
  place({ kind: 'forge' }, choose([6, 7]));
  // The Gadget Bench goes in the camp: the kit it sells (a Sentry Turret you
  // plant rather than carry) has to be within reach the moment a run has
  // earned enough points for it, and it is the one station you come back to
  // every round rather than only once.
  place({ kind: 'gadget', gadget: 'sentry' }, 0);
}

export const zoneIndex = (id) => ZONES.findIndex((z) => z.id === id);

// Zone containing a point (inclusive edges; -1 = outside every compound).
export function zoneAt(x, z, pad = 0) {
  for (let i = 0; i < ZONES.length; i++) {
    const r = ZONES[i];
    if (x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad) return i;
  }
  return -1;
}

// Signed distance to the union of zones (negative inside).
export function zoneDistance(x, z) {
  let best = Infinity;
  for (const r of ZONES) {
    const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
    const hx = (r.x1 - r.x0) / 2, hz = (r.z1 - r.z0) / 2;
    const qx = Math.abs(x - cx) - hx, qz = Math.abs(z - cz) - hz;
    const d = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
    if (d < best) best = d;
  }
  return best;
}

// --- wall pieces --------------------------------------------------------------
// Every zone edge, merged per line, split wherever the zones on either side
// change, then cut into wall / gate / window pieces.
function buildPieces() {
  const lines = new Map(); // key -> { axis, c, spans: [[a,b]] }
  const addLine = (axis, c, a, b) => {
    const k = `${axis}${c}`;
    if (!lines.has(k)) lines.set(k, { axis, c, spans: [] });
    lines.get(k).spans.push([Math.min(a, b), Math.max(a, b)]);
  };
  for (const r of ZONES) {
    addLine('z', r.z0, r.x0, r.x1);
    addLine('z', r.z1, r.x0, r.x1);
    addLine('x', r.x0, r.z0, r.z1);
    addLine('x', r.x1, r.z0, r.z1);
  }
  const pieces = [];
  const sideZones = (axis, c, t) => {
    // returns [zone on the -normal side, zone on the +normal side]
    const e = 0.3;
    return axis === 'x'
      ? [zoneAt(c - e, t), zoneAt(c + e, t)]
      : [zoneAt(t, c - e), zoneAt(t, c + e)];
  };
  for (const L of lines.values()) {
    const pts = [...new Set(L.spans.flat())].sort((a, b) => a - b);
    let cur = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], m = (a + b) / 2;
      if (!L.spans.some(([s, e]) => m > s && m < e)) { cur = null; continue; }
      const [neg, pos] = sideZones(L.axis, L.c, m);
      if (cur && cur.b === a && cur.neg === neg && cur.pos === pos) cur.b = b;
      else { cur = { axis: L.axis, c: L.c, a, b, neg, pos }; pieces.push(cur); }
    }
  }
  return pieces;
}

function cut(piece, from, to, type, extra) {
  // split piece [a,b] around [from,to]; returns [before, middle, after]
  const out = [];
  if (from > piece.a + 0.01) out.push({ ...piece, b: from });
  out.push({ ...piece, a: from, b: to, type, ...extra });
  if (to < piece.b - 0.01) out.push({ ...piece, a: to });
  return out;
}

export function buildWalls() {
  let pieces = buildPieces().map((p) => ({ ...p, type: 'wall' }));
  // gates
  GATES.forEach((g, gi) => {
    const next = [];
    for (const p of pieces) {
      if (p.type === 'wall' && p.axis === g.axis && p.c === g.c && g.at > p.a && g.at < p.b) {
        next.push(...cut(p, g.at - GATE_W / 2, g.at + GATE_W / 2, 'gate', { gate: gi }));
      } else next.push(p);
    }
    pieces = next;
  });
  // windows, only where listed (see WINDOWS)
  for (const wn of WINDOWS) {
    const next = [];
    for (const p of pieces) {
      if (p.type === 'wall' && p.axis === wn.axis && p.c === wn.c && wn.at - WINDOW_W / 2 > p.a && wn.at + WINDOW_W / 2 < p.b) {
        next.push(...cut(p, wn.at - WINDOW_W / 2, wn.at + WINDOW_W / 2, 'window', {}));
      } else next.push(p);
    }
    pieces = next;
  }
  // world-space endpoints, inner zone, outward normal
  return pieces.map((p) => {
    const inner = p.neg >= 0 && p.pos < 0 ? p.neg : p.pos >= 0 && p.neg < 0 ? p.pos : -1;
    let nx = 0, nz = 0;
    if (inner >= 0) {
      const outSign = p.neg === inner ? 1 : -1; // outside is the side without the zone
      if (p.axis === 'x') nx = outSign; else nz = outSign;
    }
    const s = p.axis === 'x'
      ? { ax: p.c, az: p.a, bx: p.c, bz: p.b }
      : { ax: p.a, az: p.c, bx: p.b, bz: p.c };
    return { ...p, ...s, inner, nx, nz, zones: [p.neg, p.pos], open: false };
  });
}

export const WALLS = buildWalls();

// Distance from a point to the nearest wall piece (any type).
export function wallDistance(x, z) {
  let best = Infinity;
  for (const w of WALLS) {
    const px = Math.min(Math.max(x, Math.min(w.ax, w.bx)), Math.max(w.ax, w.bx));
    const pz = Math.min(Math.max(z, Math.min(w.az, w.bz)), Math.max(w.az, w.bz));
    const d = Math.hypot(x - px, z - pz);
    if (d < best) best = d;
  }
  return best;
}

// Spots kept clear of trees and rocks (stations, gates, windows).
export function nearKeepClear(x, z, pad = 2.5) {
  for (const s of STATIONS) if (Math.hypot(x - s.x, z - s.z) < pad + 0.8) return true;
  for (const w of WINDOWS) {
    const dx = x - w.x, dz = z - w.z;
    const forward = dx * w.nx + dz * w.nz;
    if (forward >= 0 && forward <= WINDOW_APPROACH + pad && Math.abs(dx * w.nz + dz * w.nx) <= pad) return true;
  }
  return wallDistance(x, z) < pad;
}

export function windowApproachClear({ x, z, nx, nz }) {
  for (let d = 0.85; d <= WINDOW_APPROACH + 0.25; d += 0.4) {
    if (zoneAt(x + nx * d, z + nz * d, 0.54) >= 0) return false;
  }
  return true;
}
