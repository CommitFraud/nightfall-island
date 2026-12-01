// Procedural, tileable textures generated at startup — no image files.
// Each material gets a color texture (alpha = height, used for height-based
// splat blending on the terrain) and a matching tangent-space normal map
// derived from that height field.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';

// --- tileable value noise --------------------------------------------------
export function hash(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const sm = (t) => t * t * (3 - 2 * t);

// Value noise whose lattice wraps every `period` cells -> seamless tiling.
function tnoise(x, y, period, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = sm(x - x0);
  const fy = sm(y - y0);
  const xa = ((x0 % period) + period) % period;
  const ya = ((y0 % period) + period) % period;
  const xb = (xa + 1) % period;
  const yb = (ya + 1) % period;
  const a = hash(xa, ya, seed);
  const b = hash(xb, ya, seed);
  const c = hash(xa, yb, seed);
  const d = hash(xb, yb, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

// u, v in [0,1). Returns ~[0,1].
export function tfbm(u, v, base, octaves, seed, gain = 0.5) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let p = base;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tnoise(u * p, v * p, p, seed + o * 17);
    norm += amp;
    amp *= gain;
    p *= 2;
  }
  return sum / norm;
}

// Tileable Worley (cellular) noise: distance to nearest and second-nearest point.
export function makeWorley(cells, seed) {
  const r = mulberry32(seed);
  const pts = new Float32Array(cells * cells * 2);
  for (let i = 0; i < cells * cells; i++) {
    pts[i * 2] = r();
    pts[i * 2 + 1] = r();
  }
  return (u, v) => {
    const x = u * cells;
    const y = v * cells;
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    let d1 = 9;
    let d2 = 9;
    let id = 0;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const gx = cx + i;
        const gy = cy + j;
        const wx = ((gx % cells) + cells) % cells;
        const wy = ((gy % cells) + cells) % cells;
        const k = (wy * cells + wx) * 2;
        const dx = gx + pts[k] - x;
        const dy = gy + pts[k + 1] - y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < d1) { d2 = d1; d1 = d; id = pts[k]; } else if (d < d2) d2 = d;
      }
    }
    return [d1, d2, id];
  };
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a, b, t) => a + (b - a) * t;

