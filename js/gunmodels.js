// High-detail procedural weapon models + first-person gloved hands and arms.
// Guns are built from bevelled side profiles (extrusions), lathed barrels,
// rounded boxes and rails, with a worn-metal / stippled-polymer / walnut /
// ripstop material kit. Static parts are merged per material afterwards so
// each gun is only a handful of draw calls; moving parts (slide, bolt, pump,
// magazine, hands) stay separate so they can be animated.
import * as THREE from 'three';
import { RoundedBoxGeometry } from './three-RoundedBoxGeometry.js';
import { mergeGeometries } from './three-BufferGeometryUtils.js';
import { tfbm, makeWorley, hash, heightToNormals, dataTex } from './textures.js';

// --- texture kit ---------------------------------------------------------------
// withMetal adds a fourth channel to fn's return: how conductive the surface
// is, so a parkerized or blued finish can show bare metal exactly where the
// wear map says the coating is thin.
function makeSet(N, fn, normalStrength, withMetal = false) {
  const rgba = new Uint8Array(N * N * 4);
  const rough = new Uint8Array(N * N * 4);
  const metal = withMetal ? new Uint8Array(N * N * 4) : null;
  const height = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const out = fn(x / N, y / N, x, y);
      const [c, h, r] = out;
      const i = (y * N + x) * 4;
      rgba[i] = Math.min(255, c[0] * 255);
      rgba[i + 1] = Math.min(255, c[1] * 255);
      rgba[i + 2] = Math.min(255, c[2] * 255);
      rgba[i + 3] = 255;
      const rv = Math.max(0, Math.min(255, r * 255));
      rough[i] = rough[i + 1] = rough[i + 2] = rv;
      rough[i + 3] = 255;
      if (metal) {
        const mv = Math.max(0, Math.min(255, out[3] * 255));
        metal[i] = metal[i + 1] = metal[i + 2] = mv;
        metal[i + 3] = 255;
      }
      height[y * N + x] = h;
    }
  }
  const out = {
    map: dataTex(rgba, N, true),
    normalMap: dataTex(heightToNormals(height, N, normalStrength), N, false),
    roughnessMap: dataTex(rough, N, false)
  };
  if (metal) out.metalnessMap = dataTex(metal, N, false);
  return out;
}

let TEX = null;
function gunTextures() {
  if (TEX) return TEX;
  const N = 256;
  // Worn metal: fine brushing, scattered scratches (shinier), slight mottling.
  const scratch = new Float32Array(N * N);
  const r = (s) => hash(s, 7, 3);
  for (let s = 0; s < 70; s++) {
    let x = r(s) * N, y = r(s + 999) * N;
    const a = r(s + 555) * Math.PI;
    const len = 8 + r(s + 77) * 50;
    for (let t = 0; t < len; t++) {
      const xi = ((Math.round(x) % N) + N) % N, yi = ((Math.round(y) % N) + N) % N;
      scratch[yi * N + xi] = 1;
      x += Math.cos(a); y += Math.sin(a);
    }
  }
  const metal = makeSet(N, (u, v, x, y) => {
    const n = tfbm(u, v, 6, 4, 201);
    const brush = hash(0, y, 202) * 0.5 + hash(1, y >> 1, 203) * 0.5;
    const sc = scratch[y * N + x];
    const c = 0.82 + n * 0.16 + brush * 0.05 + sc * 0.25;
    // Coating reads as an insulator where it is intact; the brushed high
    // points and the scratches are worn through to the steel beneath.
    const worn = Math.max(0, Math.min(1, sc * 1.2 + (brush - 0.4) * 0.9 + (n - 0.5) * 0.5 + 0.25));
    return [[c, c, c * 1.02], brush * 0.35 + n * 0.3 - sc * 0.5,
      0.42 + n * 0.18 - sc * 0.25 - brush * 0.05, worn];
  }, 1.2, true);
  // Stippled polymer: dense little bumps.
  const w = makeWorley(28, 210);
  const stipple = makeSet(N, (u, v) => {
    const [d1] = w(u, v);
    const bump = Math.max(0, 1 - d1 * 2.6);
    const n = tfbm(u, v, 5, 3, 211);
    const c = 0.9 + n * 0.1 - bump * 0.05;
    return [[c, c, c], bump * 0.8 + n * 0.1, 0.7 + bump * 0.12 + n * 0.1];
  }, 3);
  // Walnut: grain lines + pores.
  const wood = makeSet(N, (u, v) => {
    const warp = tfbm(u, v, 3, 3, 221) * 0.6;
    const g = Math.sin((v * 46 + warp * 9) * Math.PI) * 0.5 + 0.5;
    const fine = tfbm(u, v, 32, 2, 222);
    const pore = hash(Math.floor(u * N / 2), Math.floor(v * N * 2), 223) > 0.93 ? 1 : 0;
    const t = 0.32 + g * 0.16 + fine * 0.08 - pore * 0.08;
    return [[t * 0.98, t * 0.62, t * 0.4], g * 0.25 + fine * 0.2 - pore * 0.3, 0.45 + fine * 0.15 + pore * 0.2];
  }, 2.2);
  // Ripstop fabric: faint grid of heavier threads over a fine weave.
  const fabric = makeSet(N, (u, v, x, y) => {
    const weave = (Math.sin(x * Math.PI * 0.9) * Math.sin(y * Math.PI * 0.9)) * 0.5 + 0.5;
    const grid = (x % 12 === 0 || y % 12 === 0) ? 1 : 0;
    const n = tfbm(u, v, 4, 4, 231);
    const c = 0.8 + weave * 0.06 + grid * 0.03 + n * 0.14;
    return [[c, c, c], weave * 0.35 + grid * 0.25 + n * 0.2, 0.92 - grid * 0.04];
  }, 1.8);
  // Glove leather/synthetic: soft mottling and fine creases.
  const leather = makeSet(N, (u, v) => {
    const n = tfbm(u, v, 8, 5, 241);
    const crease = 1 - Math.min(1, Math.abs(tfbm(u, v, 5, 3, 242) - 0.5) * 18);
    const c = 0.82 + n * 0.18 - crease * 0.08;
    return [[c, c, c], n * 0.5 - crease * 0.35, 0.62 + n * 0.2 + crease * 0.1];
  }, 2.2);
  // Combat-shirt camouflage: layered blob pattern (tan / khaki / green /
  // brown / dark) printed on ripstop, with a little wear and grime.
  const camo = makeSet(N, (u, v, x, y) => {
    const warp = tfbm(u, v, 4, 2, 250) * 0.18;
    const n1 = tfbm(u + warp, v, 3, 4, 251);
    const n2 = tfbm(u, v + warp, 4, 4, 252);
    const n3 = tfbm(u - warp, v, 6, 3, 253);
    const n4 = tfbm(u, v - warp, 9, 3, 254);
    let c = [0.64, 0.58, 0.44];
    if (n1 > 0.54) c = [0.5, 0.49, 0.35];
    if (n2 > 0.58) c = [0.37, 0.39, 0.25];
    if (n3 > 0.62) c = [0.45, 0.35, 0.24];
    if (n4 > 0.68) c = [0.22, 0.21, 0.16];
    const weave = (Math.sin(x * Math.PI * 0.9) * Math.sin(y * Math.PI * 0.9)) * 0.5 + 0.5;
    const grid = (x % 16 === 0 || y % 16 === 0) ? 1 : 0;
    const grime = tfbm(u, v, 2, 3, 255);
    const k = (0.9 + weave * 0.08 - grid * 0.04) * (0.85 + grime * 0.2);
    return [[c[0] * k, c[1] * k, c[2] * k], weave * 0.35 + grid * 0.3, 0.88 + grid * 0.04];
  }, 2.2);
  TEX = { metal, stipple, wood, fabric, leather, camo };
  return TEX;
}

