// Smooth, sculpted zombie body parts (replacing the old box limbs).
// Every part is a "loft": elliptical rings stacked along an axis with
// rounded end caps and smooth shared normals, plus a little organic noise.
// The head is a sphere sculpted into a skull: sockets, brow, nose, cheeks.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm3 } from './models.js';

// rings: [{ y, rx, rz, cx?, cz? }] from one end to the other.
export function loft(rings, seg = 22, { noise = 0.004, seed = 0, uvV = 3 } = {}) {
  const pos = [];
  const uv = [];
  const idx = [];
  const n = rings.length;
  let vAcc = 0;
  rings.forEach((r, k) => {
    if (k > 0) vAcc += Math.abs(r.y - rings[k - 1].y);
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pos.push((r.cx || 0) + Math.cos(a) * r.rx, r.y, (r.cz || 0) + Math.sin(a) * r.rz);
      uv.push((i / seg) * 2, vAcc * uvV);
    }
  });
  for (let k = 0; k < n - 1; k++) {
    for (let i = 0; i < seg; i++) {
      const a = k * seg + i;
      const b = k * seg + ((i + 1) % seg);
      const c = (k + 1) * seg + i;
      const d = (k + 1) * seg + ((i + 1) % seg);
      idx.push(a, c, b, b, c, d);
    }
  }
  // rounded caps: an inset ring then a pole at each end
  const cap = (k, dir) => {
    const r = rings[k];
    const depth = Math.min(r.rx, r.rz) * 0.55;
    const ring0 = pos.length / 3;
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pos.push((r.cx || 0) + Math.cos(a) * r.rx * 0.72, r.y + dir * depth * 0.55, (r.cz || 0) + Math.sin(a) * r.rz * 0.72);
      uv.push((i / seg) * 2, vAcc * uvV);
    }
    const pole = pos.length / 3;
    pos.push(r.cx || 0, r.y + dir * depth, r.cz || 0);
    uv.push(0.5, vAcc * uvV);
    for (let i = 0; i < seg; i++) {
      const a = k * seg + i;
      const b = k * seg + ((i + 1) % seg);
      const c = ring0 + i;
      const d = ring0 + ((i + 1) % seg);
      if (dir > 0) { idx.push(a, b, c, b, d, c); idx.push(c, d, pole); }
      else { idx.push(a, c, b, b, c, d); idx.push(c, pole, d); }
    }
  };
  const up = rings[n - 1].y > rings[0].y ? 1 : -1;
  cap(0, -up);
  cap(n - 1, up);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  // Orient every triangle outward: compare its normal with the direction
  // from the loft's central axis (clamped to the ends, so caps point along it).
  {
    const P = g.attributes.position;
    const ix = g.index.array;
    const A = new THREE.Vector3((rings[0].cx || 0), rings[0].y, (rings[0].cz || 0));
    const B = new THREE.Vector3((rings[n - 1].cx || 0), rings[n - 1].y, (rings[n - 1].cz || 0));
    const AB = B.clone().sub(A);
    const ab2 = AB.lengthSq();
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const cen = new THREE.Vector3(), nrm = new THREE.Vector3(), q = new THREE.Vector3();
    for (let t = 0; t < ix.length; t += 3) {
      a.fromBufferAttribute(P, ix[t]); b.fromBufferAttribute(P, ix[t + 1]); c.fromBufferAttribute(P, ix[t + 2]);
      cen.copy(a).add(b).add(c).divideScalar(3);
      nrm.copy(b).sub(a).cross(c.clone().sub(a));
      const k = Math.min(1, Math.max(0, cen.clone().sub(A).dot(AB) / ab2));
      q.copy(A).addScaledVector(AB, k);
      if (nrm.dot(cen.clone().sub(q)) < 0) { const tmp = ix[t + 1]; ix[t + 1] = ix[t + 2]; ix[t + 2] = tmp; }
    }
  }
  if (noise > 0) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const nn = (fbm3(x * 14 + seed, y * 14, z * 14 - seed, 2) - 0.5) * 2;
      p.setXYZ(i, x * (1 + nn * noise * 6), y, z * (1 + nn * noise * 6));
    }
  }
  g.computeVertexNormals();
  return g;
}

