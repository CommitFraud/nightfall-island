// Small deterministic value-noise used for terrain generation.

function hash2(ix, iy) {
  let h = Math.imul(ix, 374671393) ^ Math.imul(iy, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h >>> 0) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

function valueNoise(x, y) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const v00 = hash2(x0, y0);
  const v10 = hash2(x0 + 1, y0);
  const v01 = hash2(x0, y0 + 1);
  const v11 = hash2(x0 + 1, y0 + 1);
  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return a + (b - a) * fy;
}

// Fractal sum of 4 octaves; output roughly in [0, 1.87].
export function fbm(x, y) {
  let total = 0;
  let amp = 1;
  let freq = 0.02;
  for (let i = 0; i < 4; i++) {
    total += amp * valueNoise(x * freq, y * freq);
    amp *= 0.5;
    freq *= 2.1;
  }
  return total;
}

// Deterministic PRNG so the same seed always builds the same world.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t);
    t = (t + Math.imul(t ^ (t >>> 7), 61)) | 0;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
