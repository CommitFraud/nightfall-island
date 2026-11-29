// Procedural 3D models: trees (broadleaf + pine), bushes, rocks, flowers,
// grass blades and coins. Every builder returns plain BufferGeometries so
// the world can draw each variant as a single InstancedMesh.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// --- 3D value noise (deterministic) ---------------------------------------
function hash3(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const sm = (t) => t * t * (3 - 2 * t);
function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = sm(x - xi), fy = sm(y - yi), fz = sm(z - zi);
  const l = (a, b, t) => a + (b - a) * t;
  const c = (i, j, k) => hash3(xi + i, yi + j, zi + k);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), fx), l(c(0, 1, 0), c(1, 1, 0), fx), fy),
    l(l(c(0, 0, 1), c(1, 0, 1), fx), l(c(0, 1, 1), c(1, 1, 1), fx), fy),
    fz
  );
}
export function fbm3(x, y, z, oct = 3) {
  let s = 0, a = 1, n = 0, f = 1;
  for (let i = 0; i < oct; i++) {
    s += noise3(x * f, y * f, z * f) * a;
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / n;
}
const smoothstep = (a, b, x) => sm(Math.min(1, Math.max(0, (x - a) / (b - a))));

// --- helpers ----------------------------------------------------------------
function setColor(geo, fn) {
  const p = geo.attributes.position;
  const col = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const c = fn(v, i);
    col[i * 3] = c[0];
    col[i * 3 + 1] = c[1];
    col[i * 3 + 2] = c[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function sphericalUV(geo, center, repeat = 2) {
  const p = geo.attributes.position;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) - center.x;
    const y = p.getY(i) - center.y;
    const z = p.getZ(i) - center.z;
    const r = Math.hypot(x, y, z) || 1;
    uv[i * 2] = (Math.atan2(z, x) / (Math.PI * 2) + 0.5) * repeat * 2;
    uv[i * 2 + 1] = (Math.acos(Math.max(-1, Math.min(1, y / r))) / Math.PI) * repeat;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// Tapered tube along a smooth curve through `points`, radius interpolated
// from `radii` (same length as points). Used for trunks and branches.
function branchGeo(points, radii, radial = 7, groundAO = true) {
  const curve = new THREE.CatmullRomCurve3(points);
  const segs = Math.max(3, (points.length - 1) * 4);
  const frames = curve.computeFrenetFrames(segs, false);
  const length = curve.getLength();
  const pos = [], nrm = [], uv = [], col = [], idx = [];
  const P = new THREE.Vector3();
  const dir = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, P);
    const fi = t * (radii.length - 1);
    const i0 = Math.min(radii.length - 2, Math.floor(fi));
    const r = THREE.MathUtils.lerp(radii[i0], radii[i0 + 1], fi - i0);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      dir.copy(N).multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
      pos.push(P.x + dir.x * r, P.y + dir.y * r, P.z + dir.z * r);
      nrm.push(dir.x, dir.y, dir.z);
      uv.push(j / radial, (t * length) / 1.6);
      const ao = groundAO ? 0.55 + 0.45 * smoothstep(-0.2, 1.4, P.y) : 1;
      col.push(ao, ao, ao);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

// Lumpy foliage blob: noise-displaced icosphere with soft "spherified"
// normals (stylised canopy shading) and darker undersides.
function blobGeo(center, radius, seed, canopyCenter, detail = 2) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = fbm3(v.x * 1.7 + seed, v.y * 1.7, v.z * 1.7 - seed, 3);
    const lump = 0.72 + n * 0.55;
    v.multiplyScalar(radius * lump);
    v.y *= 0.85;
    v.add(center);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  // Blend normals toward the canopy's overall sphere: soft, painterly light.
  const nA = g.attributes.normal;
  const n = new THREE.Vector3();
  const s = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    n.fromBufferAttribute(nA, i);
    s.copy(v).sub(canopyCenter).normalize();
    n.lerp(s, 0.55).normalize();
    nA.setXYZ(i, n.x, n.y, n.z);
  }
  sphericalUV(g, center, 2);
  const span = radius * 1.2;
  setColor(g, (q) => {
    const up = smoothstep(canopyCenter.y - span * 1.6, canopyCenter.y + span, q.y);
    const inner = Math.min(1, q.distanceTo(canopyCenter) / (span * 1.6));
    const ao = 0.45 + 0.55 * up * (0.6 + 0.4 * inner);
    return [ao, ao, ao];
  });
  return g;
}

// --- leaf cards -----------------------------------------------------------
// Quads carrying an alpha-tested leaf-cluster texture, scattered through and
// over each canopy volume. Normals are bent toward "outward from the canopy
// centre" so the whole crown shades softly like a real tree, and vertex
// colours darken the inside and underside (cheap ambient occlusion).
function pushQuad(out, center, nrm, size, rot, canopyCenter, span, stretch = 1) {
  const t = new THREE.Vector3().crossVectors(nrm, Math.abs(nrm.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
  const b = new THREE.Vector3().crossVectors(nrm, t).normalize();
  const c = Math.cos(rot), s = Math.sin(rot);
  const ax = t.clone().multiplyScalar(c).addScaledVector(b, s).multiplyScalar(size * 0.5 * stretch);
  const ay = b.clone().multiplyScalar(c).addScaledVector(t, -s).multiplyScalar(size * 0.5);
  const corners = [
    center.clone().sub(ax).sub(ay), center.clone().add(ax).sub(ay),
    center.clone().add(ax).add(ay), center.clone().sub(ax).add(ay)
  ];
  const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (const k of [0, 1, 2, 0, 2, 3]) {
    const p = corners[k];
    out.pos.push(p.x, p.y, p.z);
    const soft = p.clone().sub(canopyCenter).normalize().multiplyScalar(0.75).add(new THREE.Vector3(0, 0.3, 0)).normalize();
    out.nrm.push(soft.x, soft.y, soft.z);
    out.uv.push(uvs[k][0], uvs[k][1]);
    const up = smoothstep(canopyCenter.y - span, canopyCenter.y + span * 0.8, p.y);
    const depth = Math.min(1, p.distanceTo(canopyCenter) / span);
    const ao = 0.45 + 0.55 * (0.45 + 0.55 * up) * (0.55 + 0.45 * depth);
    out.col.push(ao, ao, ao);
  }
}

function cardsGeometry(out) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
  return g;
}

export function leafCards(specs, canopyCenter, rand, scale = 1) {
  const out = { pos: [], nrm: [], uv: [], col: [] };
  const span = Math.max(...specs.map((s) => s.r)) * 1.5;
  for (const s of specs) {
    const count = Math.round(s.r * s.r * 70 * scale + 8);
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3().randomDirection();
      dir.y *= 0.85;
      // biased toward the shell so the outline reads leafy, some inside for depth
      const d = s.r * (0.55 + 0.5 * Math.pow(rand(), 0.45));
      const c = s.c.clone().addScaledVector(dir, d);
      const outward = c.clone().sub(canopyCenter).normalize();
      const nrm = new THREE.Vector3().randomDirection().lerp(outward, 0.45).normalize();
      pushQuad(out, c, nrm, (0.6 + rand() * 0.45) * Math.max(0.6, scale) * (s.r / 1.2 * 0.4 + 0.6), rand() * Math.PI * 2, canopyCenter, span);
    }
  }
  return cardsGeometry(out);
}

// Pine: each tier is a whorl of drooping branch sprays (two crossed cards
// per branch so they have volume from any angle).
export function pineBranches(tiers, rand) {
  const out = { pos: [], nrm: [], uv: [], col: [] };
  const top = tiers[tiers.length - 1];
  const center = new THREE.Vector3(0, (tiers[0].y + top.y) / 2, 0);
  const span = top.y - tiers[0].y + 2;
  tiers.forEach((t, ti) => {
    const n = Math.max(7, Math.round(t.radius * 7.5));
    const base = rand() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const a = base + (i / n) * Math.PI * 2 + (rand() - 0.5) * 0.4;
      const len = t.radius * (0.85 + rand() * 0.3);
      const droop = 0.25 + rand() * 0.25 + (1 - ti / tiers.length) * 0.15;
      const dir = new THREE.Vector3(Math.cos(a) * Math.cos(droop), -Math.sin(droop), Math.sin(a) * Math.cos(droop));
      const mid = new THREE.Vector3(0, t.y + t.h * 0.35, 0).addScaledVector(dir, len * 0.5);
      // card 1: roughly horizontal spray; card 2: crossed, tilted
      const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      const n1 = new THREE.Vector3().crossVectors(dir, side).normalize();
      if (n1.y < 0) n1.negate();
      const rot = Math.atan2(dir.y, 1) * 0; // cards are built along the branch below
      const w = Math.min(1.1, len * 0.7);
      // build branch-aligned quads by hand
      for (const nrm of [n1, side.clone().lerp(n1, 0.35).normalize()]) {
        const bi = new THREE.Vector3().crossVectors(nrm, dir).normalize();
        const p0 = mid.clone().addScaledVector(dir, -len / 2);
        const p1 = mid.clone().addScaledVector(dir, len / 2);
        const corners = [p0.clone().addScaledVector(bi, -w / 2), p1.clone().addScaledVector(bi, -w / 2),
          p1.clone().addScaledVector(bi, w / 2), p0.clone().addScaledVector(bi, w / 2)];
        const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          const p = corners[k];
          out.pos.push(p.x, p.y, p.z);
          const soft = new THREE.Vector3(p.x, 0.9, p.z).normalize();
          out.nrm.push(soft.x, soft.y, soft.z);
          out.uv.push(uvs[k][0], uvs[k][1]);
          const rim = Math.min(1, Math.hypot(p.x, p.z) / Math.max(0.5, t.radius));
          const ao = (0.4 + 0.6 * rim) * (0.7 + 0.3 * smoothstep(center.y - span / 2, center.y + span / 2, p.y));
          out.col.push(ao, ao, ao);
        }
      }
      void rot;
    }
  });
  return cardsGeometry(out);
}