// Interpolate a radius profile [[t, rx, rz]] into `steps` rings over length.
function limb(profile, length, steps, opts) {
  const rings = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    let j = 1;
    while (j < profile.length - 1 && profile[j][0] < t) j++;
    const [t0, rx0, rz0, cz0 = 0] = profile[j - 1];
    const [t1, rx1, rz1, cz1 = 0] = profile[j];
    const k = Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1)));
    const e = k * k * (3 - 2 * k);
    rings.push({ y: -t * length, rx: rx0 + (rx1 - rx0) * e, rz: rz0 + (rz1 - rz0) * e, cz: cz0 + (cz1 - cz0) * e });
  }
  return loft(rings, 20, opts);
}

export function torsoGeo(bulk = 1, hunch = 1, seed = 0) {
  // From the crotch (y=-0.1) to the base of the neck (y=0.64). Landmarks:
  // pelvis, waist, ribcage, armpits, a square shoulder line, then the
  // trapezius sloping up into the neck. [t, half-width, half-depth, forward]
  const P = [
    [0.0, 0.13, 0.09, 0], [0.08, 0.182, 0.122, 0], [0.22, 0.172, 0.118, 0.004],
    [0.36, 0.148, 0.106 * bulk, 0.012 * bulk + (bulk - 1) * 0.05], [0.52, 0.166, 0.118, 0.01],
    [0.68, 0.186, 0.13, 0.016], [0.8, 0.203, 0.122, 0.01], [0.87, 0.218, 0.104, 0],
    [0.93, 0.16, 0.088, -0.006], [0.97, 0.095, 0.072, -0.004], [1.0, 0.066, 0.062, 0]
  ];
  const rings = [];
  const steps = 22;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    let j = 1;
    while (j < P.length - 1 && P[j][0] < t) j++;
    const [t0, rx0, rz0, f0] = P[j - 1];
    const [t1, rx1, rz1, f1] = P[j];
    const k = Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1)));
    const e = k * k * (3 - 2 * k);
    rings.push({
      y: -0.1 + t * 0.74,
      rx: (rx0 + (rx1 - rx0) * e) * (t > 0.3 && t < 0.5 ? 1 + (bulk - 1) * 0.5 : 1),
      rz: rz0 + (rz1 - rz0) * e,
      // spine curve: hunched upper back pushes the chest and neck forward
      cz: 0.012 + t * t * 0.085 * hunch + (f0 + (f1 - f0) * e)
    });
  }
  const g = loft(rings, 30, { noise: 0.003, seed, uvV: 2.5 });
  // Sculpt: pectoral mass, shoulder blades, a sunken sternum, ribs showing
  // through on gaunt bodies, a spine groove down the back.
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const t = (v.y + 0.1) / 0.74;
    const front = v.z > 0.02;
    const ax = Math.abs(v.x);
    let dz = 0;
    if (front && t > 0.6 && t < 0.86) dz += Math.exp(-Math.pow((ax - 0.085) / 0.05, 2)) * 0.016 * Math.sin((t - 0.6) / 0.26 * Math.PI);
    if (front && ax < 0.025 && t > 0.55 && t < 0.85) dz -= 0.006;
    if (!front && t > 0.66 && t < 0.86) dz -= Math.exp(-Math.pow((ax - 0.08) / 0.04, 2)) * 0.012;
    if (!front && ax < 0.018 && t > 0.25 && t < 0.92) dz += 0.007; // spine groove (back is -z)
    if (front && t > 0.45 && t < 0.66 && bulk < 1.05) dz -= Math.max(0, Math.sin((t - 0.45) * 95)) * 0.004 * (1.6 - bulk); // ribs
    p.setZ(i, v.z + dz);
  }
  g.computeVertexNormals();
  return g;
}
export const thighGeo = () => limb([[0, 0.098, 0.1], [0.25, 0.092, 0.095, 0.006], [0.85, 0.062, 0.066], [1, 0.054, 0.058]], 0.45, 10, { seed: 3 });
export const shinGeo = () => limb([[0, 0.05, 0.055], [0.3, 0.056, 0.062, -0.008], [0.85, 0.038, 0.04], [1, 0.034, 0.036]], 0.44, 10, { seed: 5 });
export const upperArmGeo = () => limb([[0, 0.066, 0.064], [0.18, 0.06, 0.06], [0.5, 0.052, 0.056, 0.004], [1, 0.042, 0.044]], 0.29, 10, { seed: 7 });
export const forearmGeo = () => limb([[0, 0.043, 0.042], [0.25, 0.046, 0.042], [1, 0.031, 0.024]], 0.26, 8, { seed: 9 });
export const neckGeo = () => limb([[0, 0.062, 0.058], [0.5, 0.054, 0.052], [1, 0.05, 0.05]], 0.085, 4, { noise: 0.002 }).translate(0, 0.085, 0);

