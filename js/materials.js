// Custom materials: splat-blended terrain, stylised water, gradient sky dome
// and a wind-sway patch for instanced foliage/grass.
import * as THREE from 'three';

// --- terrain: MeshStandardMaterial + 4-layer height-blended splatting -----
export function createTerrainMaterial(tex, waterLevel) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  const uniforms = {
    tGrass: { value: tex.grass.map }, tGrassN: { value: tex.grass.normalMap },
    tSand: { value: tex.sand.map }, tSandN: { value: tex.sand.normalMap },
    tRock: { value: tex.rock.map }, tRockN: { value: tex.rock.normalMap },
    tSnow: { value: tex.snow.map }, tSnowN: { value: tex.snow.normalMap },
    tPaving: { value: tex.flagstones.map }, tPavingN: { value: tex.flagstones.normalMap },
    // Cavity shading only: the AO maps are half-resolution versions of the
    // same height fields, so they cost one sample each and no new UV work.
    tPavingAO: { value: tex.flagstones.aoMap }, tRockAO: { value: tex.rock.aoMap },
    uWater: { value: waterLevel },
    uNormalStrength: { value: 1.0 },
    // 0..1 ground wetness, driven from World.wet (js/world.js).
    uRain: { value: 0 }
  };
  // The splat shader owns roughness, so wetness for the terrain runs through
  // uRain here rather than the generic material tint in applyWetness.
  mat.userData.wetExempt = true;
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 splat;
        attribute float paving;
        attribute vec3 puddle;
        varying float vPaving;
        varying vec4 vSplat;
        varying vec3 vTPos;
        varying vec3 vTNrm;
        varying vec3 vPuddle;`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        vSplat = splat;
        vPaving = paving;
        vPuddle = puddle;
        vTPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTNrm = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tGrass, tGrassN, tSand, tSandN, tRock, tRockN, tSnow, tSnowN;
        uniform sampler2D tPaving, tPavingN;
        uniform sampler2D tPavingAO, tRockAO;
        uniform float uWater;
        uniform float uRain;
        uniform float uNormalStrength;
        varying vec4 vSplat;
        varying vec3 vTPos;
        varying vec3 vTNrm;
        varying float vPaving;
        // Basin capacity, roof shelter and a per-cell phase, interpolated
        // straight off the terrain's own vertices (see World.buildTerrain).
        varying vec3 vPuddle;
        // Two scales mixed together hide texture repetition.
        vec4 layer(sampler2D t, vec2 p, float s) {
          return mix(texture2D(t, p * s), texture2D(t, p * s * 0.21 + 0.37), 0.38);
        }
        vec2 layerN(sampler2D t, vec2 p, float s) {
          vec2 a = texture2D(t, p * s).xy * 2.0 - 1.0;
          vec2 b = texture2D(t, p * s * 0.21 + 0.37).xy * 2.0 - 1.0;
          return a + b * 0.5;
        }`)
      .replace('#include <map_fragment>', `
        vec3 tWN = normalize(vTNrm);
        vec2 pxz = vTPos.xz;
        vec4 cG = layer(tGrass, pxz, 0.22);
        vec4 cS = layer(tSand, pxz, 0.25);
        vec4 cN = layer(tSnow, pxz, 0.16);
        // Rock: triplanar so cliffs don't smear.
        vec3 bw = pow(abs(tWN), vec3(4.0));
        bw /= (bw.x + bw.y + bw.z);
        float rs = 0.14;
        vec4 cR = texture2D(tRock, vTPos.zy * rs) * bw.x
                + texture2D(tRock, vTPos.xz * rs) * bw.y
                + texture2D(tRock, vTPos.xy * rs) * bw.z;
        // Height-based blend: the taller texel wins in transition zones.
        vec4 hb = vSplat + vec4(cG.a, cS.a, cR.a, cN.a) * 0.7;
        float hmax = max(max(hb.x, hb.y), max(hb.z, hb.w)) - 0.18;
        vec4 w = max(hb - hmax, 0.0) * smoothstep(0.0, 0.08, vSplat);
        w /= (w.x + w.y + w.z + w.w + 1e-4);
        vec3 albedo = cG.rgb * w.x + cS.rgb * w.y + cR.rgb * w.z + cN.rgb * w.w;

        // Detail normals (UDN blend in world space).
        vec2 nG = layerN(tGrassN, pxz, 0.22);
        vec2 nS = layerN(tSandN, pxz, 0.25);
        vec2 nN = layerN(tSnowN, pxz, 0.16);
        vec2 rX = texture2D(tRockN, vTPos.zy * rs).xy * 2.0 - 1.0;
        vec2 rY = texture2D(tRockN, vTPos.xz * rs).xy * 2.0 - 1.0;
        vec2 rZ = texture2D(tRockN, vTPos.xy * rs).xy * 2.0 - 1.0;
        vec3 dR = vec3(0.0, rX.y, rX.x) * bw.x + vec3(rY.x, 0.0, rY.y) * bw.y + vec3(rZ.x, rZ.y, 0.0) * bw.z;
        vec3 dFlat = vec3(nG.x, 0.0, nG.y) * w.x + vec3(nS.x, 0.0, nS.y) * w.y + vec3(nN.x, 0.0, nN.y) * w.w;
        vec3 tDetailN = normalize(tWN + (dFlat + dR * w.z * 1.3) * 0.6 * uNormalStrength);

        // Wet sand just above the waterline.
        float wet = 1.0 - smoothstep(uWater - 0.2, uWater + 0.7, vTPos.y);
        albedo *= mix(1.0, 0.62, wet);
        // Roughness follows the surface height inside each layer: raised
        // fibres and loose grit stay matte, worn-down stone and packed
        // earth catch more of the sky. Costs no extra samples - the layer
        // alphas already carry height.
        float hAvg = cG.a * w.x + cS.a * w.y + cR.a * w.z + cN.a * w.w;
        float tRough = (0.93 * w.x + 0.96 * w.y + 0.82 * w.z + 0.5 * w.w)
                     * (1.06 - (hAvg - 0.5) * 0.5);
        tRough = mix(tRough, 0.35, wet);
        // Cavities in the rock layer shade the ground between outcrops. Uses
        // the same triplanar blend as the rock colour above, so cliffs do not
        // get a flat xz shadow sliding across their faces.
        float tAO = texture2D(tRockAO, vTPos.zy * rs).r * bw.x
                  + texture2D(tRockAO, vTPos.xz * rs).r * bw.y
                  + texture2D(tRockAO, vTPos.xy * rs).r * bw.z;
        albedo *= mix(1.0, tAO, w.z * 0.7);
        if (vPaving > 0.01) {
          vec2 tile = pxz * 0.33;
          vec4 stone = texture2D(tPaving, tile);
          // Flagstone alpha is joint depth, so slide the lookup along the
          // view ray: the sunken joints separate from the stone faces when
          // the player looks down the path at a shallow angle.
          vec3 viewDir = normalize(vTPos - cameraPosition);
          vec2 pl = tile + viewDir.xz * (stone.a - 0.62) * 0.9;
          vec4 stoneP = texture2D(tPaving, pl);
          float path = smoothstep(0.04, 0.96, vPaving + (stoneP.a - 0.44) * 0.17);
          vec2 nP = texture2D(tPavingN, pl).xy * 2.0 - 1.0;
          // AO map gives the joints their shadow; the parallax put the depth
          // there geometrically, this is what makes them read as dirt-filled.
          float pAO = texture2D(tPavingAO, pl).r;
          albedo = mix(albedo, stoneP.rgb * 0.88 * pAO, path);
          tRough = mix(tRough, mix(0.69, 0.5, stoneP.a) * (1.25 - stoneP.a * 0.5), path);
          tDetailN = normalize(mix(tDetailN, tWN + vec3(nP.x, 0.0, nP.y) * uNormalStrength * 0.56, path));
        }

        // --- rain: hollows fill, faces and undersides do not -----------------
        // tRoughDry is the dry roughness of whatever layer won here, and it
        // drives how much sheen the water is allowed to add: damp grass stays
        // matte, damp stone turns slick, and only standing water mirrors.
        float tRoughDry = tRough;
        vec3 pud = vPuddle;
        float shelter = pud.g;                    // a roof slab overhead
        float up = smoothstep(0.12, 0.72, tWN.y); // steep faces and undersides stay dry
        float rain = uRain * (1.0 - shelter);
        // A basin only stands water if it has somewhere to put it: the capacity
        // the bake measured in .r (jittered per cell so rims read ragged rather
        // than following the grid) has to clear a threshold that falls as the
        // storm deepens, so shallow hollows join in late instead of the whole
        // island mirroring at once. .b phases neighbouring basins apart.
        float need = mix(0.66, 0.20, rain) - (pud.b - 0.5) * 0.12;
        float pool = smoothstep(need, need + 0.12, pud.r) * smoothstep(0.04, 0.25, rain) * up;
        // Damp film around the puddles: broad and dark, but its sheen is
        // proportional to how smooth the dry surface already was, squared, so
        // soaked grass (roughness 0.93) stays matte.
        float film = clamp(rain, 0.0, 1.0) * up * (1.0 - pool * 0.9);
        float matte = 1.0 - clamp(tRoughDry, 0.0, 1.0);
        float gloss = pool * 0.95 + film * matte * matte * 0.8;
        albedo *= 1.0 - (0.10 + 0.30 * tRoughDry) * film - 0.52 * pool;
        // A wet surface can never be slicker than the water film on it allows:
        // the floor of the mix scales with the dry value, so damp cloth (0.97)
        // settles around 0.6 while damp paving goes near 0.1.
        float slick = mix(0.06, 0.62, clamp(tRoughDry, 0.0, 1.0));
        tRough = mix(tRough, min(tRough, slick), max(pool, film * 0.9));
        float wetSpec = gloss;

        diffuseColor.rgb *= albedo;
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = tRough;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize((viewMatrix * vec4(tDetailN, 0.0)).xyz);`)
      // The env boost has to happen after the lighting terms exist. Uniforms
      // cannot be reassigned in GLSL ES, so the reflected light itself is
      // scaled instead of envMapIntensity: a puddle doubles the sky it mirrors,
      // and damp ground adds a little of the sun/moon streak.
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectSpecular *= 1.0 + 2.6 * wetSpec;
        reflectedLight.directSpecular *= 1.0 + 1.1 * wetSpec;`);
  };
  mat.customProgramCacheKey = () => 'terrain-splat-paving';
  return mat;
}

// --- rocks: world-space triplanar texturing (no UV stretching) -------------
export function createRockMaterial(tex) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, envMapIntensity: 0.45 });
  const uniforms = {
    tRock: { value: tex.rock.map }, tRockN: { value: tex.rock.normalMap },
    // Same triplanar blend as the colour: cavities shade, worn faces polish.
    tRockR: { value: tex.rock.roughnessMap }, tRockAO: { value: tex.rock.aoMap }
  };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockPos;\nvarying vec3 vRockNrm;')
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        vec4 rwp = vec4(transformed, 1.0);
        vec3 rn = objectNormal;
        #ifdef USE_INSTANCING
          rwp = instanceMatrix * rwp;
          rn = mat3(instanceMatrix) * rn;
        #endif
        vRockPos = (modelMatrix * rwp).xyz;
        vRockNrm = normalize(mat3(modelMatrix) * rn);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tRock, tRockN, tRockR, tRockAO;
        varying vec3 vRockPos;
        varying vec3 vRockNrm;`)
      .replace('#include <map_fragment>', `
        vec3 rN = normalize(vRockNrm);
        vec3 rb = pow(abs(rN), vec3(5.0));
        rb /= (rb.x + rb.y + rb.z);
        float rs = 0.95;
        vec3 rc = texture2D(tRock, vRockPos.zy * rs).rgb * rb.x
                + texture2D(tRock, vRockPos.xz * rs).rgb * rb.y
                + texture2D(tRock, vRockPos.xy * rs).rgb * rb.z;
        // second, larger scale breaks up repetition
        vec3 rc2 = texture2D(tRock, vRockPos.zy * 0.11).rgb * rb.x
                 + texture2D(tRock, vRockPos.xz * 0.11).rgb * rb.y
                 + texture2D(tRock, vRockPos.xy * 0.11).rgb * rb.z;
        // Use the texture mainly as luminance detail over a warm stone base,
        // so the crack cells read as weathering rather than tiles.
        float rl = dot(rc, vec3(0.333));
        float rl2 = dot(rc2, vec3(0.333));
        vec3 stone = mix(vec3(0.56, 0.51, 0.44), vec3(0.47, 0.45, 0.41), rl2);
        diffuseColor.rgb *= stone * (0.78 + 0.4 * rl) * (0.7 + 0.6 * rl2);
        vec2 nx = texture2D(tRockN, vRockPos.zy * rs).xy * 2.0 - 1.0;
        vec2 ny = texture2D(tRockN, vRockPos.xz * rs).xy * 2.0 - 1.0;
        vec2 nz = texture2D(tRockN, vRockPos.xy * rs).xy * 2.0 - 1.0;
        vec3 rDetailN = normalize(rN + (vec3(0.0, nx.y, nx.x) * rb.x + vec3(ny.x, 0.0, ny.y) * rb.y + vec3(nz.x, nz.y, 0.0) * rb.z) * 0.55);
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize((viewMatrix * vec4(rDetailN, 0.0)).xyz);`)
      // Roughness and cavity shading ride the same triplanar blend, so the
      // crevices between outcrops read as damp grit while the worn crowns of
      // the rocks catch a tighter specular.
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float rRough = texture2D(tRockR, vRockPos.zy * rs).g * rb.x
                     + texture2D(tRockR, vRockPos.xz * rs).g * rb.y
                     + texture2D(tRockR, vRockPos.xy * rs).g * rb.z;
        roughnessFactor = clamp(roughnessFactor * (0.55 + 0.75 * rRough), 0.04, 1.0);`)
      .replace('#include <aomap_fragment>', `
        float rAO = texture2D(tRockAO, vRockPos.zy * rs).r * rb.x
                  + texture2D(tRockAO, vRockPos.xz * rs).r * rb.y
                  + texture2D(tRockAO, vRockPos.xy * rs).r * rb.z;
        reflectedLight.indirectDiffuse *= mix(1.0, rAO, 0.85);`);
  };
  mat.customProgramCacheKey = () => 'rock-triplanar-v1';
  mat.normalScale = new THREE.Vector2(1, 1); // kept so the 'detail' setting can scale it
  return mat;
}

// --- sky dome ---------------------------------------------------------------
const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p;
}`;