// Alpha textures for the cards, painted on a canvas.
let FOLIAGE_TEX = null;
export function foliageTextures() {
  if (FOLIAGE_TEX) return FOLIAGE_TEX;
  const rnd = (() => { let s = 1234567; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) + 12345 >>> 0) / 4294967296); })();
  // Broadleaf cluster: twigs + ~40 leaves with midribs and colour variety.
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.strokeStyle = 'rgba(70,52,30,1)';
  g.lineWidth = 2.2;
  g.beginPath();
  g.moveTo(128, 250); g.quadraticCurveTo(120, 150, 70, 60);
  g.moveTo(124, 170); g.quadraticCurveTo(160, 120, 200, 70);
  g.stroke();
  for (let i = 0; i < 46; i++) {
    const x = 30 + rnd() * 196, y = 24 + rnd() * 200;
    const ang = rnd() * Math.PI * 2;
    const L = 26 + rnd() * 20, W = 10 + rnd() * 7;
    const h = 80 + rnd() * 40, s = 40 + rnd() * 25, l = 22 + rnd() * 20;
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    const grd = g.createLinearGradient(0, -W, 0, W);
    grd.addColorStop(0, `hsl(${h},${s}%,${l + 8}%)`);
    grd.addColorStop(1, `hsl(${h + 8},${s}%,${l - 6}%)`);
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(-L / 2, 0);
    g.quadraticCurveTo(0, -W, L / 2, 0);
    g.quadraticCurveTo(0, W, -L / 2, 0);
    g.fill();
    g.strokeStyle = `hsla(${h},${s}%,${l + 18}%,0.7)`;
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(-L / 2, 0); g.lineTo(L / 2, 0); g.stroke();
    g.restore();
  }
  const leaf = new THREE.CanvasTexture(c);
  leaf.colorSpace = THREE.SRGBColorSpace;
  leaf.anisotropy = 8;
  // Pine spray: a twig along u with needles fanning out, tapering at the tip.
  const p = document.createElement('canvas');
  p.width = 256; p.height = 128;
  const q = p.getContext('2d');
  q.lineCap = 'round';
  for (let i = 0; i < 700; i++) {
    const t = rnd();
    const x = 6 + t * 244;
    const reach = (1 - t * 0.75) * 54;
    const sideSign = rnd() < 0.5 ? -1 : 1;
    const ang = (0.5 + rnd() * 0.5) * sideSign;
    const len = reach * (0.5 + rnd() * 0.5);
    const l = 14 + rnd() * 16;
    q.strokeStyle = `hsl(${120 + rnd() * 30},${30 + rnd() * 20}%,${l}%)`;
    q.lineWidth = 1.4;
    q.beginPath();
    q.moveTo(x, 64);
    q.lineTo(x + Math.cos(ang) * len * 0.5 + len * 0.3, 64 + Math.sin(ang) * len);
    q.stroke();
  }
  q.strokeStyle = 'rgb(60,44,28)';
  q.lineWidth = 3;
  q.beginPath(); q.moveTo(0, 64); q.lineTo(250, 64); q.stroke();
  const pine = new THREE.CanvasTexture(p);
  pine.colorSpace = THREE.SRGBColorSpace;
  pine.anisotropy = 8;
  FOLIAGE_TEX = { leaf, pine };
  return FOLIAGE_TEX;
}

