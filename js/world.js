import * as THREE from 'three';
import { Buildings, buildingGround } from './buildings.js';
import { fbm, mulberry32 } from './noise.js';
import { createTextures } from './textures.js';
import { ZONES, WALLS, WALL_H, SILL_H, zoneDistance, nearKeepClear } from './layout.js';
import {
  createTerrainMaterial, createSkyMaterial, createWaterMaterial, addWind, createGrassMaterial, createRockMaterial,
  installWetness, shelteredAt
} from './materials.js';
import {
  makeBroadleaf, makePine, makeBush, makeRock, makeGrassBlade, makeFlower, foliageTextures
} from './models.js';
import { createRain } from './rain.js';

const SIZE = 400;          // world is SIZE x SIZE units
const HALF = SIZE / 2;
const SEGMENTS = 384;      // terrain grid resolution (~1 m)
export const WATER_LEVEL = -3;
const GRASS_MAX = 200000;  // grass blades allocated (density setting shows a fraction)
const BLADES_PER_M2 = 18;  // at 100% density
const FLOWER_MAX = 3200;
const H_MIN = -20;         // range of the baked heightmap used by the water shader
const H_RANGE = 40;

// Separable sliding-window extreme over a square neighbourhood: take the row
// extreme first, then the column extreme. max/min are associative, so two
// passes of (2r+1) taps give the same answer as (2r+1)^2 taps per cell -
// ~1.2M reads for a 256^2 grid instead of ~8M.
function separableExtreme(src, N, radius, pick) {
  const rows = new Float32Array(N * N);
  const out = new Float32Array(N * N);
  const lo = -radius;
  const hi = radius;
  for (let j = 0; j < N; j++) {
    const base = j * N;
    for (let i = 0; i < N; i++) {
      let best = pick === Math.max ? -Infinity : Infinity;
      for (let k = lo; k <= hi; k++) {
        const c = i + k < 0 ? 0 : i + k > N - 1 ? N - 1 : i + k;
        best = pick(best, src[base + c]);
      }
      rows[base + i] = best;
    }
  }
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      let best = pick === Math.max ? -Infinity : Infinity;
      for (let k = lo; k <= hi; k++) {
        const c = j + k < 0 ? 0 : j + k > N - 1 ? N - 1 : j + k;
        best = pick(best, rows[c * N + i]);
      }
      out[j * N + i] = best;
    }
  }
  return out;
}

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Raymarched 3D-noise clouds: a big transparent plane whose fragment shader
// marches the view ray through a slab of atmosphere between y=60 and y=110.
const CLOUD_VERT = `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CLOUD_FRAG = `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uDay;
uniform vec3 uSky;
uniform vec3 uCamPos;
uniform float uCoverage;
uniform int uSteps;
varying vec3 vWorldPos;

const float LAYER_MIN = 60.0;
const float LAYER_MAX = 110.0;

float hash31(vec3 p) {
  p = fract(p * vec3(123.34, 456.003, 789.123));
  p += dot(p, p.yzx + 34.345);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash31(i + vec3(0.0, 0.0, 0.0));
  float b = hash31(i + vec3(1.0, 0.0, 0.0));
  float c = hash31(i + vec3(0.0, 1.0, 0.0));
  float d = hash31(i + vec3(1.0, 1.0, 0.0));
  float e = hash31(i + vec3(0.0, 0.0, 1.0));
  float g = hash31(i + vec3(1.0, 0.0, 1.0));
  float h = hash31(i + vec3(0.0, 1.0, 1.0));
  float j = hash31(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, g, f.x), mix(h, j, f.x), f.y), f.z);
}

float fbm3(vec3 p) {
  return noise3(p) * 0.6 + noise3(p * 2.7 + 13.1) * 0.28 + noise3(p * 6.1 + 7.3) * 0.12;
}

float cloudDensity(vec3 p) {
  float n = fbm3(p * 0.04 + vec3(uTime * 0.3, 0.0, uTime * 0.08));
  float d = smoothstep(uCoverage, uCoverage + 0.2, n);
  float ly = (p.y - LAYER_MIN) / (LAYER_MAX - LAYER_MIN);
  d *= smoothstep(0.0, 0.2, ly) * smoothstep(1.0, 0.55, ly);
  return d;
}