let MATS = null;
export function gunMaterials() {
  if (MATS) return MATS;
  const T = gunTextures();
  // The metal set carries a metalness map; other sets do not, and three warns
  // on an undefined material parameter, so the spread is built per set.
  const maps = (t, ns) => t ? {
    map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap,
    normalScale: new THREE.Vector2(ns, ns),
    ...(t.metalnessMap ? { metalnessMap: t.metalnessMap } : {})
  } : {};
  const std = (o, t, ns = 0.5) => new THREE.MeshStandardMaterial({ ...o, ...maps(t, ns) });
  const phys = (o, t, ns = 0.5) => new THREE.MeshPhysicalMaterial({ ...o, ...maps(t, ns) });
  MATS = {
    black: std({ color: 0x2c2c2d, metalness: 0.8, roughness: 1, envMapIntensity: 0.75 }, T.metal, 0.35),
    parker: std({ color: 0x353536, metalness: 0.5, roughness: 1, envMapIntensity: 0.7 }, T.metal, 0.5),
    steel: std({ color: 0xa4a9ae, metalness: 1, roughness: 0.65, envMapIntensity: 1.4 }, T.metal, 0.3),
    brass: std({ color: 0xd8ae52, metalness: 1, roughness: 0.6, envMapIntensity: 1.4 }, T.metal, 0.2),
    poly: phys({ color: 0x232421, metalness: 0, roughness: 1, clearcoat: 0.08, clearcoatRoughness: 0.6 }, T.stipple, 0.25),
    polyGrip: phys({ color: 0x232421, metalness: 0, roughness: 1 }, T.stipple, 0.9),
    tan: phys({ color: 0xa48d64, metalness: 0, roughness: 1, clearcoat: 0.05 }, T.stipple, 0.3),
    tanGrip: phys({ color: 0xa48d64, metalness: 0, roughness: 1 }, T.stipple, 0.9),
    olive: phys({ color: 0x55593d, metalness: 0, roughness: 1 }, T.stipple, 0.3),
    wood: phys({ color: 0xd39a68, metalness: 0, roughness: 1, clearcoat: 0.35, clearcoatRoughness: 0.35, envMapIntensity: 0.45 }, T.wood, 0.4),
    rubber: std({ color: 0x161616, metalness: 0, roughness: 1 }, T.stipple, 0.6),
    inset: new THREE.MeshStandardMaterial({ color: 0x08080a, metalness: 0.3, roughness: 0.8 }),
    white: phys({ color: 0xe9ebe6, metalness: 0, roughness: 0.55, clearcoat: 1, clearcoatRoughness: 0.12 }, T.stipple, 0.05),
    pouch: std({ color: 0x5a5f42, metalness: 0, roughness: 1 }, T.fabric, 0.8),
    shell: phys({ color: 0xa82a1e, metalness: 0, roughness: 0.45, clearcoat: 0.4 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x203a3a, metalness: 0.2, roughness: 0.04, transparent: true, opacity: 0.22, depthWrite: false, envMapIntensity: 2.5
    }),
    lens: new THREE.MeshPhysicalMaterial({
      color: 0x9a8cc8, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.12, depthWrite: false, envMapIntensity: 1.2
    }),
    red: new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 0.5, 0.35) }),
    tritium: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.8, 4, 1.1) }),
    plasma: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 3.4, 1.3) }),
    glove: std({ color: 0x3a3630, metalness: 0, roughness: 1 }, T.leather, 0.6),
    gloveArmor: phys({ color: 0x2a2826, metalness: 0, roughness: 1, clearcoat: 0.2 }, T.stipple, 0.5),
    sleeve: std({ color: 0xffffff, metalness: 0, roughness: 1 }, T.camo, 0.9),
    pad: phys({ color: 0x34362b, metalness: 0, roughness: 0.75, clearcoat: 0.15 }, T.stipple, 0.5),
    velcro: std({ color: 0x4a4a36, metalness: 0, roughness: 1 }, T.fabric, 1.4),
    strap: std({ color: 0x1a1a1a, metalness: 0, roughness: 0.9 }, T.fabric, 0.6),
    watchFace: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.25, 0.12) })
  };
  return MATS;
}

// --- forged (upgraded) finish ---------------------------------------------------------
// Dark anodised metal shot through with glowing violet veins that pulse.
let FORGED = null;
function veinTexture() {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, N, N);
  let seed = 42;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  g.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    let x = r() * N, y = r() * N, a = r() * Math.PI * 2;
    const w = 0.8 + r() * 1.8;
    const pts = [[x, y]];
    for (let k = 0; k < 9; k++) {
      a += (r() - 0.5) * 1.5;
      x += Math.cos(a) * 11;
      y += Math.sin(a) * 11;
      pts.push([x, y]);
    }
    // draw wrapped copies so the texture tiles
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      g.strokeStyle = `rgba(255,255,255,${0.5 + r() * 0.5})`;
      g.lineWidth = w;
      g.beginPath();
      pts.forEach(([px, py], j) => (j ? g.lineTo(px + ox, py + oy) : g.moveTo(px + ox, py + oy)));
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.5, 0.5);
  return t;
}

function forgedMaterials(M) {
  if (FORGED) return FORGED;
  const veins = veinTexture();
  const mk = (color, metalness, roughness, glow) => {
    const m = new THREE.MeshPhysicalMaterial({
      color, metalness, roughness, clearcoat: 0.6, clearcoatRoughness: 0.2,
      emissive: new THREE.Color(0.55, 0.12, 1), emissiveMap: veins, emissiveIntensity: glow, envMapIntensity: 1.3
    });
    m.userData.glow = glow;
    return m;
  };
  const metal = mk(0x24182f, 0.85, 0.32, 3.2);
  const furniture = mk(0x3b1f52, 0.4, 0.4, 2.2);
  const trim = mk(0xd9b26a, 1, 0.25, 0.8);
  FORGED = new Map([
    [M.black, metal], [M.parker, metal], [M.poly, furniture], [M.tan, furniture],
    [M.olive, furniture], [M.wood, furniture], [M.white, furniture], [M.steel, trim]
  ]);
  return FORGED;
}

export function pulseForged(t) {
  if (!FORGED) return;
  const k = 0.75 + Math.sin(t * 3.2) * 0.25;
  for (const m of new Set(FORGED.values())) m.emissiveIntensity = m.userData.glow * k;
}

// --- geometry kit -------------------------------------------------------------------
const UV_SCALE = 1 / 0.07; // one texture tile per 7 cm

// Box-projected UVs from the dominant normal: consistent texel density on
// every part regardless of how it was generated.
function boxUV(g) {
  if (!g.attributes.normal) g.computeVertexNormals();
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ax >= ay && ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else if (ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u * UV_SCALE;
    uv[i * 2 + 1] = v * UV_SCALE;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

function prep(g) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  g.clearGroups();
  return boxUV(g);
}

function add(parent, geo, mat, pos = [0, 0, 0], rot = [0, 0, 0], scale = null) {
  const m = new THREE.Mesh(prep(geo), mat);
  m.position.set(...pos);
  m.rotation.set(...rot);
  if (scale) m.scale.set(...scale);
  parent.add(m);
  return m;
}

const rbox = (w, h, d, r = 0.002) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, Math.min(w, h, d) * 0.45));

// Side profile [[z, y], ...] extruded across X (centred), with bevelled edges.
function side(pts, width, bevel = 0.0015, holes = []) {
  const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([z, y]) => new THREE.Vector2(z, y))));
  const depth = Math.max(0.0005, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(s, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 10
  });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2);
  return g;
}

// Lathe [[radius, t], ...] around the Z axis, t increasing forward (-Z).
function lathe(pts, seg = 28) {
  const g = new THREE.LatheGeometry(pts.map(([r, t]) => new THREE.Vector2(r, t)), seg);
  g.rotateX(-Math.PI / 2);
  return g;
}

// Hollow tube helper (outer/inner radius) along -Z.
const tube = (ro, ri, len, seg = 28) => lathe([[ri, 0], [ro, 0], [ro, len], [ri, len], [ri, 0]], seg);

// Cylinder along Z.
function zcyl(r, len, seg = 20, r2 = r) {
  const g = new THREE.CylinderGeometry(r2, r, len, seg);
  g.rotateX(-Math.PI / 2);
  return g;
}

// Picatinny-style rail: base plus raised cross-slot teeth.
function rail(len, width = 0.021) {
  const parts = [prep(rbox(width, 0.005, len, 0.0012))];
  const n = Math.floor(len / 0.01);
  for (let i = 0; i < n; i++) {
    const g = rbox(width + 0.002, 0.0035, 0.0052, 0.0008);
    g.translate(0, 0.0038, -len / 2 + 0.005 + i * 0.01);
    parts.push(prep(g));
  }
  return mergeGeometries(parts);
}

function torus(r, t, arc = Math.PI * 2, seg = 24) {
  return new THREE.TorusGeometry(r, t, 8, seg, arc);
}

function triggerAndGuard(g, M, zFront, zBack, yTop, yBot, mat) {
  add(g, side([[zBack, yTop], [zFront, yTop], [zFront - 0.006, yTop - 0.008], [zFront, yBot], [zBack - 0.004, yBot], [zBack + 0.006, yBot + 0.012]],
    0.012, 0.0015, [[[zBack - 0.006, yTop - 0.004], [zFront + 0.006, yTop - 0.004], [zFront + 0.004, yBot + 0.006], [zBack - 0.004, yBot + 0.006]]]), mat);
  const tz = (zFront + zBack) / 2 + 0.004;
  add(g, side([[tz + 0.003, yTop - 0.002], [tz - 0.002, yTop - 0.012], [tz + 0.002, yTop - 0.022], [tz + 0.006, yTop - 0.012], [tz + 0.007, yTop - 0.002]], 0.006, 0.001), M.steel);
  return tz;
}