// --- Torn clothing ----------------------------------------------------------
// A garment is the body part's own surface pushed out along its normals, with
// a per-vertex "aTear" attribute: roughly the distance in metres to the
// nearest torn edge (hem or hole). The cloth shader adds fine ragged noise to
// it and discards where it goes negative, so the skin layer shows through.

export function inflate(geo, d, flare = null) {
  const g = geo.clone();
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const k = d + (flare ? flare(p.getX(i), p.getY(i), p.getZ(i)) : 0);
    p.setXYZ(i, p.getX(i) + n.getX(i) * k, p.getY(i) + n.getY(i) * k, p.getZ(i) + n.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}

// Low-frequency hole field: positive cloth, negative inside a hole.
export function holes(x, y, z, seed, amount) {
  if (amount <= 0) return 1;
  const n = fbm3(x * 14 + seed * 3.7, y * 14 - seed, z * 14 + seed * 1.3, 3);
  // Measured: 95th percentile ~0.69, 97th ~0.72, 99th ~0.76; the field
  // changes ~6 per metre, so * 0.17 gives roughly metres to the hole's edge.
  // amount 0.3 -> ~2% of the cloth is holes, 0.7 -> ~4%.
  return (0.76 - 0.07 * amount - n) * 0.17;
}

// Ragged hem height around a limb/torso: base +- low-frequency tears and a
// few deep rips running up from the edge.
export function hemAt(x, z, base, rag, seed) {
  const a = Math.atan2(x, z);
  let h = base + (fbm3(Math.cos(a) * 1.6 + seed, Math.sin(a) * 1.6, seed * 0.7, 3) - 0.5) * rag * 2.2;
  const rip = Math.pow(Math.max(0, Math.sin(a * 3 + seed * 5.1)), 18);
  return h + rip * rag * 1.6;
}

export function garment(geo, d, tearFn, flare = null) {
  const g = inflate(geo, d, flare);
  const p = g.attributes.position;
  const t = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) t[i] = tearFn(p.getX(i), p.getY(i), p.getZ(i));
  g.setAttribute('aTear', new THREE.BufferAttribute(t, 1));
  return g;
}

// Shader patch for garments: ragged discard, frayed/grimy edges, blood
// soaked into the fabric.
export function makeTorn(mat) {
  mat.side = THREE.DoubleSide;
  // Double-sided materials cast shadows from their front faces too, which
  // self-shadows (acne) the whole garment; cast from back faces like the rest.
  mat.shadowSide = THREE.BackSide;
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aTear;\nvarying float vTear;\nvarying vec3 vTP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTear = aTear;\nvTP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vTear;
varying vec3 vTP;
float tHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float tNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(tHash(i), tHash(i + vec3(1,0,0)), f.x), mix(tHash(i + vec3(0,1,0)), tHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(tHash(i + vec3(0,0,1)), tHash(i + vec3(1,0,1)), f.x), mix(tHash(i + vec3(0,1,1)), tHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
float tr = vTear + (tNoise(vTP * 45.0) - 0.5) * 0.016 + (tNoise(vTP * 140.0) - 0.5) * 0.007;
if (tr < 0.0) discard;
float fray = smoothstep(0.0, 0.012, tr);
diffuseColor.rgb *= mix(0.45, 1.0, fray);
float blood = smoothstep(0.74, 0.86,tNoise(vTP * 8.0 + 3.1) * 0.7 + tNoise(vTP * 31.0) * 0.3);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.45, 0.12, 0.09), blood * 0.85);
float grime = 1.0 - smoothstep(0.0, 0.05, tr);
diffuseColor.rgb *= 1.0 - grime * 0.25;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.45, blood * 0.7);');
  };
  mat.customProgramCacheKey = () => 'zombie-torn-cloth';
  return mat;
}

export function shoeGeo() {
  const g = loft([
    { y: 0.0, rx: 0.04, rz: 0.06, cz: 0.04 }, { y: 0.035, rx: 0.05, rz: 0.12, cz: 0.05 },
    { y: 0.075, rx: 0.042, rz: 0.08, cz: 0.02 }
  ], 18, { noise: 0.002 });
  g.translate(0, -0.075, 0);
  return g;
}