// --- trees --------------------------------------------------------------
export function makeBroadleaf(rand) {
  const H = 2.0 + rand() * 1.1;
  const leanX = (rand() - 0.5) * 0.5;
  const leanZ = (rand() - 0.5) * 0.5;
  const top = new THREE.Vector3(leanX, H, leanZ);
  const trunks = [
    branchGeo(
      [new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(0, 0.3, 0),
        new THREE.Vector3(leanX * 0.4, H * 0.6, leanZ * 0.4), top],
      [0.42, 0.3, 0.22, 0.18], 9
    )
  ];
  const ends = [];
  // Y / X fork structure (2-4 main limbs) like the original stylised trees.
  const forks = rand() < 0.5 ? 2 : rand() < 0.6 ? 3 : 4;
  const baseYaw = rand() * Math.PI * 2;
  for (let k = 0; k < forks; k++) {
    const yaw = baseYaw + (k / forks) * Math.PI * 2 + (rand() - 0.5) * 0.6;
    const tilt = 0.45 + rand() * 0.4;
    const L = 1.5 + rand() * 0.9;
    const d = new THREE.Vector3(Math.sin(tilt) * Math.sin(yaw), Math.cos(tilt), Math.sin(tilt) * Math.cos(yaw));
    const start = top.clone().addScaledVector(d, -0.15);
    const mid = top.clone().addScaledVector(d, L * 0.5).add(new THREE.Vector3(0, 0.15, 0));
    const end = top.clone().addScaledVector(d, L).add(new THREE.Vector3(0, 0.45, 0));
    trunks.push(branchGeo([start, mid, end], [0.15, 0.1, 0.045], 6, false));
    ends.push(end);
    if (rand() < 0.6) {
      const sy = yaw + (rand() < 0.5 ? 1 : -1) * (0.6 + rand() * 0.5);
      const sd = new THREE.Vector3(Math.sin(sy) * 0.8, 0.7, Math.cos(sy) * 0.8).normalize();
      const sEnd = mid.clone().addScaledVector(sd, 0.9 + rand() * 0.5);
      trunks.push(branchGeo([mid, mid.clone().lerp(sEnd, 0.5), sEnd], [0.07, 0.05, 0.03], 5, false));
      ends.push(sEnd);
    }
  }
  const canopyCenter = new THREE.Vector3();
  ends.forEach((e) => canopyCenter.add(e));
  canopyCenter.divideScalar(ends.length).add(new THREE.Vector3(0, 0.35, 0));

  // Canopy volumes: a dense, shadowy inner mass plus hundreds of alpha-
  // tested leaf cards on and around each volume for a real leafy silhouette.
  const specs = [];
  for (const e of ends) specs.push({ c: e.clone().add(new THREE.Vector3(0, 0.25, 0)), r: 0.95 + rand() * 0.45 });
  specs.push({ c: canopyCenter.clone().add(new THREE.Vector3(0, 0.45, 0)), r: 1.35 + rand() * 0.35 });
  if (rand() < 0.6) {
    specs.push({ c: canopyCenter.clone().add(new THREE.Vector3((rand() - 0.5) * 1.2, 1.1, (rand() - 0.5) * 1.2)), r: 0.9 + rand() * 0.3 });
  }
  const blobs = specs.map((s) => blobGeo(s.c, s.r * 0.72, rand() * 50, canopyCenter));
  return {
    trunk: mergeGeometries(trunks),
    foliage: mergeGeometries(blobs),
    leaves: leafCards(specs, canopyCenter, rand, 1),
    height: canopyCenter.y + 1.6
  };
}