// --- hands & arms ---------------------------------------------------------------------
function capsuleBetween(parent, a, b, r, mat) {
  const len = a.distanceTo(b);
  const g = new THREE.CapsuleGeometry(r, Math.max(0.001, len), 4, 10);
  const m = add(parent, g, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

function finger(parent, pts, r, mat) {
  const v = pts.map((p) => new THREE.Vector3(...p));
  for (let i = 0; i < v.length - 1; i++) capsuleBetween(parent, v[i], v[i + 1], r * (1 - i * 0.08), mat);
}

// A hand wrapped around a pistol grip. Frame: origin at the top-centre of the
// grip, grip axis down -Y, gun forward -Z, palm on the +X side.
function gripHand({ gw = 0.015, gd = 0.023, trigger = true } = {}) {
  const M = gunMaterials();
  const h = new THREE.Group();
  // back of hand / palm
  add(h, rbox(0.022, 0.078, 0.06, 0.009), M.glove, [gw + 0.01, -0.032, gd * 0.25]);
  add(h, rbox(0.006, 0.045, 0.042, 0.003), M.gloveArmor, [gw + 0.023, -0.026, gd * 0.15]);
  // fingers wrap the front of the grip from right to left
  const ys = trigger ? [-0.016, -0.036, -0.055] : [0.0, -0.018, -0.036, -0.055];
  ys.forEach((y, i) => {
    const r = 0.0086 - i * 0.0005;
    finger(h, [[gw + 0.012, y, -gd * 0.1], [gw * 0.7, y, -gd - 0.008], [-gw * 0.55, y - 0.002, -gd - 0.008], [-gw - 0.006, y - 0.004, -gd * 0.2]], r, M.glove);
  });
  if (trigger) {
    // index finger along the frame, tip on the trigger
    finger(h, [[gw + 0.012, 0.006, -gd * 0.05], [gw + 0.006, 0.008, -gd - 0.012], [0.006, 0.0, -gd - 0.03]], 0.0088, M.glove);
  }
  // thumb over the left side, high
  finger(h, [[gw + 0.008, 0.004, gd + 0.006], [-gw * 0.3, 0.012, gd * 0.6], [-gw - 0.007, 0.006, -gd * 0.15], [-gw - 0.006, 0.0, -gd * 0.75]], 0.0098, M.glove);
  cuff(h, new THREE.Vector3(gw + 0.01, -0.06, gd + 0.045), 0.029);
  return h;
}

// Support hand cupping a round handguard of radius R (axis along Z).
function underHand(R) {
  const M = gunMaterials();
  const h = new THREE.Group();
  add(h, rbox(0.06, 0.024, 0.078, 0.01), M.glove, [-0.004, -R - 0.014, 0.004]);
  [-0.028, -0.009, 0.01, 0.028].forEach((z, i) => {
    const r = 0.009 - Math.abs(i - 1.2) * 0.0004;
    finger(h, [[-0.022, -R - 0.012, z], [-R - 0.009, -R * 0.45, z], [-R - 0.01, R * 0.3, z - 0.002], [-R * 0.55, R * 0.8 + 0.005, z - 0.004]], r, M.glove);
  });
  finger(h, [[0.024, -R - 0.01, 0.026], [R + 0.009, -R * 0.35, 0.01], [R + 0.01, R * 0.35, -0.012]], 0.0098, M.glove);
  add(h, rbox(0.04, 0.008, 0.05, 0.003), M.gloveArmor, [-0.01, -R - 0.028, 0.0]);
  cuff(h, new THREE.Vector3(-0.01, -R - 0.03, 0.05), 0.03);
  return h;
}

// Glove cuff with a velcro strap, pivoting at the wrist; updateArms() aims
// it along the forearm every frame so it never faces the camera end-on.
function cuff(h, wrist, r) {
  const M = gunMaterials();
  const c = keep(new THREE.Group());
  c.position.copy(wrist);
  add(c, zcyl(r, 0.05, 18), M.glove, [0, 0, 0.012]);
  add(c, rbox(r * 0.9, 0.007, 0.034, 0.003), M.strap, [0, r + 0.001, 0.014]);
  h.add(c);
  h.userData.wrist = wrist.clone();
  h.userData.cuff = c;
}

function watch(hand) {
  const M = gunMaterials();
  const w = new THREE.Group();
  add(w, zcyl(0.037, 0.016, 20), M.strap);
  const face = add(w, new THREE.CylinderGeometry(0.012, 0.012, 0.006, 20), M.black, [0, 0.036, 0]);
  add(w, new THREE.CylinderGeometry(0.0105, 0.0105, 0.0008, 20), M.watchFace, [0, 0.0394, 0]);
  add(w, rbox(0.0012, 0.0005, 0.008, 0.0002), M.tritium, [0, 0.0402, -0.003]);
  add(w, rbox(0.006, 0.0005, 0.0012, 0.0002), M.tritium, [0.002, 0.0402, 0.001]);
  face.userData.noMerge = false;
  w.position.set(0, 0, 0.045);
  w.rotation.z = Math.PI * 0.5; // face on the outside of the wrist
  w.scale.setScalar(0.85);
  hand.userData.cuff.add(w);
}

// A shaped sleeve segment of unit length along +Y (y = -0.5 .. 0.5), radius
// following `profile` [[t, r]...] (t = 0 at the near end), with fabric folds:
// lengthwise creases plus bunched rings where `bunch` is high.
function sleeveGeo(profile, bunch = () => 0, uvRepeat = [3, 4]) {
  const pts = [];
  const S = 24;
  for (let i = 0; i <= S; i++) {
    const t = i / S;
    let j = 1;
    while (j < profile.length - 1 && profile[j][0] < t) j++;
    const [t0, r0] = profile[j - 1];
    const [t1, r1] = profile[j];
    const k = Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1)));
    pts.push(new THREE.Vector2(r0 + (r1 - r0) * (k * k * (3 - 2 * k)), t - 0.5));
  }
  const g = new THREE.LatheGeometry(pts, 28);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = y + 0.5;
    const a = Math.atan2(z, x);
    const crease = Math.sin(a * 3 + t * 9) * 0.035 + Math.sin(a * 7 - t * 15) * 0.015;
    const ring = Math.sin(t * 46 + Math.sin(a * 2) * 1.5) * 0.05 * bunch(t);
    const s = 1 + crease + ring;
    p.setXYZ(i, x * s, y, z * s);
  }
  g.computeVertexNormals();
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uvRepeat[0], uv.getY(i) * uvRepeat[1]);
  return g;
}

// Forearm, elbow (with pad), upper arm — re-aimed every frame from the
// glove cuff to a fixed elbow and shoulder.
function makeArm(gun, hand, elbow, shoulder) {
  const M = gunMaterials();
  const mesh = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.userData.noMerge = true; gun.add(m); return m; };
  // forearm: loose bunched fabric at the wrist, muscle bulk toward the elbow
  const fore = mesh(sleeveGeo(
    [[0, 0.037], [0.12, 0.041], [0.35, 0.044], [0.65, 0.047], [0.9, 0.046], [1, 0.045]],
    (t) => Math.max(0, 1 - t / 0.4)
  ), M.sleeve);
  // upper arm: biceps / shoulder
  const upper = mesh(sleeveGeo(
    [[0, 0.046], [0.25, 0.051], [0.6, 0.056], [1, 0.062]],
    (t) => Math.max(0, 1 - t / 0.2) * 0.6, [3.5, 5]
  ), M.sleeve);
  const joint = mesh(new THREE.SphereGeometry(0.047, 20, 14), M.sleeve);
  // cuff band of the sleeve, sitting over the glove gauntlet, with a velcro tab
  const cuff = mesh(sleeveGeo([[0, 0.039], [0.5, 0.043], [1, 0.04]], () => 0.4, [3, 1]), M.sleeve);
  const tab = new THREE.Mesh(prep(rbox(0.018, 0.03, 0.006, 0.002)), M.velcro);
  tab.position.set(0, 0, 0.042);
  cuff.add(tab);
  // elbow pad: rubber dome on the outside of the bend + strap
  const pad = mesh(new THREE.SphereGeometry(0.05, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), M.pad);
  pad.scale.set(1, 0.5, 1.15);
  const strap = mesh(new THREE.TorusGeometry(0.047, 0.006, 8, 24), M.strap);
  return {
    hand, elbow: new THREE.Vector3(...elbow), shoulder: new THREE.Vector3(...shoulder),
    fore, upper, joint, cuff, pad, strap
  };
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _z = new THREE.Vector3(0, 0, 1);
export function updateArms(model) {
  const g = model.group;
  g.updateMatrixWorld(true);
  const inv = g.matrixWorld.clone().invert();
  for (const arm of model.arms) {
    _a.copy(arm.hand.userData.wrist).applyMatrix4(arm.hand.matrixWorld).applyMatrix4(inv);
    _b.copy(arm.elbow);
    const dir = _b.clone().sub(_a);
    const len = dir.length();
    dir.normalize();
    // sleeve starts a little up the forearm from the glove cuff
    const start = _a.clone().addScaledVector(dir, 0.035);
    arm.fore.position.copy(start).addScaledVector(dir, (len - 0.035) / 2);
    arm.fore.scale.set(1, len - 0.035, 1);
    arm.fore.quaternion.setFromUnitVectors(_up, dir);
    // aim the glove cuff down the forearm (in the hand's own space; the
    // transform also handles the mirrored left hand)
    const cf = arm.hand.userData.cuff;
    if (cf) {
      const toHand = arm.hand.matrixWorld.clone().invert().multiply(g.matrixWorld);
      cf.quaternion.setFromUnitVectors(_z, dir.clone().transformDirection(toHand));
    }
    // sleeve cuff band just past the glove
    arm.cuff.position.copy(start).addScaledVector(dir, 0.012);
    arm.cuff.scale.set(1, 0.035, 1);
    arm.cuff.quaternion.setFromUnitVectors(_up, dir);
    arm.cuff.children[0].scale.set(1, 1 / 0.035, 1); // keep the velcro tab undistorted
    // upper arm: elbow -> shoulder (off-screen)
    const up = arm.shoulder.clone().sub(arm.elbow);
    const ul = up.length();
    up.normalize();
    arm.upper.position.copy(arm.elbow).addScaledVector(up, ul / 2);
    arm.upper.scale.set(1, ul, 1);
    arm.upper.quaternion.setFromUnitVectors(_up, up);
    arm.joint.position.copy(arm.elbow);
    // elbow pad on the outside of the bend; strap around the forearm side
    const out = dir.clone().negate().add(up).multiplyScalar(-1);
    if (out.lengthSq() < 1e-6) out.set(0, -1, 0);
    out.normalize();
    arm.pad.position.copy(arm.elbow).addScaledVector(out, 0.024);
    arm.pad.quaternion.setFromUnitVectors(_up, out);
    arm.strap.position.copy(arm.elbow).addScaledVector(dir.clone().negate(), 0.045);
    arm.strap.quaternion.setFromUnitVectors(_z, dir);
  }
}