const SKY_FRAG = `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunVis;
uniform vec3 uMoonDir;
uniform float uMoonVis;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.5));
  col = mix(col, uGround, smoothstep(0.0, -0.2, h));
  float s = max(dot(d, uSunDir), 0.0);
  // Mie-ish glow around the sun, stronger near the horizon.
  float horizonBoost = 1.0 + 1.5 * (1.0 - smoothstep(0.0, 0.5, uSunDir.y));
  col += uSunColor * (pow(s, 5.0) * 0.12 * horizonBoost + pow(s, 48.0) * 0.28) * uSunVis;
  float m = max(dot(d, uMoonDir), 0.0);
  col += vec3(0.25, 0.32, 0.5) * pow(m, 24.0) * 0.18 * uMoonVis;
  gl_FragColor = vec4(col, 1.0);
}`;

export function createSkyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uGround: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 0.9, 0.7) },
      uSunVis: { value: 1 },
      uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uMoonVis: { value: 0 }
    },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false
  });
}

// --- water --------------------------------------------------------------
const WATER_VERT = `
#include <fog_pars_vertex>
varying vec3 vWPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWPos = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const WATER_FRAG = `
#include <common>
#include <fog_pars_fragment>
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunI;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform float uDay;
uniform sampler2D tNormal;
uniform sampler2D tFoam;
uniform sampler2D tHeight;
uniform float uWorldSize;
uniform float uWater;
uniform float uHMin;
uniform float uHRange;
varying vec3 vWPos;

