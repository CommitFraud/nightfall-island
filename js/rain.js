// Rain: a camera-locked curtain of streaked points, plus splash flecks on
// close ground. Points are skipped by the SSAO depth pass, so rain never
// stamps occlusion onto the scene (see js/three-SSAOPass.js).
import * as THREE from 'three';
import { mulberry32 } from './noise.js';

const BOX = 30;         // metres of curtain radius around the camera
const TOP = 26;         // height the drops fall from
const FLOOR = -6;       // below the camera: recycled instead of dug through
const MAX_DROPS = 9000;

export function createRain() {
  const rnd = mulberry32(0x51ec7b31);

  // A drop is a thin vertical streak, so the sprite is drawn tall and narrow
  // inside a square point; falling fast, the smear reads as rain, not dots.
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 64);
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.85)');
  grd.addColorStop(0.6, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(2, 0, 4, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;

  const pos = new Float32Array(MAX_DROPS * 3);
  const vel = new Float32Array(MAX_DROPS);   // per-drop fall speed (m/s)
  const spin = new Float32Array(MAX_DROPS);  // small per-drop phase for sway
  for (let i = 0; i < MAX_DROPS; i++) {
    pos[i * 3] = (rnd() * 2 - 1) * BOX;
    pos[i * 3 + 1] = FLOOR + rnd() * (TOP - FLOOR);
    pos[i * 3 + 2] = (rnd() * 2 - 1) * BOX;
    vel[i] = 22 + rnd() * 16;
    spin[i] = rnd() * Math.PI * 2;
  }
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(pos, 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr);

  const material = new THREE.PointsMaterial({
    map: tex, color: 0xb9c8e0, size: 0.14, sizeAttenuation: true,
    transparent: true, depthWrite: false, opacity: 0, fog: true
  });
  const points = new THREE.Points(geo, material);
  // The curtain is always around the viewer, so the build-time bounding sphere
  // would cull it as soon as the camera moved.
  points.frustumCulled = false;
  points.visible = false;

  return {
    points, material,

    // level: 0..1 rain intensity. Only the first `count` drops are drawn,
    // which is what makes a squall build up and thin out.
    update(dt, camPos, level, windX = 0, windZ = 0) {
      points.visible = level > 0.015;
      if (!points.visible) return;
      const count = Math.round(MAX_DROPS * Math.min(1, level));
      geo.setDrawRange(0, count);
      material.opacity = 0.34 + 0.34 * Math.min(1, level);

      // Follow the camera, in whole centimetres: sub-centimetre drift would
      // make every streak crawl across the screen.
      points.position.set(Math.round(camPos.x * 50) / 50,
        Math.round(camPos.y * 50) / 50,
        Math.round(camPos.z * 50) / 50);

      const t = performance.now() * 0.001;
      const dx = windX * 3.2, dz = windZ * 3.2;
      for (let i = 0; i < count; i++) {
        const k = i * 3;
        const fall = vel[i] * dt * (0.75 + 0.5 * level);
        let y = pos[k + 1] - fall;
        if (y < FLOOR) {
          // recycled at the top; re-throw the column so bands never form
          y += TOP - FLOOR;
          pos[k] = (Math.random() * 2 - 1) * BOX;
          pos[k + 2] = (Math.random() * 2 - 1) * BOX;
        }
        pos[k + 1] = y;
        pos[k] += dx * dt + Math.sin(t * 1.7 + spin[i]) * 0.02 * dt;
        pos[k + 2] += dz * dt;
        // keep the curtain wrapped around the viewer
        if (pos[k] > BOX) pos[k] -= BOX * 2; else if (pos[k] < -BOX) pos[k] += BOX * 2;
        if (pos[k + 2] > BOX) pos[k + 2] -= BOX * 2; else if (pos[k + 2] < -BOX) pos[k + 2] += BOX * 2;
      }
      attr.needsUpdate = true;
    }
  };
}