// --- merging static parts ---------------------------------------------------------
function mergeByMaterial(root) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const buckets = new Map();
  const remove = [];
  const visit = (obj) => {
    for (const c of [...obj.children]) {
      if (c.userData.keep) { mergeByMaterial(c); continue; }
      if (c.isMesh && !c.userData.noMerge) {
        const m = inv.clone().multiply(c.matrixWorld);
        const geo = c.geometry.clone().applyMatrix4(m);
        if (m.determinant() < 0) {
          // mirrored part: flip winding so faces stay outward
          const p = geo.attributes.position;
          for (let i = 0; i < p.count; i += 3) {
            for (const attr of Object.values(geo.attributes)) {
              const s = attr.itemSize;
              for (let k = 0; k < s; k++) {
                const a1 = attr.array[(i + 1) * s + k];
                attr.array[(i + 1) * s + k] = attr.array[(i + 2) * s + k];
                attr.array[(i + 2) * s + k] = a1;
              }
            }
          }
        }
        if (!buckets.has(c.material)) buckets.set(c.material, []);
        buckets.get(c.material).push(geo);
        remove.push(c);
      } else if (c.children.length && !c.isMesh) {
        visit(c);
      }
    }
  };
  visit(root);
  for (const c of remove) c.parent.remove(c);
  // prune now-empty plain groups
  const prune = (obj) => {
    for (const c of [...obj.children]) {
      if (c.userData.keep || c.isMesh) continue;
      prune(c);
      if (!c.children.length && !c.userData.anchor) obj.remove(c);
    }
  };
  prune(root);
  for (const [mat, geos] of buckets) {
    const merged = mergeGeometries(geos);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = false;
    root.add(mesh);
  }
}

const keep = (g) => { g.userData.keep = true; return g; };
const anchor = (parent, pos) => {
  const o = new THREE.Object3D();
  o.position.set(...pos);
  o.userData.anchor = true;
  parent.add(o);
  return o;
};

// --- the guns ---------------------------------------------------------------------------
function pistol(g, M) {
  const slide = keep(new THREE.Group());
  g.add(slide);
  add(slide, side([[0.03, 0.032], [0.03, 0.056], [0.022, 0.0605], [-0.158, 0.0605], [-0.167, 0.055], [-0.167, 0.032]], 0.027, 0.0018), M.black);
  for (let i = 0; i < 7; i++) add(slide, rbox(0.0282, 0.017, 0.0016, 0.0005), M.parker, [0, 0.046, 0.002 + i * 0.0036]);
  for (let i = 0; i < 4; i++) add(slide, rbox(0.0282, 0.014, 0.0014, 0.0005), M.parker, [0, 0.047, -0.12 - i * 0.0034]);
  add(slide, rbox(0.014, 0.003, 0.034, 0.0008), M.steel, [0.003, 0.0607, -0.036]); // barrel hood in the port
  add(slide, rbox(0.002, 0.008, 0.034, 0.0006), M.inset, [0.0136, 0.054, -0.036]);
  add(slide, rbox(0.022, 0.003, 0.008, 0.0008), M.black, [0, 0.061, 0.022]);
  for (const x of [-0.0078, 0.0078]) {
    add(slide, rbox(0.0064, 0.008, 0.007, 0.0008), M.black, [x, 0.065, 0.022]);
    add(slide, new THREE.SphereGeometry(0.0008, 8, 6), M.white, [x, 0.0655, 0.02565]);
  }
  add(slide, rbox(0.0038, 0.0085, 0.006, 0.0007), M.black, [0, 0.064, -0.153]);
  add(slide, new THREE.SphereGeometry(0.00085, 8, 6), M.tritium, [0, 0.0655, -0.1498]);
  add(slide, tube(0.0064, 0.0042, 0.004), M.steel, [0, 0.044, -0.165]);
  add(slide, new THREE.CircleGeometry(0.0043, 16), M.inset, [0, 0.044, -0.1665]);
  // frame: dust cover with accessory rail slots, trigger guard, stippled grip
  add(g, side([[0.034, 0.032], [-0.152, 0.032], [-0.152, 0.02], [-0.06, 0.017], [-0.01, 0.017], [0.012, 0.02], [0.04, 0.026]], 0.0262, 0.0015), M.poly);
  for (let i = 0; i < 3; i++) add(g, rbox(0.027, 0.003, 0.004, 0.0006), M.inset, [0, 0.019, -0.112 - i * 0.012]);
  triggerAndGuard(g, M, -0.052, 0.002, 0.02, -0.012, M.poly);
  add(g, side([[0.006, 0.02], [0.04, 0.032], [0.05, 0.022], [0.052, -0.02], [0.06, -0.084], [0.014, -0.092], [0.006, -0.05], [-0.003, -0.012]], 0.0305, 0.004), M.polyGrip);
  add(g, rbox(0.004, 0.006, 0.014, 0.0012), M.black, [-0.0145, 0.03, -0.03]); // slide stop
  const mag = keep(new THREE.Group());
  mag.position.set(0, 0.012, 0.028);
  mag.rotation.x = -0.36;
  add(mag, rbox(0.022, 0.1, 0.03, 0.003), M.black, [0, -0.055, 0]);
  add(mag, rbox(0.031, 0.009, 0.04, 0.003), M.poly, [0, -0.106, 0.003]);
  g.add(mag);
  return {
    slide, mag, muzzle: [0, 0.044, -0.17], eject: [0.012, 0.062, -0.036], sightY: 0.0655, hipZ: -0.44, adsZ: -0.52,
    grip: { pos: [0, 0.018, 0.024], rx: -0.36, gw: 0.0155, gd: 0.024 },
    support: { type: 'cup', pos: [-0.004, 0.004, 0.02], rx: -0.36, gw: 0.026, gd: 0.034 },
    elbows: { r: [0.13, -0.26, 0.24], l: [-0.13, -0.27, 0.22] }
  };
}

function smg(g, M) {
  add(g, side([[0.06, 0.03], [0.06, 0.066], [-0.22, 0.066], [-0.22, 0.03]], 0.04, 0.003), M.black);
  add(g, rail(0.27), M.parker, [0, 0.0685, -0.08]);
  const hg = add(g, new THREE.CylinderGeometry(0.025, 0.025, 0.15, 8), M.poly, [0, 0.048, -0.29], [Math.PI / 2, 0, Math.PI / 8]);
  hg.rotation.order = 'ZXY';
  for (let i = 0; i < 3; i++) for (const sx of [-1, 1]) add(g, rbox(0.003, 0.008, 0.024, 0.0012), M.inset, [sx * 0.0228, 0.048, -0.245 - i * 0.034]);
  add(g, rail(0.11, 0.018), M.parker, [0, 0.0735, -0.29]);
  add(g, zcyl(0.0078, 0.05), M.steel, [0, 0.048, -0.385]);
  add(g, lathe([[0, 0], [0.012, 0], [0.013, 0.004], [0.013, 0.05], [0.009, 0.055], [0.005, 0.055]]), M.black, [0, 0.048, -0.39]);
  for (const sx of [-1, 1]) add(g, rbox(0.004, 0.005, 0.03, 0.001), M.inset, [sx * 0.0115, 0.048, -0.418]);
  add(g, side([[0.05, 0.031], [-0.13, 0.031], [-0.13, 0.016], [-0.07, 0.004], [0.03, 0.004], [0.05, 0.016]], 0.036, 0.002), M.poly);
  add(g, side([[-0.07, 0.012], [-0.131, 0.012], [-0.128, -0.026], [-0.072, -0.026]], 0.034, 0.002), M.poly);
  triggerAndGuard(g, M, -0.062, -0.012, 0.006, -0.024, M.poly);
  add(g, side([[0.002, 0.006], [0.03, 0.006], [0.046, -0.078], [0.01, -0.09], [-0.006, -0.032]], 0.03, 0.004), M.polyGrip);
  for (const y of [0.056, 0.036]) add(g, zcyl(0.0042, 0.15, 10), M.steel, [0, y, 0.13]);
  add(g, rbox(0.034, 0.075, 0.014, 0.004), M.rubber, [0, 0.03, 0.208]);
  add(g, rbox(0.03, 0.03, 0.01, 0.003), M.poly, [0, 0.046, 0.065]);
  add(g, rbox(0.006, 0.008, 0.018, 0.002), M.black, [-0.024, 0.055, -0.12]); // charging knob
  add(g, rbox(0.002, 0.014, 0.04, 0.0006), M.inset, [0.0205, 0.05, -0.03]); // ejection port
  const bolt = keep(new THREE.Group());
  add(bolt, rbox(0.004, 0.011, 0.034, 0.001), M.steel, [0.019, 0.05, -0.03]);
  g.add(bolt);
  // holographic sight
  add(g, rbox(0.03, 0.012, 0.075, 0.003), M.black, [0, 0.078, -0.06]);
  for (const sx of [-1, 1]) add(g, rbox(0.004, 0.036, 0.06, 0.0015), M.black, [sx * 0.017, 0.101, -0.06]);
  add(g, rbox(0.038, 0.005, 0.064, 0.002), M.black, [0, 0.12, -0.06]);
  add(g, new THREE.PlaneGeometry(0.03, 0.032), M.lens, [0, 0.101, -0.088]);
  add(g, new THREE.PlaneGeometry(0.03, 0.032), M.glass, [0, 0.101, -0.034]);
  add(g, torus(0.0032, 0.00025, Math.PI * 2, 32), M.red, [0, 0.1, -0.087]);
  add(g, new THREE.SphereGeometry(0.00042, 8, 6), M.red, [0, 0.1, -0.087]);
  // vertical foregrip
  add(g, zcyl(0.013, 0.066, 16), M.polyGrip, [0, -0.008, -0.29], [Math.PI / 2, 0, 0]);
  add(g, new THREE.CylinderGeometry(0.0145, 0.0145, 0.006, 16), M.poly, [0, -0.043, -0.29]);
  const mag = keep(new THREE.Group());
  mag.position.set(0, -0.02, -0.1);
  mag.rotation.x = 0.08;
  add(mag, rbox(0.025, 0.16, 0.033, 0.003), M.black, [0, -0.07, 0]);
  for (let i = 0; i < 5; i++) add(mag, rbox(0.0262, 0.004, 0.025, 0.001), M.parker, [0, -0.03 - i * 0.024, 0]);
  add(mag, rbox(0.031, 0.01, 0.04, 0.003), M.poly, [0, -0.152, 0.002]);
  g.add(mag);
  return {
    bolt, mag, muzzle: [0, 0.048, -0.445], eject: [0.021, 0.052, -0.03], sightY: 0.1, hipZ: -0.5, adsZ: -0.32,
    grip: { pos: [0, 0.006, 0.014], rx: -0.33, gw: 0.015, gd: 0.022 },
    support: { type: 'vgrip', pos: [0, 0.02, -0.29], rx: 0.0, gw: 0.013, gd: 0.013 },
    elbows: { r: [0.13, -0.26, 0.26], l: [-0.2, -0.26, -0.1] }
  };
}

