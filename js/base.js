// The fortified base: palisade walls, barricaded windows that zombies tear
// open and the player rebuilds, and gates that unlock new compounds.
// Layout data lives in layout.js; collisions/bullets use the same pieces.
import * as THREE from 'three';
import { mergeGeometries } from './three-BufferGeometryUtils.js';
import { ZONES, GATES, WALLS, GATE_W, WINDOW_W, WINDOW_APPROACH, WALL_H, SILL_H, zoneAt, zoneIndex, zoneDistance } from './layout.js';
import { label } from './sprites.js';

const BOARDS = 5;

// The torch light kit. Under r155+ physically-correct falloff a point light
// delivers intensity / distance^decay, and the `distance` argument only
// windows the far end of that curve (see three's getDistanceAttenuation):
// these numbers, not a reach setting, decide how far a camp torch throws
// light onto the walls and the ground.
export const TORCH = { color: 0xff9a48, intensity: 14, distance: 34, decay: 1.4 };

// Sharpened palisade log, unit radius / unit height (base at y=0).
function logGeometry() {
  const pts = [
    new THREE.Vector2(0.0, 0), new THREE.Vector2(0.92, 0), new THREE.Vector2(1, 0.04),
    new THREE.Vector2(0.97, 0.5), new THREE.Vector2(1, 0.86), new THREE.Vector2(0.62, 0.94),
    new THREE.Vector2(0.06, 1.0), new THREE.Vector2(0, 1.0)
  ];
  const g = new THREE.LatheGeometry(pts, 9);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.5, uv.getY(i) * 3);
  return g;
}

// Which torch each pooled light keeps. Cost is the distance to the player,
// with KEEP metres of credit for the torch a slot already owns: a rival has
// to be clearly (not proportionally) closer to take the slot, so a light never
// jumps while the ranking shuffles, and far torches are still replaced once
// the player walks towards new ones.
const KEEP = 3;
export function planLightSlots(slots, torches, px, pz, owned) {
  const dist = torches.map((tr) => Math.hypot(tr.x - px, tr.z - pz));
  const pairs = [];
  for (let s = 0; s < slots; s++) {
    for (let t = 0; t < torches.length; t++) {
      pairs.push({ s, t, cost: dist[t] - (owned[s] === t ? KEEP : 0) });
    }
  }
  pairs.sort((a, b) => a.cost - b.cost);
  const next = new Array(slots).fill(-1);
  const taken = new Uint8Array(torches.length);
  for (const p of pairs) {
    if (next[p.s] < 0 && !taken[p.t]) { next[p.s] = p.t; taken[p.t] = 1; }
  }
  return next;
}

export class Base {
  constructor({ scene, world, tex, audio }) {
    this.scene = scene;
    this.world = world;
    this.audio = audio;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.windows = [];
    this.gates = [];
    this.walls = WALLS;
    this.zoneOpen = ZONES.map((_, i) => i === 0);

    const bark = new THREE.MeshStandardMaterial({
      // the bark/plank textures are dark; lift the base colour to weathered timber
      map: tex.bark.map, normalMap: tex.bark.normalMap,
      roughnessMap: tex.bark.roughnessMap, aoMap: tex.bark.aoMap, aoMapIntensity: 0.8,
      color: new THREE.Color(0xb3a796).multiplyScalar(1.55), roughness: 0.92
    });
    const wood = new THREE.MeshStandardMaterial({
      map: tex.planks.map, normalMap: tex.planks.normalMap,
      roughnessMap: tex.planks.roughnessMap, aoMap: tex.planks.aoMap, aoMapIntensity: 0.85,
      color: new THREE.Color(0xd2bb9c).multiplyScalar(1.7), roughness: 0.85
    });
    // Painted iron: the metal set's metalness map makes worn scratches conductive
    // while the surrounding paint stays an insulator, so gate hardware picks
    // up the sky rather than reading as flat grey plastic.
    const iron = new THREE.MeshStandardMaterial({
      map: tex.metal.map, normalMap: tex.metal.normalMap,
      roughnessMap: tex.metal.roughnessMap, metalnessMap: tex.metal.metalnessMap,
      aoMap: tex.metal.aoMap, aoMapIntensity: 0.6,
      color: 0x8d9296, metalness: 0.75, roughness: 0.5
    });
    this.mats = { bark, wood, iron };

    this.buildPalisade();
    this.buildWindows();
    this.buildGates();
    this.buildTorches();
    this.buildMist();
  }

