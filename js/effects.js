// Pooled visual effects: particles (blood, dirt, sparks, plasma), bullet
// tracers (camera-facing streaks) and explosion flash spheres. Every entity
// lives in a fixed typed-array pool addressed by a ring cursor, so an
// explosion costs zero allocations and no shader program is built mid-round.
import * as THREE from 'three';

const MAX_PARTICLES = 1200;
const MAX_TRACERS = 48;
const MAX_FLASHES = 8;
// Tracer corner table: which end of the streak each vertex is, and how bright.
const CORNER_SIGN = [1, -1, 1, -1];
const CORNER_LIGHT = [0.15, 0.15, 1, 1];

const PARTICLE_VERT = `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * (520.0 / max(-mv.z, 0.1));
  gl_Position = projectionMatrix * mv;
}`;

const PARTICLE_FRAG = `
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = dot(c, c);
  if (d > 0.25) discard;
  float a = vAlpha * smoothstep(0.25, 0.05, d);
  gl_FragColor = vec4(vColor, a);
}`;

// One pool per buffer: state for the simulation step lives side by side so
// nothing is boxed into objects, and dead slots are free instead of spliced.
const POOL_FIELDS = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'r', 'g', 'b', 's', 't', 'life', 'grav', 'drag'];
// Tracers store endpoints; flashes store centre + radius, which is what the
// billboard and the sphere need.
const TRACER_FIELDS = ['ax', 'ay', 'az', 'bx', 'by', 'bz', 'cr', 'cg', 'cb', 't', 'life', 'width'];

function makePool(capacity, fields) {
  const pool = { capacity, cursor: 0, alive: new Uint8Array(capacity) };
  for (const f of fields) pool[f] = new Float32Array(capacity);
  return pool;
}

export class Effects {
  constructor(scene, camera) {
    this.camera = camera;
    this.group = new THREE.Group();
    scene.add(this.group);

    // --- particles (two layers: normal-blended + additive glow)
    this.layers = [false, true].map((additive) => {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(MAX_PARTICLES * 3);
      const col = new Float32Array(MAX_PARTICLES * 3);
      const size = new Float32Array(MAX_PARTICLES);
      const alpha = new Float32Array(MAX_PARTICLES);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
      const mat = new THREE.ShaderMaterial({
        vertexShader: PARTICLE_VERT, fragmentShader: PARTICLE_FRAG,
        transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        fog: false
      });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false; // rebuilt around whatever is on screen
      pts.renderOrder = additive ? 7 : 5;
      this.group.add(pts);
      return { geo, pos, col, size, alpha, pts, pool: makePool(MAX_PARTICLES, POOL_FIELDS) };
    });

    // --- tracers: quads rebuilt each frame
    const tGeo = new THREE.BufferGeometry();
    this.tPos = new Float32Array(MAX_TRACERS * 4 * 3);
    this.tCol = new Float32Array(MAX_TRACERS * 4 * 3);
    const idx = [];
    for (let i = 0; i < MAX_TRACERS; i++) {
      const b = i * 4;
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    tGeo.setIndex(idx);
    tGeo.setAttribute('position', new THREE.BufferAttribute(this.tPos, 3).setUsage(THREE.DynamicDrawUsage));
    tGeo.setAttribute('color', new THREE.BufferAttribute(this.tCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.tGeo = tGeo;
    this.tracerMesh = new THREE.Mesh(tGeo, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, fog: false
    }));
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.renderOrder = 6;
    this.group.add(this.tracerMesh);
    this.tracerPool = makePool(MAX_TRACERS, TRACER_FIELDS);

    // --- explosion flashes: a fixed set of spheres. Materials are made once
    // here so a blast never allocates a MeshBasicMaterial (which would hand
    // three a fresh material to look up, and a hidden sphere costs nothing).
    this.flashGeo = new THREE.SphereGeometry(1, 16, 12);
    this.flashPool = [];
    for (let i = 0; i < MAX_FLASHES; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
        depthWrite: false, fog: false
      });
      const m = new THREE.Mesh(this.flashGeo, material);
      m.visible = false;
      m.renderOrder = 6;
      this.group.add(m);
      this.flashPool.push({ m, t: 0, life: 0, radius: 0 });
    }

