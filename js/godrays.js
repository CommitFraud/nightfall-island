// Screen-space godrays: radial blur sampled from the sun's screen position.
// Because the sun disc is bright and terrain/trees occlude it in the base
// image, smearing toward the sun produces convincing light shafts.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const GodRaysShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSunPos: { value: new THREE.Vector2(0.5, 0.5) },
    uIntensity: { value: 0 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uSunPos;
    uniform float uIntensity;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uIntensity <= 0.001) {
        gl_FragColor = base;
        return;
      }
      vec2 coord = vUv;
      vec2 delta = (coord - uSunPos) * 0.015; // ray density
      vec4 sum = vec4(0.0);
      float decay = 1.0;
      for (int i = 0; i < 32; i++) {
        coord += delta;
        delta *= 0.95;
        decay *= 0.93;
        sum += texture2D(tDiffuse, coord) * decay * 0.03;
      }
      gl_FragColor = base + sum * uIntensity;
    }
  `
};

export function createGodRaysPass() {
  return new ShaderPass(GodRaysShader);
}
