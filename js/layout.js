// Base layout: walled compounds ("zones") the player fights in. The camp is
// open from the start; the others are behind gates bought with points, and
// the far ones stay sealed until a given round. Zombies come in through
// barricaded windows in the outer walls.
//
// Everything here is plain data + geometry helpers, shared by the terrain
// (flattening, keeping trees off walls), collisions, bullets and the base
// visuals/gameplay in base.js.

export const ZONES = [
  { id: 'camp', name: 'Base Camp', x0: -14, x1: 14, z0: -14, z1: 14 },
  { id: 'orchard', name: 'Orchard', x0: 14, x1: 42, z0: -8, z1: 8 },
  { id: 'quarry', name: 'Quarry', x0: -8, x1: 8, z0: -42, z1: -14 },
  { id: 'chapel', name: 'Chapel Ruins', x0: 14, x1: 42, z0: 8, z1: 36 },
  { id: 'tower', name: 'Watchtower', x0: -42, x1: -14, z0: -8, z1: 8 }
];

// Gates sit in a shared wall. axis 'x' = the wall is the line x = const.
export const GATES = [
  { a: 'camp', b: 'orchard', axis: 'x', c: 14, at: 0, price: 750 },
  { a: 'camp', b: 'quarry', axis: 'z', c: -14, at: 0, price: 1000 },
  { a: 'orchard', b: 'chapel', axis: 'z', c: 8, at: 28, price: 1250, round: 5 },
  { a: 'camp', b: 'tower', axis: 'x', c: -14, at: 0, price: 1500, round: 8 }
];
// Barricaded windows (on outer walls). Kept few so one player can hold them:
// three in the camp, two in each compound you unlock.
export const WINDOWS = [
  { axis: 'z', c: 14, at: 0 }, { axis: 'z', c: -14, at: 11 }, { axis: 'x', c: -14, at: -11 }, // camp
  { axis: 'z', c: -8, at: 28 }, { axis: 'x', c: 42, at: 0 },    // orchard
  { axis: 'z', c: -42, at: 0 }, { axis: 'x', c: -8, at: -28 },  // quarry
  { axis: 'z', c: 36, at: 28 }, { axis: 'x', c: 42, at: 22 },   // chapel
  { axis: 'x', c: -42, at: 0 }, { axis: 'z', c: 8, at: -28 }    // watchtower
];
export const GATE_W = 3.2;
export const WINDOW_W = 1.8;
export const WALL_H = 2.5;
export const SILL_H = 0.95;

// Buy stations, by zone (positions in world metres). Every compound has its
// own gun crate (a different weapon in each) and an ammo cache.
export const STATIONS = [
  // Base Camp
  { kind: 'box', x: -8, z: -9 },
  { kind: 'weapon', weapon: 'smg', x: 9, z: -9 },
  { kind: 'ammo', x: -9, z: 8 },
  { kind: 'perk', perk: 'ironhide', x: 8, z: 9 },
  // Orchard
  { kind: 'weapon', weapon: 'shotgun', x: 37, z: -4.5 },
  { kind: 'perk', perk: 'quickhands', x: 37, z: 4 },
  { kind: 'ammo', x: 22, z: -5 },
  // Quarry
  { kind: 'weapon', weapon: 'rifle', x: 4, z: -37 },
  { kind: 'perk', perk: 'swift', x: -4, z: -37 },
  { kind: 'ammo', x: -4, z: -22 },
  // Chapel Ruins
  { kind: 'weapon', weapon: 'dmr', x: 20, z: 31 },
  { kind: 'perk', perk: 'hollow', x: 28, z: 31 },
  { kind: 'ammo', x: 36, z: 31 },
  { kind: 'forge', x: 34, z: 17 }, // weapon upgrades
  // Watchtower
  { kind: 'weapon', weapon: 'lmg', x: -37, z: -3.5 },
  { kind: 'ammo', x: -37, z: 3.5 }
];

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
  return wallDistance(x, z) < pad;
}