function shotgun(g, M) {
  add(g, side([[0.07, 0.025], [0.07, 0.06], [0.05, 0.072], [-0.1, 0.072], [-0.1, 0.025]], 0.042, 0.003), M.black);
  add(g, rbox(0.026, 0.004, 0.06, 0.001), M.inset, [0, 0.024, -0.04]);
  add(g, rbox(0.002, 0.02, 0.046, 0.0006), M.inset, [0.0215, 0.052, -0.03]);
  // side saddle with spare shells
  add(g, rbox(0.004, 0.034, 0.08, 0.0015), M.black, [-0.0235, 0.046, -0.04]);
  for (let i = 0; i < 4; i++) {
    add(g, new THREE.CylinderGeometry(0.0095, 0.0095, 0.034, 14), M.shell, [-0.034, 0.05, -0.068 + i * 0.019]);
    add(g, new THREE.CylinderGeometry(0.0098, 0.0098, 0.009, 14), M.brass, [-0.034, 0.03, -0.068 + i * 0.019]);
  }
  add(g, lathe([[0.0, 0], [0.012, 0], [0.0115, 0.5], [0.0125, 0.5], [0.0125, 0.51], [0.0085, 0.51]]), M.black, [0, 0.055, -0.1]);
  add(g, rbox(0.008, 0.003, 0.49, 0.001), M.black, [0, 0.0695, -0.35]);
  for (let i = 0; i < 16; i++) add(g, rbox(0.003, 0.004, 0.004, 0.0008), M.black, [0, 0.067, -0.12 - i * 0.03]);
  add(g, new THREE.SphereGeometry(0.0022, 12, 10), M.brass, [0, 0.0739, -0.598]);
  add(g, new THREE.SphereGeometry(0.0013, 10, 8), M.white, [0, 0.0737, -0.32]);
  add(g, zcyl(0.0115, 0.42, 18), M.black, [0, 0.028, -0.31]);
  add(g, lathe([[0, 0], [0.0125, 0], [0.0125, 0.018], [0.008, 0.024], [0, 0.024]]), M.parker, [0, 0.028, -0.52]);
  add(g, rbox(0.004, 0.006, 0.03, 0.001), M.black, [0, 0.042, -0.5]); // barrel clamp
  const pump = keep(new THREE.Group());
  pump.position.set(0, 0.03, -0.26);
  add(pump, new THREE.CylinderGeometry(0.023, 0.023, 0.17, 20), M.wood, [0, 0, 0], [Math.PI / 2, 0, 0], [0.88, 1, 1]);
  for (let i = 0; i < 9; i++) add(pump, new THREE.TorusGeometry(0.0222, 0.0016, 6, 20), M.inset, [0, 0, -0.06 + i * 0.015], [0, 0, 0], [0.88, 1, 1]);
  g.add(pump);
  add(g, side([[0.07, 0.056], [0.07, 0.03], [0.1, 0.004], [0.33, -0.05], [0.335, 0.022], [0.12, 0.046]], 0.034, 0.005), M.wood);
  add(g, side([[0.064, 0.03], [0.1, 0.004], [0.108, -0.068], [0.074, -0.076], [0.052, 0.0]], 0.032, 0.005), M.wood);
  add(g, rbox(0.037, 0.08, 0.022, 0.006), M.rubber, [0, -0.015, 0.345], [-0.12, 0, 0]);
  triggerAndGuard(g, M, -0.0, 0.048, 0.025, -0.008, M.black);
  return {
    pump, muzzle: [0, 0.055, -0.612], eject: [0.022, 0.052, -0.03], sightY: 0.074, hipZ: -0.56, adsZ: -0.5,
    loadPort: [0, 0.018, -0.04],
    grip: { pos: [0, 0.022, 0.078], rx: -0.62, gw: 0.016, gd: 0.022 },
    support: { type: 'under', parent: 'pump', pos: [0, 0, 0], R: 0.022 },
    elbows: { r: [0.13, -0.26, 0.3], l: [-0.2, -0.22, 0.05] }
  };
}

function rifle(g, M) {
  add(g, side([[0.09, 0.035], [0.09, 0.068], [-0.1, 0.068], [-0.1, 0.035]], 0.04, 0.003), M.black);
  add(g, zcyl(0.007, 0.03, 12), M.black, [0.02, 0.055, 0.06]); // forward assist
  add(g, rbox(0.002, 0.017, 0.05, 0.0006), M.inset, [0.0205, 0.05, -0.015]);
  add(g, rail(0.52), M.parker, [0, 0.0705, -0.17]);
  const hg = add(g, new THREE.CylinderGeometry(0.028, 0.028, 0.3, 8), M.tan, [0, 0.05, -0.25], [Math.PI / 2, 0, Math.PI / 8]);
  hg.rotation.order = 'ZXY';
  for (let i = 0; i < 5; i++) for (const sx of [-1, 1]) add(g, rbox(0.003, 0.008, 0.03, 0.0012), M.inset, [sx * 0.0256, 0.05, -0.15 - i * 0.05]);
  add(g, zcyl(0.0085, 0.1, 14), M.steel, [0, 0.05, -0.44]);
  add(g, lathe([[0, 0], [0.0125, 0], [0.0125, 0.058], [0.008, 0.062]]), M.black, [0, 0.05, -0.47]);
  for (let i = 0; i < 3; i++) for (const sx of [-1, 1]) add(g, rbox(0.004, 0.009, 0.007, 0.001), M.inset, [sx * 0.0115, 0.05, -0.485 - i * 0.013]);
  add(g, side([[0.09, 0.036], [0.09, 0.015], [0.02, 0.0], [-0.032, 0.0], [-0.036, -0.03], [-0.1, -0.03], [-0.1, 0.036]], 0.036, 0.002), M.black);
  triggerAndGuard(g, M, -0.03, 0.022, 0.002, -0.026, M.black);
  add(g, side([[0.022, 0.002], [0.05, 0.0], [0.072, -0.08], [0.036, -0.093], [0.012, -0.03]], 0.031, 0.004), M.tanGrip);
  add(g, zcyl(0.0155, 0.17, 16), M.black, [0, 0.046, 0.17]);
  add(g, side([[0.17, 0.064], [0.17, 0.028], [0.2, -0.034], [0.3, -0.042], [0.302, 0.066]], 0.04, 0.005), M.tan);
  add(g, rbox(0.042, 0.112, 0.016, 0.005), M.rubber, [0, 0.012, 0.31]);
  add(g, rbox(0.032, 0.006, 0.01, 0.002), M.black, [0, 0.066, 0.094]); // charging handle
  const bolt = keep(new THREE.Group());
  add(bolt, rbox(0.004, 0.012, 0.044, 0.001), M.steel, [0.0195, 0.05, -0.015]);
  g.add(bolt);
  // red-dot tube optic
  add(g, rbox(0.024, 0.016, 0.045, 0.003), M.black, [0, 0.081, -0.045]);
  add(g, tube(0.0175, 0.0148, 0.075, 32), M.black, [0, 0.11, -0.01]);
  add(g, zcyl(0.006, 0.014, 12), M.black, [0.02, 0.11, -0.047], [0, 0, Math.PI / 2]);
  add(g, new THREE.CylinderGeometry(0.0065, 0.0065, 0.012, 12), M.black, [0, 0.13, -0.047]);
  add(g, tube(0.0182, 0.0144, 0.008, 32), M.parker, [0, 0.11, 0.029]);
  add(g, new THREE.CircleGeometry(0.0148, 32), M.lens, [0, 0.11, -0.045]);
  add(g, new THREE.SphereGeometry(0.00042, 8, 6), M.red, [0, 0.11, -0.042]);
  const mag = keep(new THREE.Group());
  add(mag, side([[-0.034, -0.026], [-0.097, -0.026], [-0.108, -0.11], [-0.128, -0.188], [-0.083, -0.2], [-0.066, -0.12], [-0.042, -0.06]], 0.027, 0.003), M.tan);
  for (let i = 0; i < 4; i++) add(mag, rbox(0.0285, 0.004, 0.03, 0.001), M.tan, [0, -0.06 - i * 0.03, -0.07 - i * 0.008]);
  add(mag, rbox(0.031, 0.012, 0.05, 0.003), M.black, [0, -0.196, -0.104], [0.25, 0, 0]);
  g.add(mag);
  return {
    bolt, mag, muzzle: [0, 0.05, -0.535], eject: [0.022, 0.05, -0.015], sightY: 0.11, hipZ: -0.54, adsZ: -0.33,
    magDir: [0, -1, 0.18],
    grip: { pos: [0, 0.004, 0.036], rx: -0.36, gw: 0.0155, gd: 0.024 },
    support: { type: 'under', pos: [0, 0.05, -0.29], R: 0.028 },
    elbows: { r: [0.13, -0.26, 0.28], l: [-0.21, -0.22, -0.1] }
  };
}