    // Scratch objects for the update loops: no allocation per tracer or particle.
    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._head = new THREE.Vector3();
    this._tail = new THREE.Vector3();
    this._side = new THREE.Vector3();
    this._flashColor = new THREE.Color();
  }

  emit(p, opts = {}) {
    const {
      count = 10, color = [0.5, 0.02, 0.02], colorJitter = 0.15, speed = 3, spread = 1, dir = null,
      size = 0.06, sizeJitter = 0.5, life = 0.6, gravity = 9.8, additive = false, drag = 1.5, up = 1
    } = opts;
    const L = this.layers[additive ? 1 : 0];
    const P = L.pool, n = P.capacity;
    // Reuse a scratch vector instead of building one per particle.
    const v = this._v;
    for (let i = 0; i < count; i++) {
      // The cursor overwrites the oldest slot, which is what shift() did.
      const k = P.cursor;
      P.cursor = (P.cursor + 1) % n;
      v.randomDirection().multiplyScalar(spread);
      if (dir) v.addScaledVector(dir, 1.2);
      v.y += up * 0.6;
      v.normalize().multiplyScalar(speed * (0.4 + Math.random() * 0.8));
      const j = 1 + (Math.random() - 0.5) * colorJitter * 2;
      P.x[k] = p.x; P.y[k] = p.y; P.z[k] = p.z;
      P.vx[k] = v.x; P.vy[k] = v.y; P.vz[k] = v.z;
      P.r[k] = color[0] * j; P.g[k] = color[1] * j; P.b[k] = color[2] * j;
      P.s[k] = size * (1 + (Math.random() - 0.5) * sizeJitter * 2);
      P.t[k] = 0;
      P.life[k] = life * (0.6 + Math.random() * 0.8);
      P.grav[k] = gravity;
      P.drag[k] = drag;
      P.alive[k] = 1;
    }
  }

  blood(p, dir, big = false) {
    this.emit(p, { count: big ? 34 : 14, color: [0.42, 0.015, 0.01], speed: big ? 5 : 3.2, dir, spread: 0.8, size: big ? 0.09 : 0.065, life: 0.7 });
    this.emit(p, { count: big ? 10 : 4, color: [0.2, 0.01, 0.01], speed: 1.2, dir, size: 0.16, life: 0.45, gravity: 2 });
  }

  dirt(p, normal = null) {
    this.emit(p, { count: 10, color: [0.28, 0.22, 0.15], speed: 3, dir: normal, size: 0.06, life: 0.6 });
    this.emit(p, { count: 4, color: [0.5, 0.45, 0.38], speed: 0.8, dir: normal, size: 0.25, life: 0.7, gravity: -0.4, drag: 2.5 });
  }

  sparks(p) {
    this.emit(p, { count: 8, color: [3, 1.8, 0.6], speed: 5, size: 0.035, life: 0.25, additive: true, gravity: 6 });
  }

  plasmaBurst(p, radius = 3.5) {
    this.emit(p, { count: 60, color: [0.5, 3, 0.9], speed: radius * 3, size: 0.12, life: 0.55, additive: true, gravity: 0, drag: 3 });
    this.emit(p, { count: 20, color: [1.5, 3, 1.5], speed: radius, size: 0.35, life: 0.4, additive: true, gravity: -1, drag: 3 });
    this.flash(p, radius, this._flashColor.setRGB(0.6, 3, 1.0));
  }

  explosion(p, radius = 4) {
    this.emit(p, { count: 50, color: [3, 1.4, 0.4], speed: radius * 3, size: 0.12, life: 0.5, additive: true, gravity: 2, drag: 2.5 });
    this.emit(p, { count: 18, color: [0.15, 0.13, 0.12], speed: radius, size: 0.8, life: 1.4, gravity: -1.5, drag: 2 });
    this.flash(p, radius, this._flashColor.setRGB(3, 1.6, 0.6));
  }

  flash(p, radius, color) {
    // Take a free sphere, else recycle the one closest to finishing.
    let best = null, bestK = -1;
    for (const f of this.flashPool) {
      if (f.life <= 0 || f.t >= f.life) { best = f; break; }
      const k = f.t / f.life;
      if (k > bestK) { bestK = k; best = f; }
    }
    best.m.position.copy(p);
    best.m.material.color.copy(color);
    best.t = 0;
    best.life = 0.25;
    best.radius = radius;
    best.m.visible = true;
  }

  tracer(from, to, color = [2.2, 1.6, 0.8], width = 0.025, life = 0.07) {
    const P = this.tracerPool, k = P.cursor;
    P.cursor = (P.cursor + 1) % P.capacity;
    P.ax[k] = from.x; P.ay[k] = from.y; P.az[k] = from.z;
    P.bx[k] = to.x; P.by[k] = to.y; P.bz[k] = to.z;
    P.cr[k] = color[0]; P.cg[k] = color[1]; P.cb[k] = color[2];
    P.width[k] = width;
    P.t[k] = 0;
    P.life[k] = life;
    P.alive[k] = 1;
  }

  update(dt) {
    // particles
    for (const L of this.layers) {
      const P = L.pool, n = P.capacity;
      let w = 0;
      for (let k = 0; k < n; k++) {
        if (!P.alive[k]) continue;
        P.t[k] += dt;
        if (P.t[k] >= P.life[k]) { P.alive[k] = 0; continue; }
        const d = Math.exp(-P.drag[k] * dt);
        P.vx[k] *= d; P.vz[k] *= d; P.vy[k] = P.vy[k] * d - P.grav[k] * dt;
        P.x[k] += P.vx[k] * dt; P.y[k] += P.vy[k] * dt; P.z[k] += P.vz[k] * dt;
        const o = w * 3;
        L.pos[o] = P.x[k]; L.pos[o + 1] = P.y[k]; L.pos[o + 2] = P.z[k];
        L.col[o] = P.r[k]; L.col[o + 1] = P.g[k]; L.col[o + 2] = P.b[k];
        L.size[w] = P.s[k];
        L.alpha[w] = 1 - (P.t[k] / P.life[k]) ** 2;
        w++;
      }
      L.geo.setDrawRange(0, w);
      for (const a of ['position', 'aColor', 'aSize', 'aAlpha']) L.geo.attributes[a].needsUpdate = true;
      L.pts.visible = w > 0;
    }

    // tracers: billboarded quads facing the camera
    const cam = this.camera.position;
    const head = this._head, tail = this._tail, side = this._side, toCam = this._w;
    this.tPos.fill(0);
    this.tCol.fill(0);
    const T = this.tracerPool;
    let used = 0;
    for (let k = 0; k < T.capacity; k++) {
      if (!T.alive[k]) continue;
      T.t[k] += dt;
      if (T.t[k] >= T.life[k]) { T.alive[k] = 0; continue; }
      const age = T.t[k] / T.life[k];
      const fade = 1 - age;
      // The streak travels: its tail chases the head toward the impact.
      const ht = Math.min(1, 0.35 + (1 - fade) * 1.2);
      head.set(T.ax[k] + (T.bx[k] - T.ax[k]) * ht,
        T.ay[k] + (T.by[k] - T.ay[k]) * ht,
        T.az[k] + (T.bz[k] - T.az[k]) * ht);
      const tl = Math.max(0, (1 - fade) * 1.1 - 0.05);
      tail.set(T.ax[k] + (T.bx[k] - T.ax[k]) * tl,
        T.ay[k] + (T.by[k] - T.ay[k]) * tl,
        T.az[k] + (T.bz[k] - T.az[k]) * tl);
      toCam.copy(cam).sub(head);
      side.copy(head).sub(tail).cross(toCam).normalize().multiplyScalar(T.width[k]);
      // corner intensity per vertex: the head end is brighter than the tail
      this.writeTracer(used, head, tail, side, T, k, fade);
      used++;
    }
    this.tGeo.attributes.position.needsUpdate = true;
    this.tGeo.attributes.color.needsUpdate = true;
    this.tracerMesh.visible = used > 0;

    // explosion flashes
    for (const f of this.flashPool) {
      if (f.life <= 0) continue;
      f.t += dt;
      const k = f.t / f.life;
      if (k >= 1) {
        f.life = 0;
        f.m.visible = false;
        f.m.material.opacity = 0;
        continue;
      }
      f.m.scale.setScalar(f.radius * (0.3 + k * 0.9));
      f.m.material.opacity = 0.8 * (1 - k);
    }
  }

  // One tracer's four corners into the shared quad buffer. Vertex order matches
  // the index buffer: tail±side then head±side, the head end lit brighter.
  writeTracer(slot, head, tail, side, T, k, fade) {
    for (let j = 0; j < 4; j++) {
      const pt = j < 2 ? tail : head;
      const sgn = CORNER_SIGN[j];
      const o = (slot * 4 + j) * 3;
      this.tPos[o] = pt.x + side.x * sgn;
      this.tPos[o + 1] = pt.y + side.y * sgn;
      this.tPos[o + 2] = pt.z + side.z * sgn;
      const lit = CORNER_LIGHT[j] * fade;
      this.tCol[o] = T.cr[k] * lit;
      this.tCol[o + 1] = T.cg[k] * lit;
      this.tCol[o + 2] = T.cb[k] * lit;
    }
  }
}