// --- texture assembly ------------------------------------------------------
export function heightToNormals(height, N, strength) {
  const out = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const l = height[y * N + ((x - 1 + N) % N)];
      const r = height[y * N + ((x + 1) % N)];
      const u = height[((y - 1 + N) % N) * N + x];
      const d = height[((y + 1) % N) * N + x];
      let nx = (l - r) * strength;
      let ny = (u - d) * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const i = (y * N + x) * 4;
      out[i] = (nx * 0.5 + 0.5) * 255;
      out[i + 1] = (ny * 0.5 + 0.5) * 255;
      out[i + 2] = (nz * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

export function dataTex(data, N, srgb) {
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

// Roughness maps live at half the colour resolution: they carry grain and wear
// rather than crisp detail, and three samples them through the same UVs.
// Roughness is derived from the height field (raised fibres wear smooth or
// stand gritty) plus the colour luminance (damp/darker patches read glossier).
function packRough(height, rgba, N, M, base, spread, lumSpread) {
  const data = new Uint8Array(M * M * 4);
  const step = N / M;
  for (let y = 0; y < M; y++) {
    for (let x = 0; x < M; x++) {
      const s = Math.floor(y * step) * N + Math.floor(x * step);
      const h = height[s];
      const p4 = s * 4;
      const lum = (rgba[p4] + rgba[p4 + 1] + rgba[p4 + 2]) / (3 * 255);
      const v = (clamp01(base + (h - 0.5) * spread + (lum - 0.5) * lumSpread) * 255) | 0;
      const p = (y * M + x) * 4;
      // three reads the green channel; keep all three identical so the map
      // also works as a plain scalar lookup for custom shaders.
      data[p] = data[p + 1] = data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  return data;
}

// Ambient occlusion from the same height field: a pixel lower than the local
// average sits in a groove, so it is shaded. Averaging over a small window
// keeps this a cavity term rather than a copy of the height map.
function packAO(N, height, M, strength) {
  const data = new Uint8Array(M * M * 4);
  const step = N / M;
  for (let y = 0; y < M; y++) {
    for (let x = 0; x < M; x++) {
      const sx = Math.floor(x * step);
      const sy = Math.floor(y * step);
      let sum = 0;
      for (let j = -2; j <= 2; j++) {
        for (let i = -2; i <= 2; i++) {
          sum += height[((sy + j + N) % N) * N + ((sx + i + N) % N)];
        }
      }
      const avg = sum / 25;
      // depth below the local mean, clamped to a 0.35 m equivalent groove
      const dip = clamp01((avg - height[sy * N + sx]) / 0.35);
      const ao = clamp01(1 - dip * strength);
      const p = (y * M + x) * 4;
      data[p] = data[p + 1] = data[p + 2] = (ao * 255) | 0;
      data[p + 3] = 255;
    }
  }
  return data;
}

// fn(u, v) -> [r, g, b, h] with all channels 0..1 (rgb in sRGB).
// opts.rough = [base, heightSpread, luminanceSpread] and opts.ao = cavity
// strength drive the extra maps; the height field that already feeds the
// normal map feeds both of them, so every material stays consistent.
export function build(N, fn, normalStrength, overlay, opts = {}) {
  const rgba = new Uint8Array(N * N * 4);
  const height = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const [r, g, b, h] = fn(u, v, x, y);
      const i = (y * N + x) * 4;
      rgba[i] = clamp01(r) * 255;
      rgba[i + 1] = clamp01(g) * 255;
      rgba[i + 2] = clamp01(b) * 255;
      rgba[i + 3] = clamp01(h) * 255;
      height[y * N + x] = h;
    }
  }
  if (overlay) overlay(rgba, height, N);
  const out = {
    map: dataTex(rgba, N, true),
    normalMap: dataTex(heightToNormals(height, N, normalStrength), N, false),
    height
  };
  if (opts.rough) {
    const [base, spread, lum = 0] = opts.rough;
    const M = N >= 512 ? N / 2 : N;
    out.roughnessMap = dataTex(packRough(height, rgba, N, M, base, spread, lum), M, false);
  }
  if (opts.ao) {
    const M = N >= 512 ? N / 2 : N;
    out.aoMap = dataTex(packAO(N, height, M, opts.ao), M, false);
  }
  return out;
}

// Draws tiny tileable strokes into the pixel buffer (used for grass blades,
// leaves and bark fibres). Simple per-pixel splats with wrap-around.
export function stamp(rgba, height, N, cx, cy, radius, color, h, aspect = 1, angle = 0) {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const R = Math.ceil(radius * Math.max(1, aspect)) + 1;
  for (let j = -R; j <= R; j++) {
    for (let i = -R; i <= R; i++) {
      const lx = (i * ca + j * sa) / aspect;
      const ly = -i * sa + j * ca;
      const d = (lx * lx + ly * ly) / (radius * radius);
      if (d > 1) continue;
      const fall = 1 - d;
      const x = (((Math.round(cx) + i) % N) + N) % N;
      const y = (((Math.round(cy) + j) % N) + N) % N;
      const k = y * N + x;
      const p = k * 4;
      const a = Math.min(1, fall * 2.2);
      rgba[p] = mix(rgba[p], color[0] * 255, a);
      rgba[p + 1] = mix(rgba[p + 1], color[1] * 255, a);
      rgba[p + 2] = mix(rgba[p + 2], color[2] * 255, a);
      const nh = h + fall * 0.25;
      if (nh > height[k]) {
        height[k] = nh;
        rgba[p + 3] = clamp01(nh) * 255;
      }
    }
  }
}

// --- individual materials --------------------------------------------------
function grass(N) {
  return build(N, (u, v) => {
    const n = tfbm(u, v, 8, 5, 11);
    const m = tfbm(u, v, 3, 3, 12);
    const bare = sm(clamp01((m - 0.38) * 3.2));
    const r = 0.15 + n * 0.2 + bare * 0.10;
    const g = 0.28 + n * 0.23 - bare * 0.04;
    const b = 0.09 + n * 0.11 + bare * 0.035;
    return [r, g, b, n * 0.5];
  }, 3.5, (rgba, height, N) => {
    const rnd = mulberry32(101);
    for (let s = 0; s < N * N * 0.03; s++) {
      const t = rnd();
      const c = [0.14 + t * 0.28, 0.27 + t * 0.25, 0.09 + t * 0.13];
      stamp(rgba, height, N, rnd() * N, rnd() * N, 1.3 + rnd() * 1.2, c, 0.35 + t * 0.4, 3.5, rnd() * Math.PI);
    }
    // a few dry straw strands and tiny flowers for texture variety
    for (let s = 0; s < N * N * 0.002; s++) {
      stamp(rgba, height, N, rnd() * N, rnd() * N, 1.2, [0.62, 0.58, 0.32], 0.6, 4, rnd() * Math.PI);
    }
  }, { rough: [0.84, 0.10, -0.10], ao: 0.35 }); // bare earth reads smoother than blades
}

function sand(N) {
  return build(N, (u, v) => {
    const n = tfbm(u, v, 16, 4, 21);
    const ripple = Math.sin((u + tfbm(u, v, 4, 2, 22) * 0.35) * Math.PI * 2 * 14) * 0.5 + 0.5;
    const grain = hash(Math.floor(u * N), Math.floor(v * N), 23);
    const h = ripple * 0.45 + n * 0.35 + grain * 0.2;
    const t = 0.82 + n * 0.12 + grain * 0.08 - (1 - ripple) * 0.05;
    return [0.84 * t, 0.75 * t, 0.56 * t, h];
  }, 2.5, null, { rough: [0.92, 0.10, -0.14], ao: 0.3 }); // damp ripples go glossy
}

function rock(N) {
  const w = makeWorley(7, 31);
  return build(N, (u, v) => {
    const [d1, d2] = w(u, v);
    const crack = clamp01((d2 - d1) * 6);
    const n = tfbm(u, v, 6, 5, 32);
    const fine = tfbm(u, v, 32, 2, 33);
    const strata = Math.sin((v + n * 0.25) * Math.PI * 2 * 9) * 0.5 + 0.5;
    const h = crack * 0.55 + n * 0.3 + fine * 0.1 + strata * 0.05;
    const t = 0.36 + n * 0.28 + fine * 0.1 + strata * 0.05;
    const dark = 0.55 + crack * 0.45;
    const warm = tfbm(u, v, 2, 2, 34);
    return [t * dark * (1.02 + warm * 0.08), t * dark, t * dark * (0.96 - warm * 0.06), h];
  }, 6, null, { rough: [0.66, -0.34, -0.08], ao: 0.95 }); // worn faces polish, cracks stay gritty
}

function snow(N) {
  return build(N, (u, v) => {
    const n = tfbm(u, v, 6, 5, 41);
    const sparkle = hash(Math.floor(u * N), Math.floor(v * N), 42) > 0.996 ? 0.08 : 0;
    const t = 0.88 + n * 0.1 + sparkle;
    return [t * 0.95, t * 0.97, t * 1.0, n];
  }, 2, null, { rough: [0.88, -0.10, -0.05], ao: 0.25 }); // packed snow scints, sparkles reflect
}

function bark(N) {
  return build(N, (u, v) => {
    // stretched noise -> vertical fibres; wrapped worley -> plates
    const fib = tfbm(u * 1, v, 24, 3, 51);
    const fib2 = tfbm(u, v * 0.25 + fib * 0.1, 16, 3, 52);
    const plates = Math.abs(Math.sin((u * 10 + fib2 * 1.2) * Math.PI));
    const groove = Math.pow(plates, 0.35);
    const n = tfbm(u, v, 4, 4, 53);
    const h = groove * 0.7 + fib * 0.3;
    const t = 0.25 + groove * 0.2 + n * 0.12;
    return [t * 1.05, t * 0.78, t * 0.55, h];
  }, 5, null, { rough: [0.86, -0.20, -0.06], ao: 1.0 }); // furrows shade hard, ridges catch light
}

function leaves(N) {
  return build(N, (u, v) => {
    const n = tfbm(u, v, 6, 4, 61);
    return [0.12 + n * 0.05, 0.22 + n * 0.08, 0.08, n * 0.3];
  }, 4, (rgba, height, N) => {
    const rnd = mulberry32(62);
    for (let s = 0; s < N * N * 0.012; s++) {
      const t = rnd();
      const c = [0.35 + t * 0.35, 0.55 + t * 0.35, 0.22 + t * 0.2];
      stamp(rgba, height, N, rnd() * N, rnd() * N, 3 + rnd() * 3, c, 0.3 + t * 0.5, 1.8, rnd() * Math.PI);
    }
  }, { rough: [0.80, -0.14, -0.06], ao: 0.35 });
}

function pineNeedles(N) {
  return build(N, (u, v) => {
    const n = tfbm(u, v, 6, 4, 71);
    return [0.08 + n * 0.04, 0.16 + n * 0.06, 0.1 + n * 0.03, n * 0.3];
  }, 4, (rgba, height, N) => {
    const rnd = mulberry32(72);
    for (let s = 0; s < N * N * 0.025; s++) {
      const t = rnd();
      const c = [0.25 + t * 0.25, 0.42 + t * 0.3, 0.3 + t * 0.15];
      stamp(rgba, height, N, rnd() * N, rnd() * N, 2.5 + rnd() * 2, c, 0.3 + t * 0.5, 5, Math.PI * 0.5 + (rnd() - 0.5) * 0.8);
    }
  }, { rough: [0.84, -0.12, -0.05], ao: 0.45 }); // needle clusters shade between sprays
}

function water(N) {
  return build(N, (u, v) => {
    const n = tfbm(u, v, 4, 5, 81, 0.55);
    return [n, n, n, n];
  }, 3);
}

function moon(N) {
  const w = makeWorley(6, 91);
  const w2 = makeWorley(15, 92);
  return build(N, (u, v) => {
    const n = tfbm(u, v, 3, 5, 93);
    const [a] = w(u, v);
    const [b] = w2(u, v);
    const crater = 1 - Math.min(1, Math.max(0, 0.3 - a) * 4) * 0.35 - Math.min(1, Math.max(0, 0.2 - b) * 5) * 0.2;
    const t = (0.68 + n * 0.32) * crater;
    return [t, t, t * 1.03, t];
  }, 2);
}

// Undead skin: pallid, mottled, with dark veins and dried-blood patches.
function skin(N) {
  const w = makeWorley(9, 101);
  return build(N, (u, v) => {
    const n = tfbm(u, v, 5, 5, 102);
    const vein = 1 - Math.min(1, Math.abs(tfbm(u, v, 7, 3, 103) - 0.5) * 30);
    const [d1] = w(u, v);
    // sparse, irregular dried-blood stains (not polka dots)
    const blot = Math.min(1, Math.max(0, 0.16 - d1 + (tfbm(u, v, 12, 2, 105) - 0.5) * 0.12) * 7) * (tfbm(u, v, 3, 2, 104) > 0.62 ? 1 : 0);
    let r = 0.62 + n * 0.22, g = 0.66 + n * 0.18, b = 0.55 + n * 0.12;
    r *= 1 - vein * 0.35; g *= 1 - vein * 0.45; b *= 1 - vein * 0.3;
    r = mix(r, 0.35, blot); g = mix(g, 0.07, blot); b = mix(b, 0.06, blot);
    return [r, g, b, n * 0.7 + vein * 0.2];
  }, 3, null, { rough: [0.62, -0.12, -0.16], ao: 0.5 }); // veins rise slick, blotches matte
}

// Grimy fabric weave (tinted per zombie by the material colour).
function cloth(N) {
  return build(N, (u, v) => {
    const weave = (Math.sin(u * N * Math.PI * 0.5) * Math.sin(v * N * Math.PI * 0.5)) * 0.5 + 0.5;
    const dirt = tfbm(u, v, 4, 5, 111);
    const tear = tfbm(u, v, 6, 3, 112) > 0.72 ? 1 : 0;
    const blood = Math.max(0, tfbm(u, v, 3, 4, 113) - 0.62) * 3;
    let t = 0.7 + weave * 0.12 - dirt * 0.35;
    if (tear) t *= 0.35;
    return [t * (1 + blood * 0.5), t * (1 - blood * 0.7), t * (1 - blood * 0.7), weave * 0.4 + (1 - tear) * 0.4];
  }, 2.5, null, { rough: [0.94, -0.10, -0.14], ao: 0.7 }); // weave threads cast into the cloth
}

// Weathered wooden planks.
function planks(N) {
  return build(N, (u, v) => {
    const plank = Math.floor(v * 4), pv = v * 4 - plank;
    const edge = sm(clamp01(Math.min(pv, 1 - pv) * 22));
    const grain = tfbm(u, v * 5, 7, 4, 121);
    const knotX = hash(plank, 0, 41);
    const dx = Math.min(Math.abs(u - knotX), 1 - Math.abs(u - knotX));
    const knot = Math.exp(-dx * dx * 85 - (pv - 0.5) ** 2 * 22);
    const fiber = Math.sin((pv * 29 + grain * 2 + knot * 1.8) * Math.PI * 2) * 0.5 + 0.5;
    const split = Math.pow(fiber, 12);
    const shade = (0.51 + grain * 0.18 + (hash(plank, 0, 122) - 0.5) * 0.20 - split * 0.085 - knot * 0.14);
    const t = shade * (0.30 + edge * 0.70);
    return [t, t * 0.78, t * 0.58, edge * (0.48 + grain * 0.15 - split * 0.13)];
  }, 3.5, null, { rough: [0.80, -0.24, -0.10], ao: 0.9 }); // worn plank faces polish, splits do not
}

function flagstones(N) {
  const cells = makeWorley(5, 260);
  return build(N, (u, v) => {
    const [d1, d2, id] = cells(u, v);
    const grain = tfbm(u, v, 12, 4, 261);
    const joint = sm(clamp01((d2 - d1 + (grain - 0.52) * 0.14 - 0.018) * 18));
    const tone = 0.31 + id * 0.13 + grain * 0.19;
    const damp = tfbm(u, v, 3, 3, 264);
    const t = mix(0.17 + grain * 0.12, tone, joint) * (0.84 + 0.16 * damp);
    return [t * 1.05, t, t * 0.89, 0.08 + joint * (0.48 + grain * 0.18)];
  }, 3, null, { rough: [0.58, -0.38, -0.14], ao: 1.15 }); // joints hold grit and shadow hard
}

// Painted iron: cold-rolled dents and scratches under a coat that has worn
// through to bare metal on the edges. This is the one surface family where a
// metalness map earns its place: paint is an insulator, the scuffed high
// points are conductive, so the metal content follows the height.
function metal(N) {
  return build(N, (u, v) => {
    const n = tfbm(u, v, 5, 5, 141);
    const scratch = Math.pow(sm(clamp01(1 - Math.abs(tfbm(u * 0.35, v * 3.2, 14, 2, 142, 0.62) - 0.5) * 26)), 3);
    const dent = Math.pow(clamp01(tfbm(u, v, 3, 3, 143) - 0.42), 2);
    const h = 0.5 + (n - 0.5) * 0.35 + dent * 0.3 - scratch * 0.45;
    // bare metal where the surface is high (worn edges), paint elsewhere
    const worn = clamp01((h - 0.52) * 3.2 + scratch * 1.4);
    const base = 0.30 + n * 0.10;
    const bare = 0.52 + n * 0.16;
    const t = mix(base, bare, worn);
    return [t * 0.95, t * 0.98, t, h];
  }, 2.2, null, { rough: [0.72, -0.42, -0.10], ao: 0.6 });
}

// Metal content map for the same field: paint reads as an insulator, the scuffed
// high points as conductive. Kept at half resolution like the roughness maps.
function metalnessFrom(height, N, M) {
  const data = new Uint8Array(M * M * 4);
  const step = N / M;
  for (let y = 0; y < M; y++) {
    for (let x = 0; x < M; x++) {
      const h = height[Math.floor(y * step) * N + Math.floor(x * step)];
      const v = (clamp01((h - 0.5) * 2.6 + 0.18) * 255) | 0;
      const p = (y * M + x) * 4;
      data[p] = data[p + 1] = data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  return data;
}

// Generates every texture once; called by World.build().
export function createTextures(renderer) {
  const N = 512;
  const tex = {
    grass: grass(N),
    sand: sand(N),
    rock: rock(N),
    snow: snow(256),
    bark: bark(256),
    leaves: leaves(256),
    pine: pineNeedles(256),
    water: water(256),
    moon: moon(256),
    skin: skin(256),
    cloth: cloth(256),
    planks: planks(512),
    flagstones: flagstones(512)
  };
  // Painted iron for the gate hardware, nails and building metal. Its metalness
  // map is derived from the same height field that drives the normal map, so
  // worn edges go conductive exactly where the geometry says they are worn.
  const ironSet = metal(256);
  const im = 128;
  ironSet.metalnessMap = dataTex(metalnessFrom(ironSet.height, 256, im), im, false);
  tex.metal = ironSet;

  // This three build picks the AO UV set from aoMap.channel, and DataTexture
  // defaults to channel 0, so the maps sample the primary uv like the colour
  // map does - no second UV attribute has to be added to the geometry.
  tex.all = Object.values(tex).flatMap((m) => [m.map, m.normalMap, m.roughnessMap, m.aoMap, m.metalnessMap]);
  tex.setAnisotropy = (a) => {
    const max = renderer.capabilities.getMaxAnisotropy();
    for (const t of tex.all) {
      if (!t) continue;
      t.anisotropy = Math.max(1, Math.min(a, max));
      t.needsUpdate = true;
    }
  };
  tex.setAnisotropy(8);
  return tex;
}