function lmg(g, M) {
  add(g, rbox(0.068, 0.084, 0.34, 0.006), M.parker, [0, 0.04, -0.05]);
  add(g, rbox(0.072, 0.02, 0.16, 0.005), M.black, [0, 0.09, -0.01]);
  add(g, zcyl(0.006, 0.075, 10), M.black, [0, 0.096, 0.072], [0, Math.PI / 2, 0]);
  for (let i = 0; i < 6; i++) for (const sx of [-1, 1]) add(g, rbox(0.003, 0.05, 0.006, 0.001), M.black, [sx * 0.035, 0.04, -0.17 + i * 0.03]);
  // carry handle
  for (const z of [-0.1, -0.2]) add(g, rbox(0.012, 0.04, 0.012, 0.003), M.black, [0, 0.105, z]);
  add(g, rbox(0.014, 0.012, 0.13, 0.004), M.poly, [0, 0.126, -0.15]);
  // perforated heat shield
  add(g, tube(0.026, 0.022, 0.27, 24), M.black, [0, 0.05, -0.215]);
  for (let i = 0; i < 7; i++) for (const a of [-0.8, 0, 0.8]) {
    add(g, new THREE.CircleGeometry(0.0045, 10), M.inset,
      [Math.sin(a) * 0.0262, 0.05 + Math.cos(a) * 0.0262, -0.24 - i * 0.033], [-Math.PI / 2 + 0, 0, 0]).lookAt(new THREE.Vector3(Math.sin(a) * 1, 0.05 + Math.cos(a) * 1, -0.24 - i * 0.033));
  }
  add(g, zcyl(0.012, 0.16, 16), M.steel, [0, 0.05, -0.53]);
  add(g, lathe([[0, 0], [0.016, 0], [0.016, 0.065], [0.012, 0.065]]), M.black, [0, 0.05, -0.6]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    add(g, rbox(0.005, 0.005, 0.04, 0.001), M.inset, [Math.cos(a) * 0.014, 0.05 + Math.sin(a) * 0.014, -0.64]);
  }
  // front sight post with protective ears, rear aperture
  add(g, rbox(0.006, 0.064, 0.008, 0.002), M.black, [0, 0.084, -0.58]);
  for (const sx of [-1, 1]) add(g, rbox(0.003, 0.03, 0.01, 0.001), M.black, [sx * 0.008, 0.118, -0.58]);
  add(g, rbox(0.0024, 0.012, 0.004, 0.0008), M.black, [0, 0.122, -0.58]);
  add(g, rbox(0.01, 0.018, 0.006, 0.002), M.black, [0, 0.112, 0.06]);
  add(g, torus(0.0048, 0.0011), M.black, [0, 0.128, 0.06]);
  // bipod (folded)
  for (const sx of [-1, 1]) {
    add(g, zcyl(0.0048, 0.21, 10), M.black, [sx * 0.012, 0.018, -0.46]);
    add(g, rbox(0.012, 0.006, 0.02, 0.002), M.rubber, [sx * 0.012, 0.016, -0.355]);
  }
  add(g, rbox(0.036, 0.012, 0.03, 0.003), M.black, [0, 0.026, -0.57]);
  triggerAndGuard(g, M, -0.0, 0.05, 0.0, -0.03, M.black);
  add(g, side([[0.05, 0.0], [0.078, 0.0], [0.096, -0.082], [0.06, -0.094], [0.04, -0.03]], 0.032, 0.004), M.polyGrip);
  add(g, side([[0.12, 0.072], [0.12, 0.008], [0.3, -0.04], [0.31, 0.07]], 0.045, 0.006, [[[0.15, 0.055], [0.15, 0.02], [0.27, -0.01], [0.28, 0.055]]]), M.poly);
  add(g, rbox(0.046, 0.12, 0.018, 0.006), M.rubber, [0, 0.015, 0.31]);
  // ammo belt from the pouch into the feed tray
  const belt = new THREE.Group();
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    const x = 0.038 + Math.sin(t * Math.PI) * 0.012;
    const y = -0.02 + t * 0.085;
    const z = -0.04 - Math.sin(t * Math.PI) * 0.01;
    add(belt, new THREE.CylinderGeometry(0.0046, 0.0046, 0.035, 10), M.brass, [x, y, z], [Math.PI / 2, 0, 0]);
    add(belt, new THREE.ConeGeometry(0.0046, 0.014, 10), M.steel, [x, y, z - 0.024], [-Math.PI / 2, 0, 0]);
    add(belt, rbox(0.01, 0.004, 0.012, 0.001), M.black, [x, y, z + 0.008]);
  }
  g.add(belt);
  const mag = keep(new THREE.Group());
  add(mag, rbox(0.09, 0.11, 0.13, 0.014), M.pouch, [-0.004, -0.06, -0.05]);
  add(mag, rbox(0.092, 0.012, 0.02, 0.003), M.strap, [-0.004, -0.04, -0.05]);
  add(mag, rbox(0.02, 0.003, 0.05, 0.001), M.black, [0.03, -0.004, -0.05]);
  g.add(mag);
  return {
    mag, muzzle: [0, 0.05, -0.665], eject: [0.03, 0.02, -0.06], sightY: 0.128, hipZ: -0.58, adsZ: -0.36,
    grip: { pos: [0, 0.004, 0.066], rx: -0.36, gw: 0.016, gd: 0.024 },
    support: { type: 'under', pos: [0, 0.05, -0.33], R: 0.026 },
    elbows: { r: [0.13, -0.26, 0.3], l: [-0.21, -0.22, -0.14] }
  };
}

function plasma(g, M) {
  const body = add(g, lathe([[0.0, -0.12], [0.026, -0.118], [0.042, -0.08], [0.05, -0.02], [0.05, 0.08], [0.046, 0.15], [0.036, 0.2], [0.024, 0.23], [0.0, 0.235]], 40), M.white, [0, 0.045, 0], [0, 0, 0], [0.86, 1, 1]);
  body.userData.noMerge = false;
  for (const t of [-0.06, 0.03, 0.11, 0.18]) add(g, new THREE.TorusGeometry(t > 0.15 ? 0.04 : 0.049, 0.0012, 6, 40), M.inset, [0, 0.045, -t], [0, 0, 0], [0.86, 1, 1]);
  for (let i = 0; i < 4; i++) add(g, new THREE.TorusGeometry(0.045 - i * 0.002, 0.0028, 8, 40), M.plasma, [0, 0.045, -0.13 - i * 0.022], [0, 0, 0], [0.88, 1, 1]);
  // energy core in a glass tube on top
  add(g, zcyl(0.0165, 0.13, 24), M.glass, [0, 0.105, -0.04]);
  const core = add(g, zcyl(0.0075, 0.12, 12), M.plasma.clone(), [0, 0.105, -0.04]);
  core.userData.noMerge = true;
  for (const z of [0.028, -0.108]) add(g, zcyl(0.019, 0.014, 20), M.steel, [0, 0.105, z]);
  for (const z of [0.0, -0.08]) add(g, rbox(0.012, 0.03, 0.01, 0.002), M.black, [0, 0.08, z]);
  // cooling fins
  for (let i = 0; i < 5; i++) for (const sx of [-1, 1]) add(g, rbox(0.012, 0.028, 0.004, 0.0012), M.black, [sx * 0.047, 0.045, 0.0 + i * 0.012]);
  // emitter with prongs
  add(g, tube(0.022, 0.012, 0.03, 28), M.black, [0, 0.045, -0.23]);
  add(g, new THREE.CircleGeometry(0.012, 20), M.plasma, [0, 0.045, -0.245]);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
    add(g, rbox(0.006, 0.006, 0.05, 0.002), M.steel, [Math.cos(a) * 0.024, 0.045 + Math.sin(a) * 0.024, -0.27], [-Math.sin(a) * 0.25, Math.cos(a) * 0.25, 0]);
  }
  add(g, side([[0.002, 0.008], [0.032, 0.008], [0.05, -0.078], [0.014, -0.09], [-0.004, -0.03]], 0.03, 0.005), M.polyGrip);
  triggerAndGuard(g, M, -0.046, 0.004, 0.006, -0.024, M.black);
  // holo projector sight
  add(g, rbox(0.006, 0.042, 0.01, 0.002), M.black, [0, 0.118, 0.02]);
  add(g, torus(0.013, 0.0017, Math.PI * 2, 40), M.steel, [0, 0.152, 0.02]);
  add(g, torus(0.004, 0.00045, Math.PI * 2, 32), M.plasma, [0, 0.152, 0.019]);
  add(g, new THREE.SphereGeometry(0.0006, 8, 6), M.plasma, [0, 0.152, 0.019]);
  const mag = keep(new THREE.Group());
  add(mag, rbox(0.028, 0.06, 0.042, 0.004), M.black, [0, -0.02, -0.07]);
  add(mag, rbox(0.03, 0.008, 0.03, 0.002), M.plasma, [0, -0.02, -0.07]);
  g.add(mag);
  return {
    mag, core, muzzle: [0, 0.045, -0.26], eject: null, sightY: 0.152, hipZ: -0.52, adsZ: -0.36,
    grip: { pos: [0, 0.008, 0.03], rx: -0.33, gw: 0.016, gd: 0.022 },
    support: { type: 'under', pos: [0, 0.045, -0.15], R: 0.046 },
    elbows: { r: [0.13, -0.26, 0.26], l: [-0.22, -0.22, 0.02] }
  };
}