void main() {
  vec3 ro = uCamPos;
  vec3 rd = normalize(vWorldPos - uCamPos);
  if (rd.y < 0.004) { gl_FragColor = vec4(0.0); return; }

  float tA = (LAYER_MIN - ro.y) / rd.y;
  float tB = (LAYER_MAX - ro.y) / rd.y;
  float t0 = max(min(tA, tB), 0.0);
  float t1 = max(tA, tB);
  if (t1 <= t0 || t0 > 1400.0) { gl_FragColor = vec4(0.0); return; }
  t1 = min(t1, t0 + 600.0);

  float stepLen = (t1 - t0) / float(uSteps);
  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  float t = t0 + stepLen * jitter;

  vec3 lit = mix(vec3(0.13, 0.16, 0.26), mix(vec3(1.0), uSunColor, 0.35), uDay);
  vec3 shade = mix(vec3(0.05, 0.06, 0.1), uSky * 0.75 + vec3(0.06), uDay);
  vec3 col = vec3(0.0);
  float trans = 1.0;

  for (int i = 0; i < 64; i++) {
    if (i >= uSteps) break;
    vec3 p = ro + rd * t;
    float d = cloudDensity(p);
    if (d > 0.003) {
      float dl = cloudDensity(p + uSunDir * 8.0);
      float light = exp(-dl * 2.2);
      float ly = (p.y - LAYER_MIN) / (LAYER_MAX - LAYER_MIN);
      vec3 c = mix(shade, lit, light * (0.55 + 0.45 * ly));
      float a = 1.0 - exp(-d * stepLen * 0.05);
      col += trans * a * c;
      trans *= 1.0 - a;
      if (trans < 0.04) break;
    }
    t += stepLen;
  }

  float alpha = 1.0 - trans;
  alpha *= 1.0 - smoothstep(450.0, 1300.0, t0);
  alpha *= smoothstep(0.004, 0.12, rd.y); // melt into the horizon haze
  if (alpha <= 0.002) { gl_FragColor = vec4(0.0); return; }
  col /= max(1.0 - trans, 0.001);
  float haze = 1.0 - exp(-t0 * 0.0012);
  col = mix(col, uSky, haze) * 0.8;
  gl_FragColor = vec4(col, alpha);
}
`;

// Sky palettes (zenith / horizon) blended by sun elevation.
const PAL = {
  day: { z: new THREE.Color(0x4075a0), h: new THREE.Color(0xc5dce2) },
  dusk: { z: new THREE.Color(0x303a55), h: new THREE.Color(0xc48e6f) },
  night: { z: new THREE.Color(0x050b15), h: new THREE.Color(0x172832) }
};
const SUN_LOW = new THREE.Color(0xff9a55);
const SUN_HIGH = new THREE.Color(0xfff3e0);
const STORM_HORIZON = new THREE.Color(0x8a9caa);
const STORM_ZENITH = new THREE.Color(0x343f52);
const AMBER_HORIZON = new THREE.Color(0xeab388);

function courtyardPaving(x, z) {
  if (buildingGround(x, z)) return 1;
  const camp = ZONES[0];
  const inCamp = Math.min(x - camp.x0, camp.x1 - x, z - camp.z0, camp.z1 - z);
  const track = 1 - smoothstep(1.2, 2.5, Math.min(Math.abs(x), Math.abs(z)));
  if (inCamp > 0) return track * smoothstep(0, 1, inCamp);
  return 0;
}

export class World {
  constructor(seed = 20261127) {
    this.seed = seed >>> 0;
    this.rand = mulberry32(this.seed);
    const terrain = mulberry32(this.seed ^ 0xb83fa12e);
    this.terrainX = (terrain() - 0.5) * 3400;
    this.terrainZ = (terrain() - 0.5) * 3400;
    this.coastPhase = terrain() * Math.PI * 2;
    this.coastStretch = 0.91 + terrain() * 0.18;
    this.relief = 17 + terrain() * 12;
    this.weather = Math.floor(terrain() * 3);
    this.trees = [];     // { x, z, r } (minimap + collisions)
    this.rocks = [];     // { x, z }   (minimap)
    this.colliders = []; // { x, z, r } everything the player bumps into
    this.timeOfDay = 0.22; // 0..1, 0 = sunrise
    this.dayLength = 240;  // seconds for a full day/night cycle
    this.freezeTime = false;
    this.clock = 0;
    this.zenith = new THREE.Color();
    this.horizon = new THREE.Color();
    this.sky = this.horizon; // fog / background colour
    this.day = 1;
    this.fogStrength = 1;
    // Weather: squalls are scheduled per map from the seed, so the same island
    // rains in the same places every play, and rain leaves the world wet.
    this.rainSetting = 1;   // graphics toggle (0 = no rain at all)
    this.rain = 0;          // 0..1 live intensity
    this.wet = 0;           // ground wetness: saturates with rain, dries slowly
    this.shelter = 0;       // 1 when a floor slab is overhead (indoors)
    // Shadow map bookkeeping (see noteMovingCasters / update).
    this.movingCasters = false;
    this.shadowSig = '';
    this.shadowFrames = 0;
    this.squalls = [];
    {
      const wx = mulberry32(this.seed ^ 0x51ec7b);
      for (let t = 30 + wx() * 150; t < 7200; t += 120 + wx() * 300) {
        this.squalls.push({ start: t, len: 40 + wx() * 110, peak: 0.45 + wx() * 0.55 });
      }
    }
    this.shared = {
      time: { value: 0 },
      wind: { value: 1 },
      grassDist: { value: 90 }
    };
    // Shared wetness level for every standard material's wetness pass (see
    // materials.installWetness): one object, one write per frame.
    this.wetU = { value: 0 };
    // The world's up vector in view space, refreshed once a frame (see update)
    // so the wetness mask costs a dot product instead of a matrix multiply
    // per fragment. Wrapped as a uniform object, like wetU.
    this.wetSky = { value: new THREE.Vector3(0, 1, 0) };
    this.envTod = -1;
  }

  // Shared height function: the terrain mesh and the player both use this.
  getHeight(x, z) {
    let h = (fbm(x + this.terrainX, z + this.terrainZ) - 0.9) * this.relief;
    // Flatten the spawn area so the player starts on gentle ground.
    const d = Math.hypot(x, z);
    const t = smoothstep(0, 1, Math.min(1, Math.max(0, (d - 12) / 40)));
    h *= t;
    // Level the walled compounds (gentle ground inside, banks outside).
    const edgeDistance = zoneDistance(x, z);
    const zf = 1 - smoothstep(0, 9, edgeDistance);
    h *= 1 - 0.85 * zf;
    const dryEdge = 1 - smoothstep(4.6, 8, edgeDistance);
    h = THREE.MathUtils.lerp(h, Math.max(h, WATER_LEVEL + 1.6), dryEdge);
    // Island: the land sinks into the sea toward the world's edge.
    const angle = Math.atan2(z, x);
    const bays = Math.cos(angle * 3 + this.coastPhase) * 15 + Math.cos(angle * 7 - this.coastPhase) * 7;
    const e = Math.hypot(x, z * this.coastStretch) + bays;
    const fall = smoothstep(130, 181, e);
    return h + (-11 - h) * fall;
  }

  slopeAt(x, z) {
    return Math.hypot(
      this.getHeight(x + 2, z) - this.getHeight(x - 2, z),
      this.getHeight(x, z + 2) - this.getHeight(x, z - 2)
    ) / 4;
  }

  // Rain intensity for a given world clock: squall envelopes over a storm floor.
  // Pure (no scene state) so the scheduling is unit-testable.
  rainLevelAt(t) {
    let level = this.weather === 1 ? 0.4 + 0.25 * Math.sin(t * 0.11) : 0;
    for (const s of this.squalls) {
      const e = t - s.start;
      if (e < -2 || e > s.len + 24) continue;
      const envelope = smoothstep(0, 9, e) * smoothstep(s.len + 22, s.len + 4, e);
      level = Math.max(level, s.peak * envelope * (0.82 + 0.18 * Math.sin(t * 0.7 + s.start)));
    }
    return Math.min(1, Math.max(0, level));
  }

  // Wet surfaces. Collected once after every subsystem has built its meshes
  // (base timber and buildings are constructed after World.build), and each
  // material gets the shared wetness shader pass (see materials.installWetness)
  // with its dry roughness captured as a uniform. The terrain opts out of
  // that pass - it owns its own roughness and puddle logic - and rain for it
  // runs through the uRain uniform in js/materials.js.
  collectWetMaterials(scene) {
    this.wetMats = [];
    scene.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        if (!m || (!m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial)) continue;
        if (m.userData.wetExempt || m.userData.dryColor || this.wetMats.includes(m)) continue;
        m.userData.dryColor = m.color.clone();
        m.userData.dryRough = m.roughness;
        m.userData.dryEnv = m.envMapIntensity;
        this.wetMats.push(m);
      }
    });
    // Shelter is decided on the CPU and carried as a uniform, because a
    // per-fragment lookup of the shelter grid cost 2.3x the frame in the
    // software renderer. It is AND-ed over every mesh that shares a material,
    // so a material used both under a roof and out in the open stays exposed,
    // and instanced meshes always report exposed: one uniform cannot describe
    // a hundred placements.
    const coverOf = new Map();
    scene.traverse((o) => {
      if (!o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      let covered = 0;
      if (!o.isInstancedMesh && o.geometry) {
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        const radius = o.geometry.boundingSphere ? o.geometry.boundingSphere.radius : 1;
        covered = shelteredAt(this.puddleData, this.puddleGrid, SIZE, o.position, radius);
      }
      for (const m of mats) {
        if (!this.wetMats.includes(m)) continue;
        coverOf.set(m, coverOf.has(m) ? Math.min(coverOf.get(m), covered) : covered);
      }
    });
    let installed = 0;
    for (const m of this.wetMats) {
      if (installWetness(m, this.wetU, this.wetSky, coverOf.get(m) || 0)) installed++;
    }
    this.wetInstalled = installed;
    return installed;
  }

  // One write per frame drives every wet material and the terrain: uWet is a
  // shared uniform object, so the shader sees the level immediately.
  applyWetness(w) {
    this.wetU.value = w;
    if (this.terrainMat?.userData?.uniforms?.uRain) {
      this.terrainMat.userData.uniforms.uRain.value = w;
    }
  }

  // Install the shared wetness pass on a material that was built outside the
  // scene graph. Zombie bodies are created lazily, but their skins, garments
  // and gore are shared material instances, so wetting them once at construction
  // covers every body that walks out later. Their cover stays 0: they roam, so
  // only the facing mask applies to them.
  wetify(mat) {
    if (!installWetness(mat, this.wetU, this.wetSky, 0)) return false;
    if (this.wetMats) this.wetMats.push(mat);
    return true;
  }

  // Shadow map refresh policy lives here because the shadow pass is the most
  // expensive thing in the frame: a complete second render of every caster.
  // The lights follow the player, and the only casters that can move between
  // frames are the zombies (see noteMovingCasters), so a still player on a
  // clear field pays for zero shadow passes. Snap is coarse enough that the
  // shadow texels never crawl while a refresh is actually needed, and the
  // periodic refresh covers things like window boards being torn out.
  noteMovingCasters(any) {
    this.movingCasters = !!any;
  }

  // Terrain layer weights [grass, sand, rock, snow] (shared by mesh + grass field).
  splatAt(x, z, h = this.getHeight(x, z)) {
    if (courtyardPaving(x, z) > 0.8) return [0, 0, 1, 0];
    const slope = this.slopeAt(x, z);
    const n = fbm(x * 3.1 + 40, z * 3.1 - 70) / 1.87;
    const sSnow = smoothstep(9.3, 11.3, h + (n - 0.5) * 3);
    const sRock = smoothstep(0.75, 1.2, slope + (n - 0.5) * 0.25) * (1 - sSnow);
    const sSand = (1 - smoothstep(WATER_LEVEL + 0.7, WATER_LEVEL + 1.7, h + (n - 0.5) * 0.8)) * (1 - sSnow) * (1 - sRock);
    const sGrass = Math.max(0, 1 - sSnow - sRock - sSand);
    return [sGrass, sSand, sRock, sSnow];
  }

  surfaceAt(x, z) {
    const h = this.getHeight(x, z);
    if (courtyardPaving(x, z) > 0.6) return 'rock';
    if (h < WATER_LEVEL - 0.3) return 'water';
    if (h < WATER_LEVEL + 1.1) return 'sand';
    if (h > 10.5) return 'snow';
    if (this.slopeAt(x, z) > 1.1) return 'rock';
    return 'grass';
  }

  build(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    const tex = (this.tex = createTextures(renderer));

    // --- fog (colour follows the horizon)
    scene.background = this.horizon;
    this.fog = new THREE.FogExp2(0x87c4ff, 0.0014);
    scene.fog = this.fog;

    // --- sky dome + an environment map rendered from it (PBR reflections)
    this.skyMat = createSkyMaterial();
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), this.skyMat);
    this.skyDome.renderOrder = -1000;
    this.skyDome.frustumCulled = false;
    scene.add(this.skyDome);
    this.envScene = new THREE.Scene();
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), this.skyMat));
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;

    // --- lights
    this.sun = new THREE.DirectionalLight(0xfff2d5, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.sunTarget = new THREE.Object3D();
    scene.add(this.sun, this.sunTarget);
    this.sun.target = this.sunTarget;

    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x4a5a32, 0.4);
    scene.add(this.hemi);

    this.moonLight = new THREE.DirectionalLight(0x9db4e8, 0);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(1024, 1024);
    this.moonLight.shadow.bias = -0.0006;
    this.moonLight.shadow.normalBias = 0.05;
    this.moonLight.target = this.sunTarget;
    scene.add(this.moonLight);
    this.setShadowQuality(2);

    // One CPU pass over the height field feeds the terrain mesh, the water
    // depth map and the puddle basins, so all three agree cell for cell.
    this.heightN = 256;
    this.heightGrid = this.bakeHeights(this.heightN);
    this.bakePuddles(this.heightGrid, this.heightN);

    this.buildTerrain(scene, tex);
    this.buildCourtyardDetail(scene);
    this.buildWater(scene, tex);
    this.buildVegetation(scene, tex);
    this.buildRocks(scene, tex);
    this.buildSeaStacks(scene);
    this.buildGrid();
    this.buildings = new Buildings(scene, this, tex);
    // Roofs decide which ground and props stay out of the rain, so the shelter
    // channel is filled as soon as the slabs exist - before any wet material
    // samples the texture.
    this.bakeShelter(this.buildings);
    this.refreshPuddleAttribute();
    this.buildGrass(scene);
    this.buildSkyObjects(scene, tex);
  }

  // The puddle field as a vertex lookup, not a texture: the terrain mesh is
  // already a 1 m grid, so each vertex reads its cell once and the GPU gets
  // interpolated capacities for free. Sampling a puddle texture measured far
  // costlier in the software renderer than the dot product it feeds.
  puddleAt(x, z) {
    const N = this.puddleGrid;
    const i = Math.min(N - 1, Math.max(0, Math.floor((x / SIZE + 0.5) * N)));
    const j = Math.min(N - 1, Math.max(0, Math.floor((z / SIZE + 0.5) * N)));
    const p = (j * N + i) * 4;
    return [this.puddleData[p] / 255, this.puddleData[p + 1] / 255, this.puddleData[p + 2] / 255];
  }

  buildTerrain(scene, tex) {
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEGMENTS, SEGMENTS);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const splat = new Float32Array(pos.count * 4);
    const paving = new Float32Array(pos.count);
    // capacity, shelter, phase (see World.bakePuddles / bakeShelter)
    const puddle = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = this.getHeight(x, z);
      pos.setY(i, h);
      const w = this.splatAt(x, z, h);
      const sGrass = w[0];
      splat.set(w, i * 4);
      paving[i] = courtyardPaving(x, z);
      puddle.set(this.puddleAt(x, z), i * 3);

      // Macro tint: large-scale brightness/hue drift breaks up tiling.
      const m = fbm(x * 1.3 + 300, z * 1.3 - 200) / 1.87;
      const dry = smoothstep(0.45, 0.75, fbm(x * 0.8 - 90, z * 0.8 + 15) / 1.87) * sGrass;
      const b = 0.78 + 0.42 * m;
      colors[i * 3] = b * (1 + dry * 0.35);
      colors[i * 3 + 1] = b * (1 + dry * 0.08);
      colors[i * 3 + 2] = b * (1 - dry * 0.2);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('splat', new THREE.BufferAttribute(splat, 4));
    geo.setAttribute('paving', new THREE.BufferAttribute(paving, 1));
    geo.setAttribute('puddle', new THREE.BufferAttribute(puddle, 3));
    // Kept so bakeShelter can push roof cover into the vertex attribute once
    // the buildings exist.
    this.terrainGeo = geo;
    geo.computeVertexNormals();
    this.terrainMat = createTerrainMaterial(tex, WATER_LEVEL);
    const terrain = new THREE.Mesh(geo, this.terrainMat);
    terrain.receiveShadow = true;
    terrain.castShadow = true;
    scene.add(terrain);
    this.terrain = terrain;
  }

  buildCourtyardDetail(scene) {
    const random = mulberry32(7205);
    const stones = [];
    const camp = ZONES[0];
    for (let i = 0; i < 850; i++) {
      const x = THREE.MathUtils.lerp(camp.x0, camp.x1, random());
      const z = THREE.MathUtils.lerp(camp.z0, camp.z1, random());
      const path = courtyardPaving(x, z);
      if (path < 0.18 || path > 0.86) continue;
      stones.push([x, z, random()]);
    }
    const gravel = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ roughness: 0.96 }), stones.length);
    const shape = new THREE.Object3D();
    stones.forEach(([x, z, shade], i) => {
      const size = 0.035 + random() * 0.085;
      shape.position.set(x, this.getHeight(x, z) + size * 0.19, z);
      shape.rotation.set(random() * 0.7, random() * Math.PI * 2, random() * 0.5);
      shape.scale.set(size, size * 0.44, size * (0.6 + random() * 0.6));
      shape.updateMatrix();
      gravel.setMatrixAt(i, shape.matrix);
      gravel.setColorAt(i, new THREE.Color(0x5b5549).lerp(new THREE.Color(0x9a9482), shade));
    });
    gravel.receiveShadow = true;
    scene.add(gravel);
  }

  buildSeaStacks(scene) {
    const random = mulberry32(this.seed ^ 0x2cc11a09);
    const outcrops = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.72, 1, 1, 6, 1),
      this.rockMat, 56);
    const rock = new THREE.Object3D();
    for (let i = 0; i < 8; i++) {
      const bearing = this.coastPhase + i * Math.PI / 4 + random() * 0.24;
      const radius = 130 + random() * 30;
      const x = Math.cos(bearing) * radius;
      const z = Math.sin(bearing) * radius / this.coastStretch;
      const crest = 7 + random() * 12;
      for (let j = 0; j < 7; j++) {
        const theta = j * Math.PI * 2 / 7;
        const sx = x + Math.cos(theta) * (1.8 + random() * 4);
        const sz = z + Math.sin(theta) * (1.8 + random() * 4);
        const ground = this.getHeight(sx, sz);
        const height = crest * (0.34 + random() * 0.66);
        const width = 1.2 + random() * 2.3;
        rock.position.set(sx, ground + height / 2 - 0.35, sz);
        rock.rotation.set((random() - 0.5) * 0.18, theta, (random() - 0.5) * 0.18);
        rock.scale.set(width, height, width * (0.8 + random() * 0.35));
        rock.updateMatrix();
        outcrops.setMatrixAt(i * 7 + j, rock.matrix);
        const shade = 0.68 + random() * 0.38;
        outcrops.setColorAt(i * 7 + j, new THREE.Color(shade, shade, shade));
        this.colliders.push({ x: sx, z: sz, r: width * 0.75, y: ground - 0.35, top: height });
      }
    }
    outcrops.receiveShadow = true;
    scene.add(outcrops);
  }

  buildWater(scene, tex) {
    // Bake the terrain height so the water shader knows its own depth. Reuses
    // the grid the puddle basins were derived from (see build()).
    const N = this.heightN;
    const heights = this.heightGrid;
    const data = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) {
      data[i] = Math.max(0, Math.min(255, ((heights[i] - H_MIN) / H_RANGE) * 255));
    }
    const hTex = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.UnsignedByteType);
    hTex.magFilter = THREE.LinearFilter;
    hTex.minFilter = THREE.LinearFilter;
    hTex.needsUpdate = true;

    this.waterMat = createWaterMaterial(tex.water, hTex, SIZE, WATER_LEVEL, H_MIN, H_RANGE);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), this.waterMat);
    water.rotateX(-Math.PI / 2);
    water.position.y = WATER_LEVEL;
    scene.add(water);
    this.water = water;
  }

  // The same height field on the CPU, once, so both the water and the puddle
  // bake agree cell for cell.
  bakeHeights(N = 256) {
    const heights = new Float32Array(N * N);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = ((i + 0.5) / N - 0.5) * SIZE;
        const z = ((j + 0.5) / N - 0.5) * SIZE;
        heights[j * N + i] = this.getHeight(x, z);
      }
    }
    return heights;
  }

  // Roof cover is baked after the terrain mesh was built, so push the finished
  // field into the vertex attribute the splat shader reads (see buildTerrain).
  refreshPuddleAttribute() {
    const geo = this.terrainGeo;
    const attr = geo?.attributes?.puddle;
    if (!attr || !this.puddleData) return;
    const pos = geo.attributes.position;
    const N = this.puddleGrid;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const ci = Math.min(N - 1, Math.max(0, Math.floor((x / SIZE + 0.5) * N)));
      const cj = Math.min(N - 1, Math.max(0, Math.floor((z / SIZE + 0.5) * N)));
      const p = (cj * N + ci) * 4;
      attr.setXYZ(i, this.puddleData[p] / 255, this.puddleData[p + 1] / 255, this.puddleData[p + 2] / 255);
    }
    attr.needsUpdate = true;
  }

  // Rain does not wet the ground evenly: it stands in the hollows. Every cell
  // of the baked height grid is compared with the rim around it (a separable
  // sliding-window min/max, so this is ~1.5M array reads, not 8M), and a cell
  // becomes a basin if the ground around it is high and the ground is not
  // itself steep. Channels: R = basin capacity (how deep it holds before it
  // overflows, times a per-cell jitter that makes the rim ragged), G = how
  // sheltered the cell is (filled once the buildings exist), B = a per-cell
  // phase so neighbouring basins do not flood in lockstep.
  bakePuddles(heights, N = 256) {
    const cell = SIZE / N;
    const radius = 4; // ~6 m basin
    const rnd = mulberry32(this.seed ^ 0x9e37);
    const maxOf = separableExtreme(heights, N, radius, Math.max);
    const minOf = separableExtreme(heights, N, radius, Math.min);
    const data = new Uint8Array(N * N * 4);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const k = j * N + i;
        const h = heights[k];
        const rim = maxOf[k];
        const floor = minOf[k];
        const drop = rim - h;      // how far this cell sits below its rim
        const rise = h - floor;    // how far it sits above its own basin floor
        // Steep ground reads as a big drop too, so require the cell to be
        // near the bottom of its neighbourhood and the neighbourhood itself
        // to be gentle.
        const slope = (rim - floor) / (radius * 2 * cell);
        const x = ((i + 0.5) / N - 0.5) * SIZE;
        const z = ((j + 0.5) / N - 0.5) * SIZE;
        let basin = 0;
        if (h > WATER_LEVEL - 0.4 && slope < 0.16 && rise < Math.max(0.12, drop * 0.45)) {
          basin = Math.min(1, drop / 0.55) * (0.55 + 0.45 * rnd());
        }
        // Flagstone paving is dead flat, so the depression test finds nothing,
        // yet it is exactly where courtyard puddles form: the stone is hard and
        // the joints run full. Give paved cells a baseline capacity so rain
        // sheets into them once it is heavy enough.
        if (courtyardPaving(x, z) > 0.55) {
          basin = Math.max(basin, 0.42 + 0.28 * rnd());
        }
        const p = k * 4;
        data[p] = (basin * 255) | 0;
        data[p + 1] = 0; // shelter, filled in by bakeShelter
        data[p + 2] = (rnd() * 255) | 0;
        data[p + 3] = 255;
      }
    }
    // The field stays on the CPU: the terrain mesh is a 1 m grid, so each vertex
    // reads its cell once and the GPU interpolates the rims for free, which
    // measured cheaper than sampling this as a texture.
    this.puddleData = data;
    this.puddleGrid = N;
    return data;
  }

  // Roof slabs keep the ground and the props under them out of the rain. Fills
  // the shelter channel of the puddle field once the buildings exist;
  // refreshPuddleAttribute then pushes it into the terrain's vertices, and
  // collectWetMaterials reads it per object for the props (see below). Stair
  // treads are skipped: they are thin, and shading the ground under an open
  // staircase would be wrong.
  bakeShelter(buildings) {
    if (!this.puddleData) return;
    const N = this.puddleGrid;
    const data = this.puddleData;
    const stairs = new Set(buildings.stairs);
    let touched = 0;
    const cover = (x0, x1, z0, z1) => {
      const i0 = Math.max(0, Math.floor((x0 / SIZE + 0.5) * N));
      const i1 = Math.min(N - 1, Math.ceil((x1 / SIZE + 0.5) * N));
      const j0 = Math.max(0, Math.floor((z0 / SIZE + 0.5) * N));
      const j1 = Math.min(N - 1, Math.ceil((z1 / SIZE + 0.5) * N));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          data[(j * N + i) * 4 + 1] = 255;
          touched++;
        }
      }
    };
    for (const s of buildings.slabs) {
      if (stairs.has(s)) continue;
      cover(s.min.x, s.max.x, s.min.z, s.max.z);
    }
    // Loft platforms are layout records, not slabs: left/right/z/width.
    for (const loft of buildings.lofts) cover(loft.left, loft.right, loft.z - loft.width / 2, loft.z + loft.width / 2);
    if (!touched) return;
    this.puddlesSheltered = touched;
  }

  // Simple spatial hash so grass placement can avoid trunks quickly.
  buildGrid() {
    const cell = 6;
    const map = new Map();
    this.gridMap = map;
    this.gridCell = cell;
    for (const c of this.colliders) {
      const k = `${Math.floor(c.x / cell)},${Math.floor(c.z / cell)}`;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(c);
    }
    this.blocked = (x, z, pad) => {
      const cx = Math.floor(x / cell);
      const cz = Math.floor(z / cell);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          const list = map.get(`${cx + i},${cz + j}`);
          if (!list) continue;
          for (const c of list) {
            const dx = x - c.x;
            const dz = z - c.z;
            const r = c.r + pad;
            if (dx * dx + dz * dz < r * r) return true;
          }
        }
      }
      return false;
    };
  }

  buildVegetation(scene, tex) {
    const r = this.rand;
    const shared = this.shared;
    this.trunkMat = new THREE.MeshStandardMaterial({
      map: tex.bark.map, normalMap: tex.bark.normalMap,
      roughnessMap: tex.bark.roughnessMap, aoMap: tex.bark.aoMap, aoMapIntensity: 0.75,
      vertexColors: true, roughness: 0.95
    });
    this.leafMat = addWind(new THREE.MeshStandardMaterial({
      map: tex.leaves.map, normalMap: tex.leaves.normalMap, normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: tex.leaves.roughnessMap, aoMap: tex.leaves.aoMap, aoMapIntensity: 0.6,
      vertexColors: true, roughness: 0.82
    }), shared, { amp: 0.035, pivot: 2.0, key: 'leaf-wind' });
    this.pineMat = addWind(new THREE.MeshStandardMaterial({
      map: tex.pine.map, normalMap: tex.pine.normalMap,
      roughnessMap: tex.pine.roughnessMap, aoMap: tex.pine.aoMap, aoMapIntensity: 0.7,
      vertexColors: true, roughness: 0.88,
      side: THREE.DoubleSide
    }), shared, { amp: 0.018, pivot: 2.5, freq: 1.1, key: 'pine-wind' });
    this.bushMat = addWind(new THREE.MeshStandardMaterial({
      map: tex.leaves.map, normalMap: tex.leaves.normalMap,
      roughnessMap: tex.leaves.roughnessMap, aoMap: tex.leaves.aoMap, aoMapIntensity: 0.6,
      vertexColors: true, roughness: 0.85
    }), shared, { amp: 0.06, pivot: 0.2, freq: 1.7, key: 'bush-wind' });
    // inner canopy masses sit in shadow behind the leaf cards
    this.leafMat.color.setRGB(0.55, 0.6, 0.5);
    this.pineMat.color.setRGB(0.32, 0.38, 0.34);
    this.bushMat.color.setRGB(0.55, 0.6, 0.5);
    // Leaf cards: alpha-tested, double-sided, anti-aliased edges via
    // alpha-to-coverage on the MSAA targets, swaying in the wind.
    const FT = foliageTextures();
    const cardMat = (map, wind) => addWind(new THREE.MeshStandardMaterial({
      map, vertexColors: true, roughness: 0.78, metalness: 0, side: THREE.DoubleSide,
      alphaTest: 0.45, alphaToCoverage: true, shadowSide: THREE.DoubleSide
    }), shared, wind);
    this.leafCardMat = cardMat(FT.leaf, { amp: 0.045, pivot: 2.0, key: 'leafcard-wind' });
    this.pineCardMat = cardMat(FT.pine, { amp: 0.025, pivot: 2.5, freq: 1.1, key: 'pinecard-wind' });
    this.bushCardMat = cardMat(FT.leaf, { amp: 0.07, pivot: 0.2, freq: 1.7, key: 'bushcard-wind' });

    const broad = Array.from({ length: 6 }, () => ({ geo: makeBroadleaf(r), list: [] }));
    const pines = Array.from({ length: 4 }, () => ({ geo: makePine(r), list: [] }));
    const bushes = Array.from({ length: 3 }, () => ({ geo: makeBush(r), list: [] }));

    const leafTints = [[0.62, 0.9, 0.5], [0.75, 0.95, 0.5], [0.55, 0.82, 0.52], [0.85, 0.92, 0.45], [0.6, 0.8, 0.42]];
    const autumn = [[1.35, 0.72, 0.28], [1.3, 0.5, 0.24], [1.3, 1.02, 0.34]];

    for (let i = 0; i < 950; i++) {
      const x = (r() * 2 - 1) * (HALF - 12);
      const z = (r() * 2 - 1) * (HALF - 12);
      if (Math.hypot(x, z) < 16) continue; // keep spawn clear
      const h = this.getHeight(x, z);
      if (h < WATER_LEVEL + 0.9 || h > 10.5) continue;
      if (this.slopeAt(x, z) > 1.2) continue;
      // Forest density mask: trees cluster into woods and leave meadows open.
      const forest = fbm(x * 1.6 + 500, z * 1.6 + 500) / 1.87;
      if (r() > smoothstep(0.3, 0.62, forest)) continue;
      if (nearKeepClear(x, z, 3)) continue; // off walls, gates, windows, stations
      if (this.colliders.some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < 9)) continue;

      const pinePref = smoothstep(2, 8, h) * 0.85 + 0.1;
      const isPine = r() < pinePref;
      const s = isPine ? 0.8 + r() * 0.5 : 0.75 + r() * 0.5;
      const bucket = isPine ? pines[(r() * pines.length) | 0] : broad[(r() * broad.length) | 0];
      let tint;
      if (isPine) {
        const k = 0.75 + r() * 0.3;
        tint = [k * 0.9, k, k * 0.95];
      } else {
        tint = r() < 0.08 ? autumn[(r() * autumn.length) | 0] : leafTints[(r() * leafTints.length) | 0];
      }
      bucket.list.push({ x, y: h, z, s, yaw: r() * Math.PI * 2, tint });
      const tr = { x, z, r: 0.42 * s };
      this.trees.push(tr);
      this.colliders.push(tr);
    }

    for (let i = 0; i < 600; i++) {
      const x = (r() * 2 - 1) * (HALF - 10);
      const z = (r() * 2 - 1) * (HALF - 10);
      if (Math.hypot(x, z) < 15) continue; // keep the base camp clear
      if (nearKeepClear(x, z, 1.5)) continue;
      const h = this.getHeight(x, z);
      if (h < WATER_LEVEL + 0.8 || h > 9.5 || this.slopeAt(x, z) > 1.0) continue;
      const k = leafTints[(r() * leafTints.length) | 0];
      bushes[(r() * bushes.length) | 0].list.push({
        x, y: h - 0.1, z, s: 0.7 + r() * 0.8, yaw: r() * Math.PI * 2, tint: k
      });
    }

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const instance = (geo, mat, list, colorFn, shadow = true) => {
      if (!list.length) return null;
      const m = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.setScalar(p.s);
        dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
        if (colorFn) m.setColorAt(i, colorFn(p, col));
      });
      m.castShadow = shadow;
      m.receiveShadow = true;
      m.computeBoundingSphere();
      scene.add(m);
      return m;
    };
    const tintFn = (p, c) => c.setRGB(p.tint[0], p.tint[1], p.tint[2]);
    const barkFn = (p, c) => {
      const k = 0.8 + ((p.x * 13.7 + p.z * 7.1) % 1 + 1) % 1 * 0.35;
      return c.setRGB(k, k * 0.95, k * 0.9);
    };
    // cards carry their own green; tints only shift hue/brightness gently
    const cardTint = (p, c) => c.setRGB(0.55 + p.tint[0] * 0.6, 0.6 + p.tint[1] * 0.5, 0.55 + p.tint[2] * 0.6);
    for (const b of broad) {
      instance(b.geo.trunk, this.trunkMat, b.list, barkFn);
      instance(b.geo.foliage, this.leafMat, b.list, tintFn);
      instance(b.geo.leaves, this.leafCardMat, b.list, cardTint);
    }
    for (const p of pines) {
      instance(p.geo.trunk, this.trunkMat, p.list, barkFn);
      instance(p.geo.foliage, this.pineMat, p.list, tintFn);
      instance(p.geo.leaves, this.pineCardMat, p.list, cardTint);
    }
    for (const b of bushes) {
      instance(b.geo.foliage, this.bushMat, b.list, tintFn);
      instance(b.geo.leaves, this.bushCardMat, b.list, cardTint);
    }
  }

  buildRocks(scene, tex) {
    const r = this.rand;
    this.rockMat = createRockMaterial(tex);
    const variants = Array.from({ length: 6 }, () => ({ geo: makeRock(r), list: [] }));
    for (let i = 0; i < 260; i++) {
      const x = (r() * 2 - 1) * (HALF - 8);
      const z = (r() * 2 - 1) * (HALF - 8);
      if (Math.hypot(x, z) < 15) continue;
      if (nearKeepClear(x, z, 3)) continue;
      const h = this.getHeight(x, z);
      if (h < WATER_LEVEL - 2) continue;
      // Rocks prefer slopes and highlands.
      const pref = 0.25 + smoothstep(0.5, 1.2, this.slopeAt(x, z)) * 0.5 + smoothstep(3, 9, h) * 0.3;
      if (r() > pref) continue;
      const s = 0.5 + Math.pow(r(), 2) * 2.6;
      variants[(r() * variants.length) | 0].list.push({ x, y: h - s * 0.12, z, s, yaw: r() * Math.PI * 2 });
      this.rocks.push({ x, z });
      if (s > 0.9) this.colliders.push({ x, z, r: s * 0.8 });
    }
    // Pebbles: small, scattered, no collision.
    for (let i = 0; i < 900; i++) {
      const x = (r() * 2 - 1) * (HALF - 6);
      const z = (r() * 2 - 1) * (HALF - 6);
      const h = this.getHeight(x, z);
      if (h < WATER_LEVEL - 1.5) continue;
      const s = 0.06 + r() * 0.18;
      variants[(r() * variants.length) | 0].list.push({ x, y: h - s * 0.2, z, s, yaw: r() * Math.PI * 2 });
    }
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    for (const v of variants) {
      if (!v.list.length) continue;
      const m = new THREE.InstancedMesh(v.geo, this.rockMat, v.list.length);
      v.list.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set((r() - 0.5) * 0.3, p.yaw, (r() - 0.5) * 0.3);
        dummy.scale.setScalar(p.s);
        dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
        const k = 0.8 + r() * 0.35;
        m.setColorAt(i, c.setRGB(k * (1 + (r() - 0.5) * 0.08), k, k * (1 + (r() - 0.5) * 0.08)));
      });
      m.castShadow = true;
      m.receiveShadow = true;
      m.computeBoundingSphere();
      scene.add(m);
    }
  }

  // Grass field: a fixed pool of blades in a square tile that wraps around
  // the camera. Each blade samples a baked texture (terrain height, grass
  // mask, dryness) in the vertex shader, so grass is dense everywhere near
  // the player at a constant cost.
  buildGrass(scene) {
    const r = this.rand;

    const N = SEGMENTS + 1; // texel centres line up with terrain vertices
    const field = new Uint16Array(N * N * 4);
    const toHalf = THREE.DataUtils.toHalfFloat;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = -HALF + (i * SIZE) / SEGMENTS;
        const z = -HALF + (j * SIZE) / SEGMENTS;
        const h = this.getHeight(x, z);
        const [g] = this.splatAt(x, z, h);
        const meadow = fbm(x * 2 - 77, z * 2 + 31) / 1.87;
        let mask = smoothstep(0.35, 0.8, g) * smoothstep(WATER_LEVEL + 0.8, WATER_LEVEL + 1.4, h);
        mask *= 0.45 + 0.55 * smoothstep(0.2, 0.6, meadow);
        if (this.blocked(x, z, 0.15)) mask *= 0.15;
        const dry = smoothstep(0.5, 0.8, fbm(x * 0.8 - 90, z * 0.8 + 15) / 1.87);
        const p = (j * N + i) * 4;
        field[p] = toHalf(h);
        field[p + 1] = toHalf(mask);
        field[p + 2] = toHalf(dry);
        field[p + 3] = toHalf(1);
      }
    }
    const fieldTex = new THREE.DataTexture(field, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
    fieldTex.magFilter = fieldTex.minFilter = THREE.LinearFilter;
    fieldTex.needsUpdate = true;
    this.shared.field = { value: fieldTex };
    this.shared.tile = { value: 90 };
    this.shared.fieldN = N;
    this.shared.worldSize = SIZE;

    this.grassMat = createGrassMaterial(this.shared);
    const grass = new THREE.InstancedMesh(makeGrassBlade(0.42), this.grassMat, GRASS_MAX);
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    for (let i = 0; i < GRASS_MAX; i++) {
      // Translation holds the blade's 0..1 position inside the tile.
      dummy.position.set(r(), 0, r());
      dummy.rotation.set((r() - 0.5) * 0.35, r() * Math.PI * 2, (r() - 0.5) * 0.35);
      const s = 0.55 + r() * 0.6;
      dummy.scale.set(s, s * (0.7 + r() * 0.6), s);
      dummy.updateMatrix();
      grass.setMatrixAt(i, dummy.matrix);
      const k = 0.8 + r() * 0.35;
      grass.setColorAt(i, c.setRGB(k * (0.95 + r() * 0.1), k, k * (0.9 + r() * 0.15)));
    }
    grass.castShadow = false;
    grass.receiveShadow = true;
    grass.frustumCulled = false; // positioned in the shader
    scene.add(grass);
    this.grass = grass;
    this.grassMax = GRASS_MAX;
    this.grassDensity = 0.8;
    let guard = 0;

    // Flowers: coloured patches in the meadows.
    const fl = makeFlower();
    const flowerMat = addWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }),
      this.shared, { amp: 0.25, pivot: 0.0, freq: 2.2, key: 'flower-wind' });
    const palette = [[1, 1, 1], [1, 0.85, 0.2], [0.65, 0.35, 0.95], [1, 0.35, 0.45], [0.35, 0.55, 1], [1, 0.6, 0.85]];
    const fp = [];
    guard = 0;
    while (fp.length < FLOWER_MAX && guard++ < 5000) {
      const cx = (r() * 2 - 1) * (HALF - 10);
      const cz = (r() * 2 - 1) * (HALF - 10);
      const ch = this.getHeight(cx, cz);
      if (ch < WATER_LEVEL + 1.3 || ch > 8 || this.slopeAt(cx, cz) > 0.8) continue;
      const pc = palette[(r() * palette.length) | 0];
      for (let k = 0; k < 22 && fp.length < FLOWER_MAX; k++) {
        const x = cx + (r() - 0.5) * 5;
        const z = cz + (r() - 0.5) * 5;
        if (courtyardPaving(x, z) > 0.25 || this.blocked(x, z, 0.2)) continue;
        fp.push({ x, y: this.getHeight(x, z) - 0.02, z, s: 0.7 + r() * 0.6, yaw: r() * Math.PI * 2, c: pc });
      }
    }
    for (let i = fp.length - 1; i > 0; i--) {
      const j = (r() * (i + 1)) | 0;
      [fp[i], fp[j]] = [fp[j], fp[i]];
    }
    this.flowerStems = new THREE.InstancedMesh(fl.stem, flowerMat, fp.length);
    this.flowerHeads = new THREE.InstancedMesh(fl.head, flowerMat, fp.length);
    fp.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.s);
      dummy.updateMatrix();
      this.flowerStems.setMatrixAt(i, dummy.matrix);
      this.flowerHeads.setMatrixAt(i, dummy.matrix);
      this.flowerHeads.setColorAt(i, c.setRGB(p.c[0], p.c[1], p.c[2]));
    });
    for (const m of [this.flowerStems, this.flowerHeads]) {
      m.frustumCulled = false;
      m.receiveShadow = true;
      scene.add(m);
    }
    this.flowerMax = fp.length;
  }

  buildSkyObjects(scene, tex) {
    // --- volumetric cloud layer (raymarched shader plane, follows the player)
    const cloudGeo = new THREE.PlaneGeometry(2600, 2600);
    cloudGeo.rotateX(-Math.PI / 2);
    this.cloudUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uDay: { value: 1 },
      uSky: { value: new THREE.Color() },
      uCamPos: { value: new THREE.Vector3() },
      uCoverage: { value: 0.55 },
      uSteps: { value: 28 }
    };
    this.cloudPlane = new THREE.Mesh(
      cloudGeo,
      new THREE.ShaderMaterial({
        uniforms: this.cloudUniforms,
        vertexShader: CLOUD_VERT,
        fragmentShader: CLOUD_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    this.cloudPlane.position.y = 110;
    this.cloudPlane.renderOrder = 1;
    this.cloudPlane.frustumCulled = false;
    scene.add(this.cloudPlane);

    // --- stars: two layers (faint + bright), slightly tinted, not fogged
    this.starMats = [];
    this.stars = new THREE.Group();
    [[1400, 1.3], [160, 2.6]].forEach(([count, size]) => {
      const p = new Float32Array(count * 3);
      const c = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const v = new THREE.Vector3().randomDirection().multiplyScalar(480);
        if (v.y < 0) v.y = -v.y;
        p.set([v.x, v.y, v.z], i * 3);
        const t = Math.random();
        c.set(t < 0.2 ? [1, 0.85, 0.7] : t < 0.4 ? [0.75, 0.85, 1] : [1, 1, 1], i * 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      const m = new THREE.PointsMaterial({
        size, vertexColors: true, transparent: true, opacity: 0, fog: false, depthWrite: false
      });
      this.starMats.push(m);
      this.stars.add(new THREE.Points(g, m));
    });
    this.stars.renderOrder = -900;
    scene.add(this.stars);

    // --- rain curtain: rides the camera, drawn from the front of a big pool
    this.rainFx = createRain();
    this.rainFx.points.renderOrder = 8; // over foliage, under HUD sprites/labels
    scene.add(this.rainFx.points);

    // --- sun disc (bright enough to bloom; drives the god rays)
    this.sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(16, 24, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.1, 1.6), fog: false })
    );
    scene.add(this.sunDisc);

    // --- moon (cratered texture) + moonlight
    this.moonDisc = new THREE.Mesh(
      new THREE.SphereGeometry(11, 32, 16),
      new THREE.MeshBasicMaterial({ map: tex.moon.map, color: new THREE.Color(1.7, 1.75, 1.9), fog: false })
    );
    scene.add(this.moonDisc);
  }

  // --- settings hooks -----------------------------------------------------
  setShadowQuality(q) {
    const on = q > 0;
    const size = [0, 1024, 2048, 4096][q] || 2048;
    // tighter frustums = sharper shadow texels near the player
    const ext = [0, 55, 70, 85][q] || 70;
    for (const L of [this.sun, this.moonLight]) {
      L.castShadow = on;
      if (!on) continue;
      const s = L === this.moonLight ? Math.max(512, size / 2) : size;
      L.shadow.mapSize.set(s, s);
      const c = L.shadow.camera;
      c.left = c.bottom = -ext;
      c.right = c.top = ext;
      c.near = 1;
      c.far = 700;
      c.updateProjectionMatrix();
      if (L.shadow.map) {
        L.shadow.map.dispose();
        L.shadow.map = null;
      }
      // Refresh policy is driven from World.update (see noteMovingCasters),
      // so changing quality has to ask for the first map explicitly.
      L.shadow.autoUpdate = false;
      L.shadow.needsUpdate = true;
    }
  }

  // Colliders in the 3x3 grid cells around a point (fast proximity queries).
  nearColliders(x, z) {
    const cell = this.gridCell;
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    const out = [];
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const list = this.gridMap.get(`${cx + i},${cz + j}`);
        if (list) for (const c of list) out.push(c);
      }
    }
    return out;
  }

  floorAt(pos) {
    const ground = this.getHeight(pos.x, pos.z);
    return this.buildings?.floorAt(pos.x, pos.z, pos.y, ground) ?? ground;
  }

  addCollider(c) {
    this.colliders.push(c);
    const k = `${Math.floor(c.x / this.gridCell)},${Math.floor(c.z / this.gridCell)}`;
    if (!this.gridMap.has(k)) this.gridMap.set(k, []);
    this.gridMap.get(k).push(c);
  }

  // Things the player and the round add and take away again (a planted
  // turret, cleared at the end of a run): the hash keeps its own reference,
  // so both lists have to lose the entry or a removed collider would still
  // block nearColliders and every ray test that reads the grid.
  removeCollider(c) {
    if (!c) return;
    let i = this.colliders.indexOf(c);
    if (i >= 0) this.colliders.splice(i, 1);
    const k = `${Math.floor(c.x / this.gridCell)},${Math.floor(c.z / this.gridCell)}`;
    const list = this.gridMap.get(k);
    if (!list) return;
    i = list.indexOf(c);
    if (i >= 0) list.splice(i, 1);
  }

  // --- compound walls (see layout.js) -------------------------------------
  // Push a circle (pos.x/pos.z, radius r) out of every solid wall piece.
  // Windows are solid for walking (zombies climb them separately); gates are
  // solid until opened. Returns true if it touched a wall.
  pushOutWalls(pos, r) {
    let hit = false;
    for (const w of WALLS) {
      if (w.type === 'gate' && w.open) continue;
      if (w.axis === 'x') {
        if (pos.z < w.a - r || pos.z > w.b + r) continue;
        const cz = Math.min(Math.max(pos.z, w.a), w.b);
        const dx = pos.x - w.c, dz = pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        const d = Math.sqrt(d2) || 1e-4;
        const sx = dx !== 0 ? dx / d : (w.nx || 1), sz = dz / d;
        pos.x = w.c + sx * r;
        pos.z = cz + sz * r;
      } else {
        if (pos.x < w.a - r || pos.x > w.b + r) continue;
        const cx = Math.min(Math.max(pos.x, w.a), w.b);
        const dx = pos.x - cx, dz = pos.z - w.c;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        const d = Math.sqrt(d2) || 1e-4;
        const sx = dx / d, sz = dz !== 0 ? dz / d : (w.nz || 1);
        pos.x = cx + sx * r;
        pos.z = w.c + sz * r;
      }
      hit = true;
    }
    return hit;
  }

  // Ray distance to the first wall face (bullets). Windows only block below
  // the sill; open gates don't block.
  wallRay(o, d, maxT) {
    let best = maxT;
    for (const w of WALLS) {
      if (w.type === 'gate' && w.open) continue;
      const dn = w.axis === 'x' ? d.x : d.z;
      if (Math.abs(dn) < 1e-6) continue;
      const t = (w.c - (w.axis === 'x' ? o.x : o.z)) / dn;
      if (t <= 0 || t >= best) continue;
      const along = w.axis === 'x' ? o.z + d.z * t : o.x + d.x * t;
      if (along < w.a || along > w.b) continue;
      const x = o.x + d.x * t, z = o.z + d.z * t, y = o.y + d.y * t;
      const g = this.getHeight(x, z);
      const top = g + (w.type === 'window' ? SILL_H : WALL_H);
      if (y < top) best = t;
    }
    return best;
  }

  // density 0..1 (up to BLADES_PER_M2), dist = draw radius in metres.
  setGrass(density = this.grassDensity, dist = this.shared.grassDist.value) {
    this.grassDensity = density;
    this.shared.grassDist.value = dist;
    const tile = dist * 2;
    this.shared.tile.value = tile;
    this.grass.count = Math.min(this.grassMax, Math.floor(density * tile * tile * BLADES_PER_M2));
    this.grass.visible = this.grass.count > 0;
    this.setFlowers(density);
  }

  setFlowers(f) {
    const fc = Math.floor(this.flowerMax * Math.min(1, f * 1.4));
    this.flowerStems.count = this.flowerHeads.count = fc;
    this.flowerStems.visible = this.flowerHeads.visible = fc > 0;
  }

  setCloudQuality(steps) {
    this.cloudPlane.visible = steps > 0;
    this.cloudUniforms.uSteps.value = Math.max(1, steps);
  }

  updateEnvironment() {
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0.02);
    this.scene.environment = this.envRT.texture;
    if (old) old.dispose();
  }

  // Advance day/night and clouds.
  update(dt, playerPos, camera) {
    this.clock += dt;
    if (!this.freezeTime) this.timeOfDay = (this.timeOfDay + dt / this.dayLength) % 1;
    const angle = this.timeOfDay * Math.PI * 2;
    const elev = Math.sin(angle);
    const day = smoothstep(-0.15, 0.2, elev);
    this.day = day;

    // Sun light follows the player so shadows stay near them.
    this.sun.position.set(playerPos.x + Math.cos(angle) * 250, elev * 250 + 5, playerPos.z - 100);
    this.sunTarget.position.set(playerPos.x, 0, playerPos.z);
    const sunDir = this.sun.position.clone().sub(this.sunTarget.position).normalize();
    const lowSun = smoothstep(0.0, 0.45, elev);
    this.sun.color.copy(SUN_LOW).lerp(SUN_HIGH, lowSun);
    this.sun.intensity = 2.6 * smoothstep(-0.05, 0.12, elev);
    this._sunLit = this.sun.intensity > 0.01; // shadow maps only refresh for lit suns
    // Nights stay dark but readable: a cool ambient floor so silhouettes and
    // movement are visible away from the torches.
    this.hemi.intensity = (this.weather === 1 ? 0.31 : 0.24) + 0.18 * day;
    this.hemi.color.setRGB(0.4 + 0.12 * day, 0.55 + 0.14 * day, 1); // day = the original 0xbfd8ff

    // Sky gradient: night -> dusk -> day.
    if (elev >= 0) {
      const t = smoothstep(0, 0.35, elev);
      this.zenith.copy(PAL.dusk.z).lerp(PAL.day.z, t);
      this.horizon.copy(PAL.dusk.h).lerp(PAL.day.h, t);
    } else {
      const t = smoothstep(-0.3, 0, elev);
      this.zenith.copy(PAL.night.z).lerp(PAL.dusk.z, t);
      this.horizon.copy(PAL.night.h).lerp(PAL.dusk.h, t);
    }
    // Rain + wetness. Intensity follows the squall schedule (damped so a
    // squall builds and fades instead of snapping); wet ground keeps a long
    // tail after the rain stops, about 100 s to dry.
    const rainTarget = this.rainSetting * this.rainLevelAt(this.clock);
    this.rain = THREE.MathUtils.damp(this.rain, rainTarget, 2.2, dt);
    if (this.rain < 0.004) this.rain = 0;
    this.wet = Math.max(this.rain, this.wet - dt / 105);

    if (this.weather === 1) {
      this.horizon.lerp(STORM_HORIZON, day * 0.40);
      this.zenith.lerp(STORM_ZENITH, day * 0.42);
      this.sun.intensity *= 0.77;
    } else if (this.weather === 2) {
      this.horizon.lerp(AMBER_HORIZON, day * 0.32);
      this.sun.color.lerp(AMBER_HORIZON, day * 0.24);
    }
    // A downpour greys the sky even on a map whose weather is clear.
    if (this.rain > 0.02) {
      const wash = Math.min(0.42, this.rain * 0.46) * Math.max(0.35, day);
      this.horizon.lerp(STORM_HORIZON, wash);
      this.zenith.lerp(STORM_ZENITH, wash);
      this.sun.intensity *= 1 - 0.32 * this.rain;
    }
    this.fog.color.copy(this.horizon);

    const su = this.skyMat.uniforms;
    su.uZenith.value.copy(this.zenith);
    su.uHorizon.value.copy(this.horizon);
    su.uGround.value.copy(this.horizon).multiplyScalar(0.55);
    su.uSunDir.value.copy(sunDir);
    su.uSunColor.value.copy(this.sun.color);
    su.uSunVis.value = smoothstep(-0.15, 0.05, elev);
    this.skyDome.position.copy(camera.position);
    this.stars.position.copy(camera.position);

    this.sunDisc.position.copy(camera.position).addScaledVector(sunDir, 600);
    this.sunDisc.visible = elev > -0.1;
    const starA = (1 - day) * 0.95;
    for (const m of this.starMats) m.opacity = starA;
    this.stars.visible = starA > 0.01;

    // Moon rides opposite the sun; its cool light only shines at night.
    const moonAngle = angle + Math.PI;
    const moonElev = Math.sin(moonAngle);
    this.moonLight.position.set(
      playerPos.x + Math.cos(moonAngle) * 250,
      moonElev * 250 + 5,
      playerPos.z - 100
    );
    const moonDir = this.moonLight.position.clone().sub(this.sunTarget.position).normalize();
    this.moonDisc.position.copy(camera.position).addScaledVector(moonDir, 600);
    this.moonDisc.lookAt(camera.position);
    this.moonDisc.visible = moonElev > -0.1;
    this.moonLight.intensity = 0.62 * (1 - day) * smoothstep(-0.05, 0.15, moonElev);
    this._moonLit = this.moonLight.intensity > 0.01;
    // Both light positions are known now: refresh the shadow maps only when
    // something that casts could have moved. Positions are snapped to 0.5 m
    // so walking in place, or drifting a centimetre, is not a refresh.
    {
      const snap = (v) => Math.round(v / 0.5);
      const sig = `${snap(this.sun.position.x)},${snap(this.sun.position.y)},${snap(this.sun.position.z)},`
        + `${snap(this.sunTarget.position.x)},${snap(this.sunTarget.position.z)},`
        + `${snap(this.moonLight.position.x)},${snap(this.moonLight.position.y)},${snap(this.moonLight.position.z)}`;
      this.shadowFrames++;
      const stale = sig !== this.shadowSig || this.movingCasters || this.shadowFrames % 45 === 0;
      this.shadowSig = sig;
      this.sun.shadow.needsUpdate = this._sunLit && stale;
      this.moonLight.shadow.needsUpdate = this._moonLit && stale;
    }
    su.uMoonDir.value.copy(moonDir);
    su.uMoonVis.value = 1 - day;

    // Refresh the reflection/ambient environment whenever the sky has moved
    // on noticeably (also while paused, e.g. dragging the time slider).
    const todDelta = Math.abs(this.timeOfDay - this.envTod);
    if (!this.envRT || Math.min(todDelta, 1 - todDelta) > 0.003) {
      this.updateEnvironment();
      this.envTod = this.timeOfDay;
    }

    // Clouds follow the player.
    this.cloudPlane.position.set(playerPos.x, 110, playerPos.z);
    const cu = this.cloudUniforms;
    cu.uTime.value = this.clock;
    cu.uSunDir.value.copy(sunDir);
    cu.uSunColor.value.copy(this.sun.color);
    cu.uDay.value = day;
    cu.uSky.value.copy(this.horizon);
    cu.uCamPos.value.copy(camera.position);

    // Water
    const wu = this.waterMat.uniforms;
    wu.uTime.value = this.clock;
    wu.uSunDir.value.copy(sunDir);
    wu.uSunColor.value.copy(this.sun.color);
    wu.uSunI.value = smoothstep(-0.02, 0.1, elev);
    wu.uZenith.value.copy(this.zenith);
    wu.uHorizon.value.copy(this.horizon);
    wu.uDay.value = Math.max(day, 0.25 * smoothstep(-0.05, 0.15, moonElev));

    // Wind time + distance fog that thickens at night (and in the rain).
    this.shared.time.value = this.clock;
    this.fog.density = (0.0022 + (this.weather === 1 ? 0.0014 : 0)
      + 0.0012 * this.rain + 0.003 * (1 - day)) * this.fogStrength;

    // Rain curtain rides the camera and slants with the wind. A floor slab
    // overhead counts as a roof: the curtain thins out indoors (damped, so
    // walking through a doorway does not switch the rain on and off).
    const windX = Math.sin(this.clock * 0.13) * 0.7;
    const windZ = Math.cos(this.clock * 0.11) * 0.7;
    const roof = this.buildings?.ceilingAt?.(camera.position.x, camera.position.z, camera.position.y);
    const sheltered = Number.isFinite(roof) ? 1 : 0;
    this.shelter = THREE.MathUtils.damp(this.shelter, sheltered, 7, dt);
    this.rainFx.update(dt, camera.position, this.rain * (1 - 0.92 * this.shelter), windX, windZ);
    // One write drives the whole wetness model: the shared uWet uniform for
    // every standard material and the terrain's uRain (see applyWetness).
    // The up-vector in view space is refreshed alongside it: the camera's
    // matrix from the previous frame is good enough for a value this slow.
    this.wetSky.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
    this.applyWetness(this.wet);

  }
}