export function makePine(rand) {
  const H = 5.5 + rand() * 2.5;
  const trunk = branchGeo(
    [new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(0, 0.4, 0),
      new THREE.Vector3((rand() - 0.5) * 0.15, H * 0.6, (rand() - 0.5) * 0.15), new THREE.Vector3(0, H, 0)],
    [0.34, 0.24, 0.13, 0.03], 8
  );
  const tiers = 6 + ((rand() * 3) | 0);
  const R = 1.9 + rand() * 0.5;
  const parts = [];
  const tierSpecs = [];
  const axis = new THREE.Vector3();
  for (let i = 0; i < tiers; i++) {
    const f = i / tiers;
    const y = 1.3 + f * (H - 1.3);
    const radius = R * Math.pow(1 - f, 0.85) + 0.35;
    const h = 1.5 + (1 - f) * 0.6;
    tierSpecs.push({ y, radius, h });
    let g = new THREE.ConeGeometry(radius * 0.52, h * 0.8, 14, 3, true);
    g.deleteAttribute('normal');
    g = mergeVertices(g);
    g.translate(0, y + h * 0.5, 0);
    const p = g.attributes.position;
    const seed = rand() * 100;
    const v = new THREE.Vector3();
    for (let k = 0; k < p.count; k++) {
      v.fromBufferAttribute(p, k);
      const rel = 1 - (v.y - y) / h; // 1 at rim, 0 at apex
      const ang = Math.atan2(v.z, v.x);
      const jag = 1 + (noise3(Math.cos(ang) * 2.2 + seed, Math.sin(ang) * 2.2, seed) - 0.5) * 0.55 * rel;
      v.x *= jag;
      v.z *= jag;
      v.y -= rel * rel * 0.45 * jag; // droopy rim
      p.setXYZ(k, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    // Soften normals toward "outward + up" for a fuller look.
    const nA = g.attributes.normal;
    const n = new THREE.Vector3();
    for (let k = 0; k < p.count; k++) {
      v.fromBufferAttribute(p, k);
      n.fromBufferAttribute(nA, k);
      axis.set(v.x, 0.6, v.z).normalize();
      n.lerp(axis, 0.5).normalize();
      nA.setXYZ(k, n.x, n.y, n.z);
    }
    setColor(g, (q) => {
      const rim = Math.min(1, Math.hypot(q.x, q.z) / radius);
      const ao = (0.4 + 0.6 * rim) * (0.75 + 0.25 * f) * (0.9 + 0.1 * smoothstep(y, y + h, q.y));
      return [ao, ao, ao];
    });
    parts.push(g);
  }
  return { trunk, foliage: mergeGeometries(parts), leaves: pineBranches(tierSpecs, rand), height: H + 1 };
}

export function makeBush(rand) {
  const center = new THREE.Vector3(0, 0.45, 0);
  const n = 2 + ((rand() * 3) | 0);
  const specs = [];
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2;
    const d = rand() * 0.5;
    specs.push({ c: new THREE.Vector3(Math.cos(a) * d, 0.35 + rand() * 0.3, Math.sin(a) * d), r: 0.45 + rand() * 0.3 });
  }
  return {
    foliage: mergeGeometries(specs.map((s) => blobGeo(s.c, s.r * 0.75, rand() * 50, center, 1))),
    leaves: leafCards(specs, center, rand, 0.6)
  };
}

// --- rocks ----------------------------------------------------------------
export function makeRock(rand) {
  let g = new THREE.IcosahedronGeometry(1, 4);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  const seed = rand() * 100;
  const sx = 0.8 + rand() * 0.6;
  const sz = 0.8 + rand() * 0.6;
  const sy = 0.55 + rand() * 0.35;
  // A couple of planar "cleavage" cuts give chiselled faces.
  const cuts = [];
  for (let i = 0; i < 4; i++) {
    cuts.push({ n: new THREE.Vector3().randomDirection(), d: 0.72 + rand() * 0.2 });
  }
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = fbm3(v.x * 1.4 + seed, v.y * 1.4, v.z * 1.4, 4);
    v.multiplyScalar(0.8 + n * 0.45);
    for (const c of cuts) {
      const dd = v.dot(c.n);
      if (dd > c.d) v.addScaledVector(c.n, (c.d - dd) * 0.85);
    }
    v.x *= sx;
    v.z *= sz;
    v.y *= sy;
    if (v.y < -0.15) v.y = -0.15 + (v.y + 0.15) * 0.25; // flat-ish base
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  sphericalUV(g, new THREE.Vector3(), 1.5);
  const nA = g.attributes.normal;
  const n = new THREE.Vector3();
  setColor(g, (q, i) => {
    n.fromBufferAttribute(nA, i);
    const moss = smoothstep(0.55, 0.85, n.y) * smoothstep(0.35, 0.6, fbm3(q.x * 2 + seed, q.y * 2, q.z * 2, 2));
    const ao = 0.55 + 0.45 * smoothstep(-0.2, 0.5, q.y);
    return [
      THREE.MathUtils.lerp(1, 0.45, moss) * ao,
      THREE.MathUtils.lerp(1, 0.62, moss) * ao,
      THREE.MathUtils.lerp(1, 0.3, moss) * ao
    ];
  });
  return g;
}

// --- ground cover ---------------------------------------------------------
export function makeGrassBlade(height = 0.6) {
  const segs = 4;
  const pos = [], col = [], nrm = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = 0.032 * (1 - t * 0.9);
    const bend = t * t * 0.18; // natural forward curve
    pos.push(-w, t * height, bend, w, t * height, bend);
    // Linear-space colours chosen to match the terrain's grass texture.
    const c0 = [0.035, 0.08, 0.015];
    const c1 = [0.2, 0.34, 0.07];
    const c = c0.map((a, k) => a + (c1[k] - a) * Math.pow(t, 0.8));
    col.push(...c, ...c);
    // Mostly-up normals: blades shade like the ground they grow from.
    nrm.push(0, 1, 0.25, 0, 1, 0.25);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

export function makeFlower() {
  const stem = new THREE.CylinderGeometry(0.008, 0.012, 0.32, 4, 1, true);
  stem.translate(0, 0.16, 0);
  setColor(stem, () => [0.18, 0.38, 0.12]);
  const petals = [];
  for (let i = 0; i < 5; i++) {
    const pg = new THREE.CircleGeometry(0.045, 6);
    pg.scale(1, 0.55, 1);
    pg.translate(0, 0.05, 0);
    pg.rotateX(-Math.PI / 2 + 0.35);
    pg.rotateY((i / 5) * Math.PI * 2);
    pg.translate(0, 0.33, 0);
    petals.push(pg);
  }
  const head = mergeGeometries(petals.map((p) => { p.deleteAttribute('uv'); return p; }));
  setColor(head, () => [1, 1, 1]);
  const center = new THREE.SphereGeometry(0.022, 6, 4);
  center.deleteAttribute('uv');
  center.translate(0, 0.335, 0);
  setColor(center, () => [1.0, 0.82, 0.25]);
  stem.deleteAttribute('uv');
  return {
    stem,
    head: mergeGeometries([head, center].map((g) => (g.index ? g.toNonIndexed() : g)))
  };
}

// --- coin -------------------------------------------------------------------
export function makeCoin() {
  const R = 0.36;
  const T = 0.045;
  const profile = [
    [0, T * 0.55], [R * 0.78, T * 0.55], [R * 0.84, T], [R * 0.97, T],
    [R, T * 0.6], [R, -T * 0.6], [R * 0.97, -T], [R * 0.84, -T], [R * 0.78, -T * 0.55], [0, -T * 0.55]
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const body = new THREE.LatheGeometry(profile.reverse(), 40);
  body.deleteAttribute('uv');
  // Embossed star on both faces.
  const star = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? R * 0.55 : R * 0.23;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) star.moveTo(x, y); else star.lineTo(x, y);
  }
  const sg = new THREE.ExtrudeGeometry(star, {
    depth: 0.02, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2
  });
  sg.deleteAttribute('uv');
  const front = sg.clone().rotateX(-Math.PI / 2).translate(0, T * 0.55 - 0.012, 0);
  const back = sg.clone().rotateX(Math.PI / 2).translate(0, -T * 0.55 + 0.012, 0);
  const g = mergeGeometries([body, front, back].map((x) => (x.index ? x.toNonIndexed() : x)));
  g.rotateX(Math.PI / 2); // faces point along ±Z: the coin stands upright
  return g;
}