// Designated marksman rifle: long free-floated barrel, magnified scope,
// straight 20-round box magazine, olive furniture, adjustable cheek riser.
function dmr(g, M) {
  // receiver (upper + lower)
  add(g, side([[0.1, 0.035], [0.1, 0.07], [-0.11, 0.07], [-0.11, 0.035]], 0.042, 0.003), M.black);
  add(g, side([[0.1, 0.036], [0.1, 0.014], [0.02, 0.0], [-0.04, 0.0], [-0.044, -0.03], [-0.11, -0.03], [-0.11, 0.036]], 0.038, 0.002), M.black);
  add(g, rbox(0.002, 0.018, 0.055, 0.0006), M.inset, [0.0215, 0.052, -0.02]);
  add(g, rail(0.6), M.parker, [0, 0.0725, -0.2]);
  // long octagonal free-float handguard with vent slots
  const hg = add(g, new THREE.CylinderGeometry(0.03, 0.03, 0.38, 8), M.olive, [0, 0.05, -0.31], [Math.PI / 2, 0, Math.PI / 8]);
  hg.rotation.order = 'ZXY';
  for (let i = 0; i < 7; i++) for (const sx of [-1, 1]) add(g, rbox(0.003, 0.007, 0.034, 0.0012), M.inset, [sx * 0.0275, 0.05, -0.16 - i * 0.048]);
  // heavy fluted barrel + muzzle brake
  add(g, zcyl(0.0095, 0.2, 16), M.steel, [0, 0.05, -0.59]);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    add(g, rbox(0.0024, 0.0024, 0.16, 0.0006), M.inset, [Math.cos(a) * 0.0092, 0.05 + Math.sin(a) * 0.0092, -0.6]);
  }
  add(g, lathe([[0, 0], [0.0145, 0], [0.0145, 0.07], [0.011, 0.074]]), M.black, [0, 0.05, -0.69]);
  for (let i = 0; i < 3; i++) for (const sx of [-1, 1]) add(g, rbox(0.005, 0.01, 0.009, 0.001), M.inset, [sx * 0.013, 0.05, -0.705 - i * 0.017]);
  triggerAndGuard(g, M, -0.036, 0.022, 0.002, -0.026, M.black);
  add(g, side([[0.022, 0.002], [0.05, 0.0], [0.072, -0.08], [0.036, -0.093], [0.012, -0.03]], 0.031, 0.004), M.polyGrip);
  // fixed precision stock with cheek riser
  add(g, zcyl(0.016, 0.17, 16), M.black, [0, 0.046, 0.18]);
  add(g, side([[0.18, 0.066], [0.18, 0.026], [0.21, -0.04], [0.32, -0.048], [0.322, 0.07]], 0.042, 0.005), M.olive);
  add(g, rbox(0.03, 0.02, 0.1, 0.006), M.olive, [0, 0.085, 0.25]);
  add(g, rbox(0.044, 0.12, 0.018, 0.006), M.rubber, [0, 0.012, 0.33]);
  add(g, rbox(0.032, 0.006, 0.01, 0.002), M.black, [0, 0.068, 0.1]);
  const bolt = keep(new THREE.Group());
  add(bolt, rbox(0.004, 0.012, 0.046, 0.001), M.steel, [0.0205, 0.052, -0.02]);
  g.add(bolt);
  // magnified scope: rings, tube, turrets, objective bell, lens + crosshair
  for (const z of [-0.03, -0.13]) {
    add(g, rbox(0.026, 0.02, 0.016, 0.003), M.black, [0, 0.083, z]);
    add(g, torus(0.0175, 0.0035), M.black, [0, 0.112, z]);
  }
  add(g, zcyl(0.0148, 0.2, 28), M.black, [0, 0.112, -0.08]);
  add(g, lathe([[0, 0], [0.0148, 0], [0.024, 0.04], [0.024, 0.07], [0.021, 0.072]], 32), M.black, [0, 0.112, -0.25]);
  add(g, lathe([[0, 0], [0.0148, 0], [0.019, 0.025], [0.019, 0.05], [0.017, 0.052]], 32), M.black, [0, 0.112, 0.02], [Math.PI, 0, 0]);
  add(g, zcyl(0.009, 0.018, 16), M.black, [0, 0.133, -0.08], [Math.PI / 2, 0, 0]);
  add(g, zcyl(0.009, 0.018, 16), M.black, [0.021, 0.112, -0.08], [0, 0, Math.PI / 2]);
  add(g, new THREE.CircleGeometry(0.021, 32), M.lens, [0, 0.112, -0.322]);
  add(g, new THREE.CircleGeometry(0.0165, 32), M.lens, [0, 0.112, 0.07], [0, Math.PI, 0]);
  add(g, rbox(0.03, 0.0004, 0.0004, 0.0001), M.black, [0, 0.112, 0.068]);
  add(g, rbox(0.0004, 0.03, 0.0004, 0.0001), M.black, [0, 0.112, 0.068]);
  add(g, new THREE.SphereGeometry(0.0007, 8, 6), M.red, [0, 0.112, 0.067]);
  // straight 20-round box magazine
  const mag = keep(new THREE.Group());
  add(mag, side([[-0.04, -0.026], [-0.1, -0.026], [-0.104, -0.15], [-0.048, -0.15]], 0.03, 0.003), M.black);
  for (let i = 0; i < 3; i++) add(mag, rbox(0.0315, 0.004, 0.05, 0.001), M.black, [0, -0.06 - i * 0.03, -0.072]);
  add(mag, rbox(0.034, 0.012, 0.064, 0.003), M.black, [0, -0.152, -0.072]);
  g.add(mag);
  return {
    bolt, mag, muzzle: [0, 0.05, -0.77], eject: [0.024, 0.052, -0.02], sightY: 0.112, hipZ: -0.58, adsZ: -0.2,
    magDir: [0, -1, 0.05],
    grip: { pos: [0, 0.004, 0.036], rx: -0.36, gw: 0.0155, gd: 0.024 },
    support: { type: 'under', pos: [0, 0.05, -0.33], R: 0.03 },
    elbows: { r: [0.13, -0.26, 0.28], l: [-0.21, -0.22, -0.13] }
  };
}

// --- sidearms: the melee rack ---------------------------------------------------
// Held the way a hatchet is held: the grip is angled like a pistol grip so the
// existing hand rig wraps it, and the working end runs forward along -Z. The
// three specs also carry the stacked off-hand that makes a two-handed swing
// read, which is where a machete or crowbar gets its weight.
function knife(g, M) {
  // clip-point blade 0.21 m, ground edge, leather-wrapped grip, low guard
  add(g, side([[0.006, 0.045], [-0.08, 0.046], [-0.17, 0.042], [-0.205, 0.030],
    [-0.196, 0.0255], [-0.06, 0.0265], [0.006, 0.028]], 0.0034, 0.0006), M.steel);
  add(g, rbox(0.0038, 0.006, 0.13, 0.0008), M.inset, [0, 0.0375, -0.075]); // fuller
  add(g, rbox(0.0075, 0.026, 0.009, 0.002), M.black, [0, 0.034, 0.008]); // guard
  add(g, rbox(0.009, 0.012, 0.011, 0.0025), M.brass, [0, 0.032, 0.017]); // bolster
  // wrapped grip: four stacks of leather with a lanyard pommel
  for (let i = 0; i < 5; i++) {
    add(g, rbox(0.026 - (i === 4 ? 0.004 : 0), 0.0105, 0.0115, 0.0035), M.rubber,
      [0, 0.026 - i * 0.0112, 0.024 + i * 0.0075]);
  }
  add(g, rbox(0.022, 0.008, 0.009, 0.003), M.black, [0, -0.03, 0.06]);
  return {
    muzzle: [0, 0.036, -0.205], sightY: 0.046, hipZ: -0.30, adsZ: -0.28,
    grip: { pos: [0, 0.024, 0.03], rx: -0.28, gw: 0.013, gd: 0.021 },
    support: { type: 'stack', pos: [-0.002, -0.012, 0.056], rx: -0.3, gw: 0.022, gd: 0.03 },
    elbows: { r: [0.13, -0.25, 0.22], l: [-0.14, -0.26, 0.24] }
  };
}

function machete(g, M) {
  // 0.44 m brush blade with a heavy false edge and a slight belly
  add(g, side([[0.006, 0.06], [-0.12, 0.062], [-0.3, 0.056], [-0.425, 0.038],
    [-0.415, 0.022], [-0.28, 0.018], [-0.06, 0.02], [0.006, 0.024]], 0.0045, 0.0008), M.steel);
  add(g, side([[0.006, 0.056], [-0.3, 0.052], [-0.408, 0.036], [-0.4, 0.033],
    [-0.28, 0.045], [0.006, 0.048]], 0.0052, 0.0004), M.parker); // false edge
  add(g, rbox(0.005, 0.008, 0.3, 0.001), M.inset, [0, 0.04, -0.18]); // filework groove
  // machete knife: guard, ring-free grip and a riveted scale
  add(g, rbox(0.009, 0.03, 0.011, 0.0025), M.black, [0, 0.04, 0.012]); // guard
  add(g, side([[0.006, 0.046], [0.016, 0.044], [0.024, -0.01], [0.01, -0.062],
    [-0.012, -0.06], [-0.006, 0.01], [0.004, 0.042]], 0.024, 0.004), M.wood);
  for (let i = 0; i < 2; i++) add(g, zcyl(0.0035, 0.026, 10), M.brass, [0, -0.006 - i * 0.032, 0.02 + i * 0.012], [0, 0, Math.PI / 2]);
  add(g, rbox(0.026, 0.008, 0.012, 0.003), M.black, [0, -0.068, -0.006]); // pommel
  return {
    muzzle: [0, 0.04, -0.425], sightY: 0.062, hipZ: -0.42, adsZ: -0.34,
    grip: { pos: [0, 0.02, 0.018], rx: -0.42, gw: 0.015, gd: 0.024 },
    support: { type: 'stack', pos: [-0.002, -0.02, 0.046], rx: -0.45, gw: 0.023, gd: 0.031 },
    elbows: { r: [0.14, -0.26, 0.2], l: [-0.16, -0.27, 0.2] }
  };
}