  // Torches beside every window (inside face) and on top of every gate post.
  // Flames are cheap sprites; a small pool of real point lights follows the
  // torches nearest the player so the windows are lit when zombies come.
  buildTorches() {
    const W = this.world;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 40, 2, 32, 34, 30);
    grd.addColorStop(0, 'rgba(255,250,220,1)');
    grd.addColorStop(0.25, 'rgba(255,190,80,0.9)');
    grd.addColorStop(0.6, 'rgba(255,90,20,0.35)');
    grd.addColorStop(1, 'rgba(255,40,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const flameMat = new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(2.2, 1.6, 1.1), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
    const haloMat = new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(0.5, 0.25, 0.08), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
    this.torchMats = [flameMat, haloMat];
    const stickGeo = new THREE.CylinderGeometry(0.028, 0.02, 0.55, 8);
    const headGeo = new THREE.CylinderGeometry(0.05, 0.035, 0.12, 8);
    const pitch = new THREE.MeshStandardMaterial({ color: 0x1c140e, roughness: 0.9, emissive: new THREE.Color(0.35, 0.1, 0.02) });
    this.torches = [];
    const add = (x, y, z, lean = null, light = null) => {
      const t = new THREE.Group();
      t.position.set(x, y, z);
      if (lean) { t.rotation.x = lean.x; t.rotation.z = lean.z; }
      const stick = new THREE.Mesh(stickGeo, this.mats.wood);
      stick.position.y = -0.22;
      const head = new THREE.Mesh(headGeo, pitch);
      head.position.y = 0.08;
      const flame = new THREE.Sprite(flameMat);
      flame.position.y = 0.26;
      flame.scale.set(0.32, 0.5, 1);
      const halo = new THREE.Sprite(haloMat);
      halo.position.y = 0.25;
      halo.scale.setScalar(1.8);
      t.add(stick, head, flame, halo);
      this.group.add(t);
      // the light sits where it lights both faces (window torches: in the
      // opening, so zombies clawing at the boards outside are lit too)
      const L = light || { x, z };
      this.torches.push({ x: L.x, y: y + 0.3, z: L.z, group: t, flame, halo, seed: Math.random() * 100 });
    };
    for (const w of this.windows) {
      // on the inner face of the left-hand post, leaning out slightly
      const p = Base.pt(w.seg, w.seg.a - 0.28, -0.32);
      const lp = Base.pt(w.seg, w.seg.a + 0.3, 0.35);
      const lean = { x: -w.nz * 0.25, z: w.nx * 0.25 };
      add(p.x, W.getHeight(p.x, p.z) + 2.05, p.z, lean, lp);
    }
    for (const gt of this.gates) {
      for (const t of [gt.seg.a - 0.12, gt.seg.b + 0.12]) {
        const p = Base.pt(gt.seg, t, 0);
        add(p.x, W.getHeight(p.x, p.z) + WALL_H + 1.05, p.z);
      }
    }
    // and one standing torch just inside every compound corner
    const seen = [];
    for (const z of ZONES) {
      for (const [x, cz] of [[z.x0 + 0.6, z.z0 + 0.6], [z.x1 - 0.6, z.z0 + 0.6], [z.x0 + 0.6, z.z1 - 0.6], [z.x1 - 0.6, z.z1 - 0.6]]) {
        if (seen.some(([a, b]) => Math.hypot(a - x, b - cz) < 3)) continue;
        seen.push([x, cz]);
        add(x, W.getHeight(x, cz) + 2.15, cz);
      }
    }
    this.lights = [];
    for (let i = 0; i < 8; i++) {
      // At 9 with decay 1.6 the pool had already fallen to the level of the
      // night sky light by 10 m (measured: it lifted the frame by 2 of 255 at
      // 16 m), so a torch you could see lit nothing around it. The kit in
      // TORCH keeps the pool above the moonlight out to ~20 m.
      const L = new THREE.PointLight(TORCH.color, 0, TORCH.distance, TORCH.decay);
      L.castShadow = false;
      this.scene.add(L);
      this.lights.push(L);
    }
    // One slot per light: which torch it owns and how bright it currently is.
    this.lightSlots = this.lights.map(() => ({ torch: -1, cur: 0 }));
  }