void main() {
  vec2 p = vWPos.xz;
  vec3 n1 = texture2D(tNormal, p * 0.031 + vec2(uTime * 0.011, uTime * 0.006)).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(tNormal, p * 0.067 + vec2(-uTime * 0.009, uTime * 0.013)).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(tNormal, p * 0.19 + vec2(uTime * 0.02, -uTime * 0.017)).xyz * 2.0 - 1.0;
  vec2 dn = n1.xy + n2.xy * 0.8 + n3.xy * 0.4;
  float dist = length(cameraPosition - vWPos);
  vec3 N = normalize(vec3(dn.x * 0.22, 1.0, dn.y * 0.22));
  N = normalize(mix(N, vec3(0.0, 1.0, 0.0), smoothstep(60.0, 500.0, dist) * 0.75));

  vec3 V = normalize(cameraPosition - vWPos);
  float cosT = max(dot(N, V), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 sky = mix(uHorizon, uZenith, pow(R.y, 0.5));

  // Depth from the baked terrain heightmap -> shallow tint and shore foam.
  vec2 huv = vWPos.xz / uWorldSize + 0.5;
  float th = uHMin + texture2D(tHeight, huv).r * uHRange;
  if (huv.x < 0.0 || huv.x > 1.0 || huv.y < 0.0 || huv.y > 1.0) th = uWater - 20.0;
  float depth = uWater - th;

  float light = mix(0.06, 1.0, uDay);
  vec3 shallow = vec3(0.06, 0.32, 0.30) * light;
  vec3 deep = vec3(0.01, 0.07, 0.13) * light;
  vec3 body = mix(shallow, deep, smoothstep(0.0, 5.0, depth));
  vec3 col = mix(body, sky, fres * 0.9);

  float spec = pow(max(dot(R, uSunDir), 0.0), 220.0) * uSunI;
  col += uSunColor * spec * 3.0;

  float foamN = texture2D(tFoam, p * 0.11 + vec2(uTime * 0.01, 0.0)).r;
  float shore = 1.0 - smoothstep(0.0, 0.9, depth);
  float band = 0.5 + 0.5 * sin(depth * 9.0 - uTime * 1.6 + foamN * 4.0);
  float foam = shore * smoothstep(0.35, 0.9, band * 0.7 + foamN * 0.5) ;
  foam = max(foam, (1.0 - smoothstep(0.0, 0.18, depth)) * 0.9);
  col = mix(col, vec3(0.85, 0.9, 0.92) * light, foam * 0.75);

  float alpha = mix(0.45, 0.94, smoothstep(0.0, 3.0, depth));
  alpha = max(alpha, max(fres, foam * 0.9));
  gl_FragColor = vec4(col, alpha);
  #include <fog_fragment>
}`;

export function createWaterMaterial(waterTex, heightTex, worldSize, waterLevel, hMin, hRange) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color(1, 1, 1) },
        uSunI: { value: 1 },
        uZenith: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uDay: { value: 1 },
        tNormal: { value: waterTex.normalMap },
        tFoam: { value: waterTex.map },
        tHeight: { value: heightTex },
        uWorldSize: { value: worldSize },
        uWater: { value: waterLevel },
        uHMin: { value: hMin },
        uHRange: { value: hRange }
      }
    ]),
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    transparent: true,
    fog: true
  });
}

// --- wind sway for instanced vegetation -------------------------------------
// amp: metres of sway per metre above `pivot` (object space).
export function addWind(mat, shared, { amp = 0.04, pivot = 1.0, freq = 1.3, key = 'wind' } = {}) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.time;
    shader.uniforms.uWind = shared.wind;
    shader.vertexShader = 'uniform float uTime;\nuniform float uWind;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `vec3 transformed = vec3(position);
       #ifdef USE_INSTANCING
         vec3 ip = instanceMatrix[3].xyz;
       #else
         vec3 ip = vec3(0.0);
       #endif
       float wph = ip.x * 0.21 + ip.z * 0.17;
       float hk = max(position.y - ${pivot.toFixed(3)}, 0.0) * ${amp.toFixed(4)} * uWind;
       float gust = 0.65 + 0.35 * sin(uTime * 0.37 + ip.x * 0.02);
       transformed.x += sin(uTime * ${freq.toFixed(3)} + wph + position.y * 0.7) * hk * gust;
       transformed.z += cos(uTime * ${(freq * 0.83).toFixed(3)} + wph * 1.3 + position.x * 0.9) * hk * 0.6 * gust;`
    );
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

// Wetness for standard materials, in the shader rather than by mutating
// material.roughness per frame: rain only lands on surfaces that face the sky,
// something overhead keeps a prop dry, and how slick a wet surface becomes
// depends on how rough it was dry. All of that is carried in uniforms, and the
// shelter term is resolved once on the CPU, because a per-fragment texture
// lookup here measured 2.3x the frame cost in the software renderer.
export function installWetness(mat, wet, sky, cover = 0) {
  if (!mat || mat.userData.wetPatched || mat.userData.wetExempt) return false;
  if (!mat.isMeshStandardMaterial && !mat.isMeshPhysicalMaterial) return false;
  mat.userData.wetPatched = true;
  const dryRough = mat.roughness;
  // Double-sided things are leaves, blades and cloth: rain soaks them
  // whatever way they point, so their facing mask is mostly darkening. Rigid
  // single-sided timber, metal and stone use the full mask, which is what
  // keeps the underside of a rail or a bench dry.
  const facing = mat.side === THREE.DoubleSide ? 0.35 : 1.0;
  mat.userData.wetCover = { value: cover };
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader) => {
    if (prev) prev(shader);
    shader.uniforms.uWet = wet;
    shader.uniforms.uWetSky = sky;
    shader.uniforms.uWetBase = { value: dryRough };
    shader.uniforms.uWetFacing = { value: facing };
    shader.uniforms.uWetCover = mat.userData.wetCover;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWet;
        uniform float uWetBase;
        uniform float uWetFacing;
        uniform float uWetCover;
        uniform vec3 uWetSky;`)
      // roughnessmap_fragment runs *before* the shading normal exists in this
      // three build, so the whole wetness term rides on normal_fragment_maps
      // instead: by then `normal` is the view-space, normal-mapped vector the
      // mask needs, and roughnessFactor/diffuseColor are already declared.
      // uWetSky is the world's up vector already rotated into view space by
      // the CPU once a frame (see World.applyWetness): a mat4 multiply per
      // fragment measured far too costly in the software renderer.
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        // Rain lands up: the facing mask keeps the underside of a rail, a
        // beam soffit or a blade flat dry.
        float wetFacing = smoothstep(0.05, 0.55, dot(normal, uWetSky));
        float wet = clamp(uWet * (1.0 - uWetCover) * mix(1.0, wetFacing, uWetFacing), 0.0, 1.0);
        // The wet floor scales with the dry value, so damp cloth (0.97)
        // settles around 0.62 while painted metal can go near 0.08.
        float wetFloor = mix(0.06, 0.62, clamp(uWetBase, 0.0, 1.0));
        roughnessFactor = mix(roughnessFactor, min(roughnessFactor, wetFloor), wet);
        // Darkening scales the other way: porous surfaces drink water.
        diffuseColor.rgb *= 1.0 - (0.10 + 0.34 * uWetBase) * wet;`)
      // Uniforms cannot be reassigned in GLSL ES, so the reflected light is
      // scaled instead of envMapIntensity. A rough surface still scatters
      // light when wet, so its reflection gain stays small.
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        float wetGain = wet * (1.0 - uWetBase * 0.8);
        reflectedLight.indirectSpecular *= 1.0 + 2.4 * wetGain;
        reflectedLight.directSpecular *= 1.0 + 0.9 * wetGain;`);
  };
  // Keep every patched material on its own program family: the wind materials
  // are already keyed, and the default key would otherwise let a patched and
  // an unpatched material with the same parameters share a program.
  const prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey() : '';
  mat.customProgramCacheKey = () => `wet:${prevKey}`;
  return true;
}

