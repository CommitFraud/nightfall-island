// Atmosphere + cinematic finishing.
//  - installHeightFog(): replaces three.js's distance fog for every material
//    with exponential *height* fog — mist settles in valleys and over water,
//    hilltops and the sky stay clear (Inigo Quilez's analytic integral).
//  - createGradePass(): final colour grade in display space — gentle
//    S-curve contrast, saturation, warm highlights / cool shadows, vignette,
//    subtle film grain and lens fringing toward the frame edges.
import * as THREE from 'three';
import { ShaderPass } from './three-ShaderPass.js';

const FOG_BASE = -3.0;    // height where the fog is thickest (water level)
const FOG_FALLOFF = 0.045; // how quickly it thins with altitude (per metre)

// Shared by fog_fragment and the SSAO pass: the fog coverage of a world-space
// point. Returning it as a function keeps the post-fx passes in agreement, so
// ambient occlusion can fade out at exactly the rate the fog fades in.
export const FOG_GLSL = /* glsl */`
float nightfallFogFactor(vec3 fogWorldPos, float fogDensity) {
  vec3 fogRay = fogWorldPos - cameraPosition;
  float fogDist = length(fogRay);
  float rdy = fogRay.y / max(fogDist, 1e-4);
  float b = ${FOG_FALLOFF.toFixed(4)};
  float camH = cameraPosition.y - (${FOG_BASE.toFixed(2)});
  // integral of density * exp(-b * height) along the view ray
  float fogAmount = fogDensity * exp(-camH * b) * fogDist;
  if (abs(rdy) > 0.0005) {
    fogAmount *= (1.0 - exp(-fogDist * rdy * b)) / (fogDist * rdy * b);
  }
  // a floor of plain distance haze so far terrain still fades into the sky
  return clamp(1.0 - exp(-fogAmount * 1.25 - pow(fogDensity * fogDist * 0.55, 2.0)), 0.0, 1.0);
}
`;

export function installHeightFog() {
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
#endif`;
  C.fog_vertex = `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogWorldPos = (inverse(viewMatrix) * mvPosition).xyz;
#endif`;
  C.fog_pars_fragment = `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  ${FOG_GLSL}
#endif`;
  C.fog_fragment = `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = nightfallFogFactor(vFogWorldPos, fogDensity);
  #else
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, clamp(fogFactor, 0.0, 1.0));
#endif`;
}

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uStrength: { value: 1 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uNight: { value: 0 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uStrength;
    uniform vec2 uRes;
    uniform float uNight;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      // lens fringing: red/blue drift apart slightly toward the edges
      vec2 off = c * r2 * 0.012 * uStrength;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + off).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - off).b;
      vec3 base = col;
      // gentle filmic S-curve
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.35);
      // saturation (a bit lower at night for a moonlit look)
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, mix(1.12, 0.9, uNight));
      // split toning: warm highlights, cool shadows
      col += (vec3(1.0, 0.94, 0.82) - 1.0) * 0.12 * smoothstep(0.45, 1.0, l);
      col += (vec3(0.86, 0.95, 1.06) - 1.0) * 0.18 * (1.0 - smoothstep(0.0, 0.45, l));
      // vignette
      col *= 1.0 - smoothstep(0.18, 0.75, r2 * 1.6) * 0.32;
      // fine animated grain, strongest in the mids
      float g = hash(vUv * uRes + fract(uTime) * 91.7) - 0.5;
      col += g * 0.035 * (1.0 - abs(l - 0.5) * 1.4);
      gl_FragColor = vec4(mix(base, col, uStrength), 1.0);
    }`
};

export function createGradePass() {
  return new ShaderPass(GradeShader);
}