function crowbar(g, M) {
  // 0.66 m forged bar held mid-length: chisel tip forward, cloned claw
  // behind, all of it one hex-ish taper with a worn edge on the flat
  const shaft = (r, len, z) => {
    const s = add(g, lathe([[0, 0], [r, 0.004], [r, len], [0, len]], 6), M.steel, [0, 0, z], [Math.PI / 2, 0, 0]);
    return s;
  };
  shaft(0.014, 0.42, -0.30);
  shaft(0.014, 0.24, 0.02);
  // worn brighter along the working faces
  for (let i = 0; i < 9; i++) add(g, rbox(0.0032, 0.0028, 0.03, 0.0008), M.white, [0.0135, 0, -0.28 - i * 0.036]);
  // chisel tip: the bar flattens and comes to an edge
  add(g, side([[0, 0.016], [-0.055, 0.005], [-0.06, -0.005], [0, -0.016]], 0.026, 0.002), M.steel, [0, 0, -0.72]);
  // claw: the fork bends back and drops, both ends pulled flat
  const claw = keep(new THREE.Group());
  claw.position.set(0, 0, 0.26);
  add(claw, side([[0, 0.014], [0.06, 0.02], [0.14, 0.006], [0.2, -0.026], [0.19, -0.034],
    [0.13, -0.008], [0.06, 0.008], [0, -0.014]], 0.024, 0.002), M.steel);
  add(claw, side([[0.075, 0.012], [0.14, 0.002], [0.19, -0.03], [0.178, -0.034], [0.13, -0.004], [0.075, 0.0]], 0.025, 0.0012), M.inset);
  claw.rotation.x = 0.22;
  g.add(claw);
  add(g, rbox(0.03, 0.03, 0.012, 0.004), M.rubber, [0, 0, 0.01]); // grip tape under the hand
  return {
    muzzle: [0, 0, -0.76], sightY: 0.02, hipZ: -0.34, adsZ: -0.3,
    // an inline hold: the wrist rolls so the fist wraps the bar itself
    grip: { pos: [0, 0, 0.03], rx: -1.4, gw: 0.016, gd: 0.021 },
    support: { type: 'stack', pos: [0, 0, 0.075], rx: -1.4, gw: 0.024, gd: 0.03 },
    elbows: { r: [0.15, -0.27, 0.22], l: [-0.17, -0.28, 0.26] }
  };
}

// --- thrown items ------------------------------------------------------------
// The grenade pouch's models. Same material set as the guns so the first
// throw of a round cannot cost a shader compile; display copies only (no
// arms, nothing animated), reused in the hand and in the air.
function fragBody(g, M) {
  add(g, lathe([[0, 0], [0.032, 0.004], [0.036, 0.02], [0.036, 0.058], [0.03, 0.068],
    [0.018, 0.07], [0.018, 0.078], [0, 0.078]], 14), M.olive, [0, 0, 0], [Math.PI / 2, 0, 0]);
  add(g, zcyl(0.019, 0.012, 12), M.black, [0, 0, -0.04]); // fuse cap
  add(g, torus(0.036, 0.0035, Math.PI * 2, 18), M.steel, [0, 0.028, 0], [Math.PI / 2, 0, 0]);
  for (const a of [0.9, -0.9]) add(g, rbox(0.004, 0.002, 0.02, 0.0008), M.steel, [Math.sin(a) * 0.036, Math.cos(a) * 0.036, 0.028], [0, 0, a]);
  add(g, rbox(0.0075, 0.0016, 0.0016, 0.0005), M.red, [0, 0.037, -0.014]); // lever band
}

function molotovBody(g, M) {
  // a bottle with a rag wick: glass, a neck, and the cloth stuffed in the mouth
  add(g, lathe([[0, 0], [0.031, 0.002], [0.033, 0.05], [0.031, 0.1], [0.019, 0.118],
    [0.015, 0.15], [0.017, 0.166], [0.014, 0.168], [0, 0.168]], 14), M.glass, [0, 0, 0], [Math.PI / 2, 0, 0]);
  add(g, lathe([[0, 0.004], [0.028, 0.012], [0.029, 0.09], [0.012, 0.11]], 12), M.rubber, [0, 0, 0], [Math.PI / 2, 0, 0]); // liquid
  add(g, lathe([[0, 0], [0.013, 0.006], [0.009, 0.03], [0.011, 0.05], [0.004, 0.052]], 8), M.white, [0, 0, -0.16], [Math.PI / 2, 0, 0]); // rag
  add(g, zcyl(0.0145, 0.008, 12), M.black, [0, 0, 0.164]);
}

function gasBody(g, M) {
  // a flat green canister with a lever handle and a perforated band
  add(g, zcyl(0.044, 0.09, 16), M.pad, [0, 0, 0], [Math.PI / 2, 0, 0]);
  add(g, zcyl(0.046, 0.014, 16), M.black, [0, 0, -0.038], [Math.PI / 2, 0, 0]);
  add(g, zcyl(0.046, 0.014, 16), M.black, [0, 0, 0.038], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    add(g, new THREE.CircleGeometry(0.0035, 6), M.inset, [Math.cos(a) * 0.0451, Math.sin(a) * 0.0451, -0.02], [0, 0, a]);
  }
  add(g, rbox(0.05, 0.006, 0.012, 0.002), M.steel, [0.03, 0.05, 0]); // bail handle
  add(g, lathe([[0, 0], [0.012, 0.004], [0.012, 0.016], [0, 0.016]], 10), M.steel, [0, 0, -0.05], [Math.PI / 2, 0, 0]);
}

const THROWABLES = { frag: fragBody, molotov: molotovBody, gas: gasBody };

export function buildThrowable(id) {
  const M = gunMaterials();
  const g = new THREE.Group();
  THROWABLES[id](g, M);
  mergeByMaterial(g);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
  return g;
}

export const BUILDERS = { pistol, smg, shotgun, rifle, dmr, lmg, plasma,
  marshal: pistol, courier: smg, breach: shotgun, sentinel: rifle, surveyor: dmr,
  knife, machete, crowbar };
const VARIANT_FINISH = { marshal: 0x58666b, courier: 0x6b674e, breach: 0x673d32, sentinel: 0x386151, surveyor: 0x454e74 };
const finishes = new WeakMap();

// Returns the model description. With `withArms`, gloved hands and sleeved
// forearms are attached (first-person viewmodel); otherwise just the gun
// (display models at the buy stations).
export function buildGun(id, withArms = false, forged = false) {
  const M = gunMaterials();
  const g = new THREE.Group();
  const spec = BUILDERS[id](g, M);
  if (!forged && VARIANT_FINISH[id]) {
    let colors = finishes.get(M);
    if (!colors) finishes.set(M, colors = new Map());
    if (!colors.has(id)) colors.set(id, new Map());
    const materials = colors.get(id);
    g.traverse((mesh) => {
      if (!mesh.isMesh || !mesh.material?.color || mesh.material.transparent) return;
      if (!materials.has(mesh.material)) {
        const material = mesh.material.clone();
        material.color.lerp(new THREE.Color(VARIANT_FINISH[id]), 0.42);
        materials.set(mesh.material, material);
      }
      mesh.material = materials.get(mesh.material);
    });
  }
  // swap in the forged finish before arms are added (gloves stay unchanged)
  if (forged) {
    const swap = forgedMaterials(M);
    g.traverse((o) => { if (o.isMesh && swap.has(o.material)) o.material = swap.get(o.material); });
  }
  const model = {
    id, group: g, sightY: spec.sightY, hipZ: spec.hipZ, adsZ: spec.adsZ ?? -0.3,
    slide: spec.slide || null, bolt: spec.bolt || null, pump: spec.pump || null, mag: spec.mag || null,
    core: spec.core || null, arms: [], handL: null, handR: null
  };
  model.muzzle = anchor(g, spec.muzzle);
  model.eject = spec.eject ? anchor(g, spec.eject) : null;
  model.loadPort = spec.loadPort ? new THREE.Vector3(...spec.loadPort) : null;
  if (model.mag) {
    model.magRest = model.mag.position.clone();
    model.magDir = spec.magDir ? new THREE.Vector3(...spec.magDir).normalize()
      : new THREE.Vector3(0, -1, 0).applyEuler(model.mag.rotation).normalize();
  }
  for (const k of ['slide', 'bolt', 'pump']) if (model[k]) model[k].userData.rest = model[k].position.clone();

  if (withArms) {
    const gr = spec.grip;
    const hr = keep(gripHand({ gw: gr.gw, gd: gr.gd, trigger: true }));
    hr.position.set(...gr.pos);
    hr.rotation.x = gr.rx;
    g.add(hr);
    model.handR = hr;
    const sp = spec.support;
    let hl;
    if (sp.type === 'under') {
      hl = keep(underHand(sp.R));
    } else {
      hl = keep(gripHand({ gw: sp.gw, gd: sp.gd, trigger: false }));
      hl.scale.x = -1; // mirrored left hand
      if (sp.rx) hl.rotation.x = sp.rx;
    }
    hl.position.set(...sp.pos);
    (sp.parent === 'pump' ? model.pump : g).add(hl);
    watch(hl);
    model.handL = hl;
    hl.userData.rest = hl.position.clone();
    model.arms.push(makeArm(g, hr, spec.elbows.r, [0.24, -0.62, 0.55]), makeArm(g, hl, spec.elbows.l, [-0.36, -0.62, 0.35]));
  }
  mergeByMaterial(g);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
  if (withArms) updateArms(model);
  return model;
}