// Is a static object out of the rain? Decided once, from the baked shelter
// grid (see World.bakeShelter): the cell under the object's centre has to be
// covered. Anything that moves, or that spans more than a few metres, reports
// exposed so the shader keeps the facing mask as the only gate.
export function shelteredAt(puddleData, puddleGrid, size, centre, radius) {
  if (!puddleData || !centre || radius > 4) return 0;
  const N = puddleGrid;
  const i = Math.floor((centre.x / size + 0.5) * N);
  const j = Math.floor((centre.z / size + 0.5) * N);
  if (i < 0 || j < 0 || i >= N || j >= N) return 0;
  return puddleData[(j * N + i) * 4 + 1] > 127 ? 1 : 0;
}

// Grass field: blades live in a tile that wraps around the camera; height,
// density mask and dryness come from a baked field texture. Wind bends the
// tips, and blades shrink to nothing toward the draw distance.
export function createGrassMaterial(shared) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.7
  });
  const N = shared.fieldN.toFixed(1);
  const W = shared.worldSize.toFixed(1);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.time;
    shader.uniforms.uWind = shared.wind;
    shader.uniforms.uGrassDist = shared.grassDist;
    shader.uniforms.uTile = shared.tile;
    shader.uniforms.tField = shared.field;
    shader.vertexShader = `uniform float uTime;
      uniform float uWind;
      uniform float uGrassDist;
      uniform float uTile;
      uniform sampler2D tField;
      ` + shader.vertexShader
      .replace('#include <begin_vertex>', `
        vec2 off = instanceMatrix[3].xz * uTile;
        vec2 cam = cameraPosition.xz;
        vec2 wp = cam + mod(off - cam + 0.5 * uTile, uTile) - 0.5 * uTile;
        vec2 fuv = (wp + ${W} * 0.5) / ${W} * ((${N} - 1.0) / ${N}) + 0.5 / ${N};
        vec4 field = texture2D(tField, fuv);
        float inside = step(0.0, fuv.x) * step(fuv.x, 1.0) * step(0.0, fuv.y) * step(fuv.y, 1.0);
        float dist = distance(vec3(wp.x, field.r, wp.y), cameraPosition);
        float fade = 1.0 - smoothstep(uGrassDist * 0.6, uGrassDist, dist);
        float s = fade * inside * smoothstep(0.05, 0.6, field.g) * (0.55 + 0.45 * field.g);
        vec3 transformed = mat3(instanceMatrix) * position * s;
        float tuft = 0.5 + 0.5 * sin(wp.x * 1.16 + cos(wp.y * 0.94) * 1.9);
        transformed.y *= 0.76 + tuft * 0.42;
        float k = position.y * position.y * 2.2;
        float phase = wp.x * 0.31 + wp.y * 0.23;
        float gust = 0.55 + 0.45 * sin(uTime * 0.45 + wp.x * 0.045 + wp.y * 0.03);
        float sway = (sin(uTime * 1.9 + phase) * 0.6 + sin(uTime * 3.3 + phase * 1.7) * 0.22) * gust * uWind;
        transformed.x += sway * k * 0.3;
        transformed.z += (sway * 0.45 + 0.18 * uWind * gust) * k * 0.3;
        transformed += vec3(wp.x, field.r - 0.02, wp.y);
        #ifdef USE_COLOR
          vec3 grassTone = mix(vec3(0.67, 0.86, 0.70), vec3(1.14, 1.1, 0.81), tuft);
          vColor.rgb *= mix(grassTone, vec3(1.42, 1.16, 0.63), field.b);
        #endif
      `)
      .replace('#include <project_vertex>', `
        vec4 mvPosition = viewMatrix * vec4(transformed, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      `)
      .replace('#include <worldpos_vertex>', `
        #if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
          vec4 worldPosition = vec4(transformed, 1.0);
        #endif
      `);
    // Both faces of a blade use the same (upward) normal; otherwise back
    // faces get a flipped, downward normal and render nearly black.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal = normalize(vNormal);'
    );
  };
  mat.customProgramCacheKey = () => 'grass-field-tufts';
  return mat;
}
