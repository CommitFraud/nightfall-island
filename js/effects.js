// Pooled visual effects: particles (blood, dirt, sparks, plasma), bullet
// tracers (camera-facing streaks) and explosion flashes.
import * as THREE from 'three';

const MAX_PARTICLES = 1200;
const MAX_TRACERS = 48;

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
        vertexShader: PARTICLE_VERT,
        fragmentShader: PARTICLE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
      });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      pts.renderOrder = 5;
      this.group.add(pts);
      return { geo, pos, col, size, alpha, list: [], pts };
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
    this.tracers = [];

    // --- explosion flash spheres
    this.flashes = [];
    this.flashGeo = new THREE.SphereGeometry(1, 16, 12);
    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
  }

  emit(p, opts = {}) {
    const {
      count = 10, color = [0.5, 0.02, 0.02], colorJitter = 0.15, speed = 3, spread = 1, dir = null,
      size = 0.06, sizeJitter = 0.5, life = 0.6, gravity = 9.8, additive = false, drag = 1.5, up = 1
    } = opts;
    const layer = this.layers[additive ? 1 : 0];
    for (let i = 0; i < count; i++) {
      if (layer.list.length >= MAX_PARTICLES) layer.list.shift();
      const v = new THREE.Vector3().randomDirection().multiplyScalar(spread);
      if (dir) v.addScaledVector(dir, 1.2);
      v.y += up * 0.6;
      v.normalize().multiplyScalar(speed * (0.4 + Math.random() * 0.8));
      const j = 1 + (Math.random() - 0.5) * colorJitter * 2;
      layer.list.push({
        x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z,
        r: color[0] * j, g: color[1] * j, b: color[2] * j,
        s: size * (1 + (Math.random() - 0.5) * sizeJitter * 2),
        t: 0, life: life * (0.6 + Math.random() * 0.8), grav: gravity, drag
      });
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
    this.flash(p, radius, new THREE.Color(0.6, 3, 1.0));
  }

  explosion(p, radius = 4) {
    this.emit(p, { count: 50, color: [3, 1.4, 0.4], speed: radius * 3, size: 0.12, life: 0.5, additive: true, gravity: 2, drag: 2.5 });
    this.emit(p, { count: 18, color: [0.15, 0.13, 0.12], speed: radius, size: 0.8, life: 1.4, gravity: -1.5, drag: 2 });
    this.flash(p, radius, new THREE.Color(3, 1.6, 0.6));
  }

  flash(p, radius, color) {
    const m = new THREE.Mesh(this.flashGeo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    }));
    m.position.copy(p);
    this.group.add(m);
    this.flashes.push({ m, t: 0, life: 0.25, radius });
  }

  tracer(from, to, color = [2.2, 1.6, 0.8], width = 0.025, life = 0.07) {
    if (this.tracers.length >= MAX_TRACERS) this.tracers.shift();
    this.tracers.push({ a: from.clone(), b: to.clone(), color, width, t: 0, life });
  }

  update(dt) {
    // particles
    for (const L of this.layers) {
      let n = 0;
      for (let i = L.list.length - 1; i >= 0; i--) {
        const q = L.list[i];
        q.t += dt;
        if (q.t >= q.life) { L.list.splice(i, 1); continue; }
        const d = Math.exp(-q.drag * dt);
        q.vx *= d; q.vz *= d; q.vy = q.vy * d - q.grav * dt;
        q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      }
      for (const q of L.list) {
        L.pos[n * 3] = q.x; L.pos[n * 3 + 1] = q.y; L.pos[n * 3 + 2] = q.z;
        L.col[n * 3] = q.r; L.col[n * 3 + 1] = q.g; L.col[n * 3 + 2] = q.b;
        L.size[n] = q.s;
        L.alpha[n] = 1 - (q.t / q.life) ** 2;
        n++;
      }
      L.geo.setDrawRange(0, n);
      for (const k of ['position', 'aColor', 'aSize', 'aAlpha']) L.geo.attributes[k].needsUpdate = true;
      L.pts.visible = n > 0;
    }

    // tracers: billboarded quads facing the camera
    const cam = this.camera.position;
    const side = this._v;
    const toCam = this._w;
    this.tPos.fill(0);
    this.tCol.fill(0);
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.t += dt;
      if (t.t >= t.life) this.tracers.splice(i, 1);
    }
    this.tracers.forEach((t, i) => {
      const k = 1 - t.t / t.life;
      // The streak travels: its tail chases the head toward the impact.
      const head = t.a.clone().lerp(t.b, Math.min(1, 0.35 + (1 - k) * 1.2));
      const tail = t.a.clone().lerp(t.b, Math.max(0, (1 - k) * 1.1 - 0.05));
      toCam.copy(cam).sub(head);
      side.copy(head).sub(tail).cross(toCam).normalize().multiplyScalar(t.width);
      const P = [tail.clone().add(side), tail.clone().sub(side), head.clone().add(side), head.clone().sub(side)];
      const C = [0.15, 0.15, 1, 1];
      for (let j = 0; j < 4; j++) {
        this.tPos.set([P[j].x, P[j].y, P[j].z], (i * 4 + j) * 3);
        this.tCol.set([t.color[0] * k * C[j], t.color[1] * k * C[j], t.color[2] * k * C[j]], (i * 4 + j) * 3);
      }
    });
    this.tGeo.attributes.position.needsUpdate = true;
    this.tGeo.attributes.color.needsUpdate = true;
    this.tracerMesh.visible = this.tracers.length > 0;

    // explosion flashes
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.t += dt;
      const k = f.t / f.life;
      if (k >= 1) {
        this.group.remove(f.m);
        f.m.material.dispose();
        this.flashes.splice(i, 1);
        continue;
      }
      f.m.scale.setScalar(f.radius * (0.3 + k * 0.9));
      f.m.material.opacity = 0.8 * (1 - k);
    }
  }
}
