// Floating text labels and soft glow sprites (buy stations, gates, power-ups).
import * as THREE from 'three';

export function label(text, sub, color = '#ffffff') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const g = c.getContext('2d');
  g.font = 'bold 54px Segoe UI, Arial, sans-serif';
  g.textAlign = 'center';
  g.shadowColor = 'rgba(0,0,0,0.9)';
  g.shadowBlur = 10;
  // dark outline under the fill keeps text readable against bright sky
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(10,8,6,0.85)';
  g.lineWidth = 9;
  // maxWidth squeezes long lines so they never clip at the canvas edges
  g.strokeText(text, 256, 70, 496);
  g.shadowBlur = 0;
  g.fillStyle = color;
  g.fillText(text, 256, 70, 496);
  if (sub) {
    g.font = '600 40px Segoe UI, Arial, sans-serif';
    g.lineWidth = 7;
    g.strokeText(sub, 256, 130, 496);
    g.fillStyle = '#ffd36a';
    g.fillText(sub, 256, 130, 496);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false }));
  s.scale.set(2.4, 0.75, 1);
  s.renderOrder = 10; // after the transparent cloud layer, which would wash it out
  return s;
}

export function glowSprite(color, size) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.3, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: t, color: new THREE.Color(...color), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
  }));
  s.scale.setScalar(size);
  return s;
}