  // Low banks of night mist drifting just outside the walls: the dead come
  // out of it. Kept beyond the palisade so the view inside stays clear.
  buildMist() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const g = c.getContext('2d');
    let seed = 99;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 40; i++) {
      const x = 50 + rnd() * 156, y = 50 + rnd() * 40, r = 20 + rnd() * 26;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.16)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const tex = new THREE.CanvasTexture(c);
    this.mistMat = new THREE.SpriteMaterial({ map: tex, color: 0x5d6f8f, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.mist = [];
    for (let tries = 0; this.mist.length < 70 && tries < 3000; tries++) {
      const x = -60 + rnd() * 120, z = -60 + rnd() * 114;
      const d = zoneDistance(x, z);
      if (d < 4.5 || d > 18) continue;
      const s = new THREE.Sprite(this.mistMat);
      const w = 7 + rnd() * 6;
      s.scale.set(w, w * 0.32, 1);
      s.position.set(x, this.world.getHeight(x, z) + 0.7, z);
      s.visible = false;
      this.group.add(s);
      this.mist.push({ s, x, z, phase: rnd() * 6.28 });
    }
  }

  // night: 0 (day) .. 1 (full night); p: player position
  updateTorches(dt, night, p) {
    const on = THREE.MathUtils.smoothstep(night, 0.15, 0.55);
    const t = performance.now() * 0.001;
    this.mistMat.opacity = 0.55 * on;
    for (const m of this.mist) {
      m.s.visible = on > 0.02;
      m.s.position.x = m.x + Math.sin(t * 0.13 + m.phase) * 1.6;
      m.s.position.z = m.z + Math.cos(t * 0.1 + m.phase) * 1.2;
    }
    for (const tr of this.torches) {
      const f = 0.85 + Math.sin(t * 13 + tr.seed) * 0.08 + Math.sin(t * 29 + tr.seed * 2) * 0.06;
      tr.flame.visible = tr.halo.visible = on > 0.02;
      tr.flame.scale.set(0.3 * f, 0.5 * f * (0.9 + Math.sin(t * 17 + tr.seed) * 0.1), 1);
      tr.flicker = f;
    }
    // light the nearest torches (open compounds first)
    if (!p) return;
    // Hysteresis keeps each slot on its torch until a rival is clearly nearer,
    // and a slot that does move only moves while it is dark. Before this, the
    // straight distance sort re-parked a full-intensity light on a different
    // torch the frame the ranking shuffled - a torch popping on and out.
    const next = planLightSlots(this.lights.length, this.torches, p.x, p.z,
      this.lightSlots.map((s) => s.torch));
    // (lights stay "visible" with zero intensity by day: toggling visibility
    // would change the light count and recompile every material)
    for (let i = 0; i < this.lights.length; i++) {
      const slot = this.lightSlots[i];
      const L = this.lights[i];
      const target = on > 0.01 && next[i] >= 0 ? TORCH.intensity * on * this.torches[next[i]].flicker : 0;
      if (slot.torch !== next[i]) {
        // still parked on the torch it is leaving: fade out, swap in the dark
        slot.cur -= slot.cur * (1 - Math.exp(-dt * 9));
        if (slot.cur < 0.02) slot.torch = next[i];
      } else {
        slot.cur += (target - slot.cur) * (1 - Math.exp(-dt * 6));
      }
      const tr = slot.torch >= 0 ? this.torches[slot.torch] : null;
      if (tr) {
        L.position.set(tr.x, tr.y, tr.z);
        L.intensity = slot.cur;
      } else {
        L.intensity = 0;
      }
    }
  }

  // world point from a wall piece: `along` the wall, `off` along its normal
  static pt(w, along, off = 0) {
    const nx = w.inner >= 0 ? w.nx : w.axis === 'x' ? 1 : 0;
    const nz = w.inner >= 0 ? w.nz : w.axis === 'z' ? 1 : 0;
    return w.axis === 'x'
      ? { x: w.c + nx * off, z: along + nz * off }
      : { x: along + nx * off, z: w.c + nz * off };
  }

  buildPalisade() {
    const W = this.world;
    const logs = [];   // { x, y, z, r, h, tilt }
    const rails = [];  // { x, y, z, len, axis }
    let seed = 1;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const addLogs = (w, a, b, h0, h1) => {
      const n = Math.max(1, Math.round((b - a) / 0.3));
      for (let i = 0; i < n; i++) {
        const t = a + ((i + 0.5) / n) * (b - a);
        const p = Base.pt(w, t, (rnd() - 0.5) * 0.06);
        logs.push({ x: p.x, z: p.z, y: W.getHeight(p.x, p.z) - 0.3, r: 0.14 + rnd() * 0.04, h: h0 + rnd() * (h1 - h0), tilt: (rnd() - 0.5) * 0.06, yaw: rnd() * 6.28 });
      }
    };
    for (const w of WALLS) {
      if (w.type === 'wall') {
        addLogs(w, w.a, w.b, WALL_H + 0.25, WALL_H + 0.6);
        // two cross rails on the inside face
        const mid = (w.a + w.b) / 2;
        const p = Base.pt(w, mid, -0.2);
        const g = W.getHeight(p.x, p.z);
        for (const ry of [0.6, 1.95]) rails.push({ x: p.x, z: p.z, y: g + ry, len: w.b - w.a, axis: w.axis });
      } else if (w.type === 'window') {
        addLogs(w, w.a + 0.15, w.b - 0.15, SILL_H + 0.25, SILL_H + 0.35);
        // stout posts either side
        for (const t of [w.a - 0.05, w.b + 0.05]) {
          const p = Base.pt(w, t, 0);
          logs.push({ x: p.x, z: p.z, y: W.getHeight(p.x, p.z) - 0.3, r: 0.21, h: WALL_H + 0.75, tilt: 0, yaw: rnd() * 6.28 });
        }
        const p = Base.pt(w, (w.a + w.b) / 2, 0);
        const g = W.getHeight(p.x, p.z);
        rails.push({ x: p.x, z: p.z, y: g + SILL_H, len: w.b - w.a + 0.3, axis: w.axis, thick: 1.4 });
        rails.push({ x: p.x, z: p.z, y: g + WALL_H + 0.05, len: w.b - w.a + 0.5, axis: w.axis, thick: 1.3 });
      } else if (w.type === 'gate') {
        for (const t of [w.a - 0.12, w.b + 0.12]) {
          const p = Base.pt(w, t, 0);
          logs.push({ x: p.x, z: p.z, y: W.getHeight(p.x, p.z) - 0.3, r: 0.24, h: WALL_H + 1.1, tilt: 0, yaw: rnd() * 6.28 });
        }
        const p = Base.pt(w, (w.a + w.b) / 2, 0);
        rails.push({ x: p.x, z: p.z, y: W.getHeight(p.x, p.z) + WALL_H + 0.45, len: w.b - w.a + 0.7, axis: w.axis, thick: 1.6 });
      }
    }
    const dummy = new THREE.Object3D();
    const logMesh = new THREE.InstancedMesh(logGeometry(), this.mats.bark, logs.length);
    logs.forEach((l, i) => {
      dummy.position.set(l.x, l.y, l.z);
      dummy.rotation.set(l.tilt, l.yaw, l.tilt * 0.7);
      dummy.scale.set(l.r, l.h + 0.3, l.r);
      dummy.updateMatrix();
      logMesh.setMatrixAt(i, dummy.matrix);
    });
    logMesh.castShadow = logMesh.receiveShadow = true;
    logMesh.computeBoundingSphere();
    this.group.add(logMesh);

    const railGeo = new THREE.BoxGeometry(1, 0.17, 0.13);
    const railMesh = new THREE.InstancedMesh(railGeo, this.mats.wood, rails.length);
    rails.forEach((r, i) => {
      dummy.position.set(r.x, r.y, r.z);
      dummy.rotation.set(0, r.axis === 'x' ? Math.PI / 2 : 0, 0);
      dummy.scale.set(r.len, r.thick || 1, r.thick || 1);
      dummy.updateMatrix();
      railMesh.setMatrixAt(i, dummy.matrix);
    });
    railMesh.castShadow = railMesh.receiveShadow = true;
    railMesh.computeBoundingSphere();
    this.group.add(railMesh);
  }

  buildWindows() {
    const W = this.world;
    const wins = WALLS.filter((w) => w.type === 'window');
    this.boardMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(WINDOW_W + 0.45, 0.18, 0.05), this.mats.wood, wins.length * BOARDS);
    this.boardMesh.castShadow = true;
    this.boardMesh.receiveShadow = true;
    this.boardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.boardMesh.frustumCulled = false;
    this.group.add(this.boardMesh);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    wins.forEach((w, wi) => {
      const mid = (w.a + w.b) / 2;
      const c = Base.pt(w, mid, 0);
      const ground = W.getHeight(c.x, c.z);
      const out = Base.pt(w, mid, 0.85);
      const inn = Base.pt(w, mid, -0.9);
      const yawWall = w.axis === 'x' ? Math.PI / 2 : 0; // box length along the wall
      const win = {
        seg: w, zone: w.inner, x: c.x, z: c.z, y: ground,
        nx: w.nx, nz: w.nz,
        spawn: { x: c.x + w.nx * WINDOW_APPROACH, z: c.z + w.nz * WINDOW_APPROACH },
        spawns: 0,
        out: new THREE.Vector3(out.x, W.getHeight(out.x, out.z), out.z),
        in: new THREE.Vector3(inn.x, W.getHeight(inn.x, inn.z), inn.z),
        boards: [], busy: null
      };
      for (let k = 0; k < BOARDS; k++) {
        const slot = Base.pt(w, mid + (rnd() - 0.5) * 0.12, 0.24 + k * 0.012);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yawWall, (rnd() - 0.5) * 0.28));
        win.boards.push({
          index: wi * BOARDS + k, present: true, anim: null,
          pos: new THREE.Vector3(slot.x, ground + 1.12 + k * 0.27 + (rnd() - 0.5) * 0.05, slot.z), quat: q
        });
      }
      this.windows.push(win);
    });
    this.refreshBoards(true);
  }

  buildGates() {
    const W = this.world;
    const plankParts = [];
    const ironParts = [];
    const leafW = GATE_W / 2 - 0.06;
    const H = 2.45;
    for (let i = 0; i < 5; i++) {
      const b = new THREE.BoxGeometry(leafW / 5 - 0.015, H - (i % 2) * 0.08, 0.07);
      b.translate((i + 0.5) * (leafW / 5), H / 2, 0);
      plankParts.push(b);
    }
    for (const y of [0.45, 1.95]) {
      const b = new THREE.BoxGeometry(leafW, 0.2, 0.06);
      b.translate(leafW / 2, y, 0.065);
      plankParts.push(b);
      const band = new THREE.BoxGeometry(leafW * 0.55, 0.08, 0.02);
      band.translate(leafW * 0.275, y, -0.045);
      ironParts.push(band);
    }
    const diag = new THREE.BoxGeometry(Math.hypot(leafW, 1.5), 0.17, 0.05);
    diag.rotateZ(Math.atan2(1.5, leafW));
    diag.translate(leafW / 2, 1.2, 0.065);
    plankParts.push(diag);
    const plankGeo = mergeGeometries(plankParts);
    const ironGeo = mergeGeometries(ironParts);

    GATES.forEach((g, gi) => {
      const w = WALLS.find((p) => p.type === 'gate' && p.gate === gi);
      const mid = (w.a + w.b) / 2;
      const c = Base.pt(w, mid, 0);
      const ground = W.getHeight(c.x, c.z);
      const grp = new THREE.Group();
      grp.position.set(c.x, ground, c.z);
      grp.rotation.y = w.axis === 'x' ? -Math.PI / 2 : 0; // local +x runs along the wall
      this.group.add(grp);
      grp.updateMatrixWorld(true);
      const a = zoneIndex(g.a), b = zoneIndex(g.b);
      // which local-z side zone b is on (doors swing into the new area)
      const zb = ZONES[b];
      const bc = new THREE.Vector3((zb.x0 + zb.x1) / 2, 0, (zb.z0 + zb.z1) / 2);
      const local = grp.worldToLocal(bc.clone().setY(ground));
      const swing = local.z > 0 ? 1 : -1;
      const leaves = [-1, 1].map((side) => {
        const pivot = new THREE.Group();
        pivot.position.set(side * (GATE_W / 2 - 0.02), 0.04, 0);
        const leaf = new THREE.Group();
        leaf.scale.x = -side; // left leaf extends +x, right leaf -x
        const m1 = new THREE.Mesh(plankGeo, this.mats.wood);
        const m2 = new THREE.Mesh(ironGeo, this.mats.iron);
        m1.castShadow = m2.castShadow = true;
        m1.receiveShadow = true;
        leaf.add(m1, m2);
        pivot.add(leaf);
        grp.add(pivot);
        return { pivot, side };
      });
      const tag = label(ZONES[b].name, '', '#ffe9b0');
      tag.position.y = 3.55;
      tag.scale.set(2.6, 0.82, 1);
      grp.add(tag);
      const gate = {
        def: g, index: gi, seg: w, a, b, x: c.x, z: c.z, y: ground, grp, leaves, swing, tag,
        open: false, openT: 0
      };
      this.setGateLabel(gate, 0);
      this.gates.push(gate);
    });
  }

  setGateLabel(gate, round, players = 1) {
    const g = gate.def;
    const needPlayers = players < g.minPlayers;
    const sealed = needPlayers || (g.round && round < g.round);
    const key = needPlayers ? `team${g.minPlayers}` : sealed ? `s${g.round}` : `p${g.price}`;
    if (gate.tagKey === key) return;
    gate.tagKey = key;
    const t = label(ZONES[gate.b].name, needPlayers ? `${g.minPlayers} players required` : sealed ? `Sealed until round ${g.round}` : `${g.price}  ·  open gate`, sealed ? '#c9b8a8' : '#ffe9b0');
    gate.tag.material.map.dispose();
    gate.tag.material.map = t.material.map;
    gate.tag.material.needsUpdate = true;
  }

  // --- state ------------------------------------------------------------------
  reset() {
    this.zoneOpen = ZONES.map((_, i) => i === 0);
    for (const g of this.gates) {
      g.open = false;
      g.openT = 0;
      g.seg.open = false;
      g.tag.visible = true;
      this.setGateLabel(g, 0);
      for (const l of g.leaves) l.pivot.rotation.y = 0;
    }
    for (const w of this.windows) {
      w.busy = null;
      w.spawns = 0;
      for (const b of w.boards) { b.present = true; b.anim = null; }
    }
    this.refreshBoards(true);
  }

  openGate(gate) {
    gate.open = true;
    gate.seg.open = true;
    gate.tag.visible = false;
    this.zoneOpen[gate.a] = true;
    this.zoneOpen[gate.b] = true;
    this.audio.gateOpen?.();
  }

  boardsLeft(win) {
    let n = 0;
    for (const b of win.boards) if (b.present) n++;
    return n;
  }

  // A zombie rips the next board off (top first). Returns true if one came off.
  tearBoard(win) {
    for (let k = win.boards.length - 1; k >= 0; k--) {
      const b = win.boards[k];
      if (!b.present) continue;
      b.present = false;
      const spin = (Math.random() - 0.5) * 6;
      b.anim = {
        type: 'tear', t: 0, p: b.pos.clone(),
        v: new THREE.Vector3(win.nx * (2.2 + Math.random()), 1.5 + Math.random(), win.nz * (2.2 + Math.random())),
        q: b.quat.clone(), w: new THREE.Vector3(Math.random() * 4, spin, Math.random() * 4)
      };
      const lp = this.listener;
      const d = lp ? Math.hypot(lp.x - win.x, lp.z - win.z) : 10;
      this.audio.boardBreak?.(Math.max(0.08, 1 - d / 40));
      return true;
    }
    return false;
  }

  // The player nails one board back. Returns true if one went up.
  repairBoard(win) {
    for (const b of win.boards) {
      if (b.present) continue;
      b.present = true;
      b.anim = { type: 'fix', t: 0, p: win.in.clone().setY(win.y + 0.4) };
      this.audio.boardFix?.();
      return true;
    }
    return false;
  }

  activeWindows() {
    return this.windows.filter((w) => this.zoneOpen[w.zone]);
  }

  // Rotate through the usable windows before favoring one a second time.
  pickWindow(p, random = Math.random) {
    const active = this.activeWindows();
    const leastUsed = Math.min(...active.map((w) => w.spawns));
    const list = active.filter((w) => w.spawns === leastUsed);
    if (!list.length) return null;
    const ws = list.map((w) => 1 / Math.pow(1 + Math.hypot(w.x - p.x, w.z - p.z) / 12, 2.2));
    let r = random() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < list.length; i++) { r -= ws[i]; if (r <= 0) return list[i]; }
    return list[list.length - 1];
  }

  nearestWindow(p) {
    let best = null, bd = Infinity;
    for (const w of this.activeWindows()) {
      const d = Math.hypot(w.out.x - p.x, w.out.z - p.z);
      if (d < bd) { bd = d; best = w; }
    }
    return best;
  }

  // Next gate on the way from zone a to zone b through open gates (BFS).
  route(a, b) {
    if (a === b || a < 0 || b < 0) return null;
    const prev = new Map([[a, null]]);
    const q = [a];
    while (q.length) {
      const z = q.shift();
      if (z === b) break;
      for (const g of this.gates) {
        if (!g.open) continue;
        const n = g.a === z ? g.b : g.b === z ? g.a : -1;
        if (n < 0 || prev.has(n)) continue;
        prev.set(n, { z, g });
        q.push(n);
      }
    }
    if (!prev.has(b)) return null;
    let cur = b, step = prev.get(b);
    while (step && step.z !== a) { cur = step.z; step = prev.get(cur); }
    if (!step) return null;
    const g = step.g;
    const next = cur;
    const zn = ZONES[next];
    const into = new THREE.Vector3((zn.x0 + zn.x1) / 2 - g.x, 0, (zn.z0 + zn.z1) / 2 - g.z);
    if (g.seg.axis === 'x') into.set(Math.sign(into.x), 0, 0); else into.set(0, 0, Math.sign(into.z));
    return { gate: g, into };
  }

  zoneAt(x, z) { return zoneAt(x, z); }

  // What the player can use nearby: a closed gate, or a window to rebuild.
  interactable(p) {
    let best = null, bd = Infinity;
    for (const g of this.gates) {
      if (g.open) continue;
      const pz = zoneAt(p.x, p.z);
      if (!this.zoneOpen[pz]) continue;
      const d = Math.hypot(p.x - g.x, p.z - g.z);
      if (d < 2.8 && d < bd) { bd = d; best = { kind: 'gate', gate: g, d }; }
    }
    for (const w of this.windows) {
      if (!this.zoneOpen[w.zone]) continue;
      const d = Math.hypot(p.x - w.in.x, p.z - w.in.z);
      if (d < 1.9 && d < bd && this.boardsLeft(w) < BOARDS) { bd = d; best = { kind: 'window', win: w, d }; }
    }
    return best;
  }

  // --- per frame ------------------------------------------------------------------
  update(dt, round, players) {
    for (const g of this.gates) {
      if (!g.open) { this.setGateLabel(g, round, players); continue; }
      if (g.openT < 1) {
        g.openT = Math.min(1, g.openT + dt / 1.3);
        const k = 1 - Math.pow(1 - g.openT, 3);
        for (const l of g.leaves) l.pivot.rotation.y = l.side * g.swing * 1.75 * k;
      }
    }
    let dirty = false;
    for (const w of this.windows) {
      for (const b of w.boards) {
        if (!b.anim) continue;
        b.anim.t += dt;
        dirty = true;
        if (b.anim.t < 0) continue; // staggered rebuild: waiting its turn
        if (b.anim.type === 'tear' && b.anim.t > 1.4) b.anim = null;
        else if (b.anim.type === 'fix' && b.anim.t > 0.28) b.anim = null;
        else if (b.anim.type === 'tear') {
          const a = b.anim;
          a.v.y -= 9.8 * dt;
          a.p.addScaledVector(a.v, dt);
          const gy = this.world.getHeight(a.p.x, a.p.z) + 0.05;
          if (a.p.y < gy) { a.p.y = gy; a.v.multiplyScalar(0.3); a.v.y = Math.abs(a.v.y) * 0.2; }
          const dq = new THREE.Quaternion().setFromEuler(new THREE.Euler(a.w.x * dt, a.w.y * dt, a.w.z * dt));
          a.q.multiply(dq);
        }
      }
    }
    if (dirty) this.refreshBoards();
  }

  refreshBoards(force = false) {
    const m = new THREE.Matrix4();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    for (const w of this.windows) {
      for (const b of w.boards) {
        if (b.anim?.type === 'tear') {
          const k = Math.max(0, 1 - Math.max(0, b.anim.t - 0.9) / 0.5);
          m.compose(b.anim.p, b.anim.q, s.set(k, k, k));
        } else if (b.anim?.type === 'fix') {
          const k = THREE.MathUtils.clamp(b.anim.t / 0.28, 0, 1);
          const e = 1 - Math.pow(1 - k, 3);
          p.copy(b.anim.p).lerp(b.pos, e);
          m.compose(p, b.quat, s.set(1, 1, 1));
        } else {
          m.compose(b.pos, b.quat, s.set(b.present ? 1 : 0, b.present ? 1 : 0, b.present ? 1 : 0));
        }
        this.boardMesh.setMatrixAt(b.index, m);
      }
    }
    this.boardMesh.instanceMatrix.needsUpdate = true;
  }
}