// Clawed hand: palm + four curled fingers + thumb, merged.
export function handGeo() {
  const parts = [limb([[0, 0.035, 0.016], [0.5, 0.044, 0.018], [1, 0.04, 0.015]], 0.085, 4, { noise: 0.002 })];
  const fingerAt = (x, len) => {
    const pts = [new THREE.Vector3(x, -0.085, 0), new THREE.Vector3(x * 1.05, -0.085 - len * 0.45, 0.012),
      new THREE.Vector3(x * 1.1, -0.085 - len * 0.8, 0.035), new THREE.Vector3(x * 1.1, -0.085 - len * 0.95, 0.06)];
    for (let i = 0; i < 3; i++) {
      const a = pts[i], b = pts[i + 1];
      const c = new THREE.CapsuleGeometry(0.0085 - i * 0.0015, a.distanceTo(b), 3, 8);
      c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
      c.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      parts.push(c);
    }
  };
  [[-0.026, 0.06], [-0.009, 0.07], [0.009, 0.068], [0.026, 0.055]].forEach(([x, l]) => fingerAt(x, l));
  const thumb = new THREE.CapsuleGeometry(0.009, 0.045, 3, 8);
  thumb.rotateZ(0.7);
  thumb.rotateX(0.5);
  thumb.translate(-0.042, -0.05, 0.02);
  parts.push(thumb);
  return mergeGeometries(parts.map((g) => { if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return g; }));
}

// Skull-like head: centre at origin, ~0.23 m tall.
export function headGeo(seed = 0, gaunt = 1) {
  const g = new THREE.SphereGeometry(1, 48, 36);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  const bump = (dir, w) => Math.exp(-v.distanceToSquared(dir) / w);
  const eyeL = new THREE.Vector3(-0.36, 0.14, 0.92).normalize();
  const eyeR = new THREE.Vector3(0.36, 0.14, 0.92).normalize();
  const nose = new THREE.Vector3(0, -0.08, 1).normalize();
  const browL = new THREE.Vector3(-0.32, 0.32, 0.9).normalize();
  const browR = new THREE.Vector3(0.32, 0.32, 0.9).normalize();
  const cheekL = new THREE.Vector3(-0.62, -0.08, 0.78).normalize();
  const cheekR = new THREE.Vector3(0.62, -0.08, 0.78).normalize();
  const hollowL = new THREE.Vector3(-0.58, -0.38, 0.72).normalize();
  const hollowR = new THREE.Vector3(0.58, -0.38, 0.72).normalize();
  const earL = new THREE.Vector3(-1, 0.0, -0.05).normalize();
  const earR = new THREE.Vector3(1, 0.0, -0.05).normalize();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let r = 1;
    r -= (bump(eyeL, 0.03) + bump(eyeR, 0.03)) * 0.22;          // eye sockets
    r += (bump(browL, 0.02) + bump(browR, 0.02)) * 0.07;        // brow ridge
    r += bump(nose, 0.012) * 0.2 - bump(nose.clone().setY(-0.22).normalize(), 0.006) * 0.08;
    r += (bump(cheekL, 0.02) + bump(cheekR, 0.02)) * 0.06;      // cheekbones
    r -= (bump(hollowL, 0.03) + bump(hollowR, 0.03)) * 0.09 * gaunt; // sunken cheeks
    r += (bump(earL, 0.008) + bump(earR, 0.008)) * 0.12;        // ears
    r += (fbm3(v.x * 4 + seed, v.y * 4, v.z * 4, 3) - 0.5) * 0.06; // lumps
    const x = v.x * 0.086 * r * (v.y < 0 ? 1 - Math.min(0.3, -v.y * 0.32) : 1);
    let y = v.y * 0.118 * r;
    let z = v.z * 0.1 * r * (v.z < 0 && v.y > -0.2 ? 1.08 : 1);
    if (v.y < -0.3) z += (-v.y - 0.3) * 0.02; // chin forward
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

export function jawGeo() {
  const g = new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
  g.scale(0.066, 0.045, 0.072);
  return g;
}

export function teethGeo() {
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 6 - 0.5) * 1.6;
    const t = new THREE.BoxGeometry(0.009, 0.013 + Math.random() * 0.006, 0.006);
    t.translate(Math.sin(a) * 0.04, 0, Math.cos(a) * 0.04);
    parts.push(t);
  }
  return mergeGeometries(parts);
}
