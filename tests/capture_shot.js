// Dev-only capture script used by tests/capture_shot.py. It is injected into
// index.html by the test server; the shipped game never loads it.
//
// URL knobs (all optional, read from the query string):
//   shotT      time of day to freeze at      (0..1)
//   shotPos    x,z offset from the spawn     (metres)
//   shotYaw    yaw / pitch in radians
//   shotWalk   move instead of teleport      (1 = walk forward first)
//   shotCompare  render the same view twice: AO pass as it is now, and
//              with sprites forced back into the AO depth buffer (the
//              pre-fix behaviour), then post an amplified difference map.
(() => {
  const q = new URLSearchParams(location.search);
  const post = (path, body) => fetch(path, { method: 'POST', body }).then(() => {});
  const info = (t) => post('/__info', t);
  const fail = (e) => post('/__err', (e && e.stack) || String(e));

  let button = -1;
  const padDesc = () => [{
    index: 2, connected: true, mapping: 'standard', id: 'shot pad',
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === button, value: Number(i === button) })),
    axes: [0, 0, 0, 0]
  }];
  Object.defineProperty(navigator, 'getGamepads', { value: padDesc });

  const ready = setInterval(() => {
    if (!window.game?.step) return;
    clearInterval(ready);
    run().catch(fail);
  }, 100);

  async function run() {
    const api = window.game;
    api.manual = true; // drive the sim by hand instead of the rAF loop
    const press = (i) => { button = i; api.step(1 / 30); button = -1; api.step(1 / 30); };
    press(0); // A on the main menu
    if (api.director.state !== 'playing') api.unpause();
    if (api.director.state !== 'playing') { await fail(new Error('never reached the playing state')); return; }

    // --set key=value (repeatable): flip any setting for the shot, so the
    // cost of a subsystem can be measured by turning it off (--set
    // shadows=0 --set ssao=false --set grass=0).
    for (const pair of (q.get('shotSet') || '').split(';').filter(Boolean)) {
      const [key, raw] = pair.split('=');
      let value = raw;
      if (raw === 'true') value = true;
      else if (raw === 'false') value = false;
      else if (raw !== '' && !Number.isNaN(Number(raw))) value = Number(raw);
      api.settings.set(key, value);
    }

    const w = api.world;
    w.freezeTime = true;
    if (q.has('shotT')) w.timeOfDay = Number(q.get('shotT'));
    if (q.has('shotFog')) w.fogStrength = Number(q.get('shotFog'));
    if (q.has('shotWeather')) w.weather = Number(q.get('shotWeather'));

    const off = (q.get('shotPos') || '').split(',').map(Number);
    if (off.length === 2 && off.every(Number.isFinite)) {
      api.player.pos.set(api.player.pos.x + off[0], api.player.pos.y, api.player.pos.z + off[1]);
    }
    if (q.has('shotYaw')) api.player.setRotation(Number(q.get('shotYaw')), Number(q.get('shotPitch') || 0));
    if (q.get('shotWalk')) {
      const yaw = api.player.yaw;
      for (let i = 0; i < 30; i++) api.step(1 / 30, false);
      await info(`walked to ${api.player.pos.x.toFixed(1)},${api.player.pos.z.toFixed(1)} (yaw kept ${yaw.toFixed(2)})`);
    }

    const canvas = api.renderer.domElement;
    const W = canvas.width, H = canvas.height;
    const surf = document.createElement('canvas');
    surf.width = W; surf.height = H;
    const ctx = surf.getContext('2d');
    const snap = () => {
      ctx.drawImage(canvas, 0, 0, W, H);
      return ctx.getImageData(0, 0, W, H).data;
    };
    const save = async (tag, data) => {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(data), W, H), 0, 0);
      await post('/__png', tag + '|' + surf.toDataURL('image/png'));
    };

    api.step(0.2, false);
    // --dark: zero the torch light pool every frame, to judge glows and bloom
    // against moonlight only.
    if (q.get('shotDark')) {
      const b = api.director.base;
      const orig = b.updateTorches.bind(b);
      b.updateTorches = (dt, night, p) => {
        orig(dt, night, p);
        for (const L of b.lights) L.intensity = 0;
      };
    }
    // --zombie N: pose a line of zombies in front of the camera so eye glow
    // and bloom can be judged at close, mid and long range.
    if (q.get('shotZombie')) {
      const dir = new api.THREE.Vector3();
      api.camera.getWorldDirection(dir);
      const n = Number(q.get('shotZombie'));
      for (let i = 0; i < n; i++) {
        const d = 3 + i * 6;
        const z = api.zombies.spawn(api.player.pos.x + dir.x * d, api.player.pos.z + dir.z * d,
          { health: 120, speed: 0, type: i === n - 1 ? 'brute' : 'walker', damage: 0 });
        z.t = 1.4;
      }
      api.step(0.5, false);
    }
    // --squall: jump the world clock into the first scheduled squall and run
    // until the curtain is up, to look at rain and the wet sheen.
    if (q.get('shotSquall')) {
      const sq = api.world.squalls[0];
      api.world.clock = sq.start + sq.len * 0.5;
      for (let i = 0; i < 150; i++) api.step(1 / 30, false);
    }
    const bark = api.director.base?.mats?.bark;
    await info(`${W}x${H} tod=${w.timeOfDay.toFixed(3)} fog=${w.fogStrength} ssao=${api.settings.get('ssao')} rain=${w.rain.toFixed(2)} wet=${w.wet.toFixed(2)} `
      + `wetMats=${(w.wetMats || []).length} barkRough=${bark ? bark.roughness.toFixed(2) : '-'} of dry ${bark ? bark.userData.dryRough.toFixed(2) : '-'} `
      + `terrain uRain=${w.terrainMat?.userData?.uniforms?.uRain?.value?.toFixed?.(2)} `
      + `shelter=${w.shelter.toFixed(2)} curtain=${(w.rain * (1 - 0.92 * w.shelter)).toFixed(2)}`);

    // --stats: no screenshot, just a frame-budget readout. autoReset is turned
    // off so the counters accumulate over every pass of a frame (scene, AO,
    // viewmodel, bloom, god rays, grade, plus the shadow passes).
    if (q.get('shotStats')) {
      const r = api.renderer;
      const frames = Number(q.get('shotStats'));
      r.info.autoReset = false;
      const times = [], calls = [], tris = [];
      let shadowRenders = 0;
      const sm = api.renderer.shadowMap;
      const origShadowRender = sm.render.bind(sm);
      sm.render = (lights, scene, cam) => { shadowRenders++; return origShadowRender(lights, scene, cam); };
      // The PMREM environment refresh is a whole extra scene render, so count
      // how many land inside the measured window before blaming the shaders.
      let envRefreshes = 0;
      const origEnv = api.world.updateEnvironment.bind(api.world);
      api.world.updateEnvironment = () => { envRefreshes++; return origEnv(); };
      for (let i = 0; i < frames; i++) {
        r.info.reset();
        const t0 = performance.now();
        await api.step(1 / 30, true);
        times.push(performance.now() - t0);
        calls.push(r.info.render.calls);
        tris.push(r.info.render.triangles);
      }
      const avg = times.reduce((a, b) => a + b, 0) / times.length;
      const sorted = times.slice().sort((a, b) => a - b);
      const cSorted = calls.slice().sort((a, b) => a - b);
      const tSorted = tris.slice().sort((a, b) => a - b);
      const stats = r.info;
      const meanCalls = calls.reduce((a, b) => a + b, 0) / calls.length;
      const meanTris = tris.reduce((a, b) => a + b, 0) / tris.length;
      await post('/__info', `draw calls ${meanCalls.toFixed(0)} (min ${cSorted[0]}, max ${cSorted[cSorted.length - 1]})`
        + ` | triangles ${(meanTris / 1e3).toFixed(0)}k (min ${(tSorted[0] / 1e3).toFixed(0)}k, max ${(tSorted[tSorted.length - 1] / 1e3).toFixed(0)}k)`
        + ` | programs ${stats.programs.length} | geometries ${stats.memory.geometries} | textures ${stats.memory.textures}`
        + ` | frame cpu avg ${avg.toFixed(1)} ms, p95 ${sorted[Math.floor(sorted.length * 0.95)].toFixed(1)} ms`
        + ` | zombies ${api.zombies.list.length}, rain ${w.rain.toFixed(2)}, shadowPasses ${shadowRenders}, envRefreshes ${envRefreshes}`);
      {
        // Scene-graph cost per frame: how many objects walk updateMatrixWorld.
        let objects = 0, frozen = 0;
        api.scene.traverse((o) => { objects++; if (o.matrixWorldAutoUpdate === false) frozen++; });
        const t0 = performance.now();
        for (let i = 0; i < 60; i++) api.scene.updateMatrixWorld();
        const graphMs = (performance.now() - t0) / 60;
        await post('/__info', `scene graph: ${objects} objects (${frozen} frozen subtrees), `
          + `updateMatrixWorld ${graphMs.toFixed(2)} ms/frame`);
      }
      {
        // Where the draw calls come from: batch by material and object kind,
        // so a merge/batching decision can be made on numbers.
        const byMat = new Map();
        let meshes = 0, instanced = 0, sprites = 0, points = 0;
        api.scene.traverse((o) => {
          if (o.isInstancedMesh) { instanced++; }
          else if (o.isMesh) { meshes++; }
          else if (o.isSprite) { sprites++; } else if (o.isPoints) { points++; }
          const list = o.isMesh || o.isInstancedMesh ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
          for (const m of list) {
            const kind = `${m.type}${m.map ? '/tex' : m.isSpriteMaterial ? '/sprite' : '/flat'}`;
            byMat.set(kind, (byMat.get(kind) || 0) + 1);
          }
        });
        const top = [...byMat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
        await post('/__info', `objects: ${meshes} meshes, ${instanced} instanced, ${sprites} sprites, ${points} points`
          + ` | by material kind: ${top.map(([k, v]) => `${k}=${v}`).join(' ')}`
          + ` | base group children=${api.director.base.group.children.length}`
          + ` | buildings children=${api.world.buildings?.group?.children?.length ?? 'n/a'}`);
      }
      {
        const cam = api.camera.position;
        await post('/__info', `zombie faces: ` + api.zombies.list.map((z) => {
          const d = Math.hypot(z.pos.x - cam.x, z.pos.z - cam.z);
          return `${d.toFixed(0)}m${z.faceVisible ? '+face' : '-'}`;
        }).join(' '));
      }
      await post('/__info', `shadow: cast=${api.world.sun.castShadow} autoUpdate=${api.world.sun.shadow.autoUpdate}`
        + ` movingCasters=${w.movingCasters} frames=${w.shadowFrames} sunIntensity=${api.world.sun.intensity.toFixed(2)}`
        + ` shadowMapRenders=${shadowRenders} of ${frames} frames`
        + ` map=${!!api.world.sun.shadow.map} mapSize=${api.world.sun.shadow.mapSize.x}`);
      r.info.autoReset = true;
      await post('/__done', 'done');
      return;
    }

    // --zlod off: disable the zombie face LOD (huge thresholds) so the saving
    // it buys can be measured as a draw-call difference, not assumed.
    if (q.get('shotZlod') === 'off') {
      api.zombies.faceDetailDist = 9999;
      api.zombies.stareDist = 9999;
    }
    // --bench N: hammer the effects pool (blood, sparks, plasma, tracers, flash
    // spheres) and time it, so allocation and shader-program churn shows up as
    // a number instead of an invisible hitch.
    if (q.get('shotBench')) {
      const e = api.effects;
      const V = api.THREE.Vector3;
      const from = new V(0, 2, 8), to = new V(6, 2.4, 14), dir = new V(0, 1, 0);
      const rounds = Number(q.get('shotBench'));
      for (let warm = 0; warm < 5; warm++) { e.blood(from, dir, true); e.update(1 / 30); }
      const t0 = performance.now();
      for (let i = 0; i < rounds; i++) {
        e.blood(from, dir, true);
        e.dirt(from, dir);
        e.sparks(from);
        e.plasmaBurst(from, 3);
        for (let k = 0; k < 6; k++) e.tracer(from, to, [2, 1.6, 0.8], 0.02);
        e.update(1 / 30);
      }
      const ms = performance.now() - t0;
      await post('/__info', `effects barrage: ${rounds} rounds in ${ms.toFixed(1)} ms `
        + `(${(ms / rounds).toFixed(2)} ms/round) | programs ${api.renderer.info.programs.length}`
        + ` | flash meshes ${e.group.children.filter((c) => c.isMesh && c.geometry === e.flashGeo).length}`);
      await post('/__done', 'done');
      return;
    }

    if (!q.get('shotCompare')) {
      await api.step(1 / 30, true);
      const A = snap(); // the reference frame every ablation below diffs against
      await save('shot', A);
      if (q.get('shotGlowAblate')) {
        // Measure the eye glow instead of squinting at it: render with the glow
        // sprites hidden and report what they contributed.
        api.zombies.list.forEach((z) => { z.glow.visible = false; });
        await api.step(1 / 30, true);
        const B = snap();
        let lifted = 0, peak = 0, bx = 0, by = 0;
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const k = (y * W + x) * 4;
            const d = Math.max(A[k] - B[k], A[k + 1] - B[k + 1], A[k + 2] - B[k + 2]);
            if (d > 6) lifted++;
            if (d > peak) { peak = d; bx = x; by = y; }
          }
        }
        await save('shot_noglow', B);
        await info(`eye glow lifts ${lifted} pixels, peak +${peak} at ${bx},${by}`);
        api.zombies.list.forEach((z) => { z.glow.visible = true; });
        await api.step(1 / 30, true);
        snap(); // leave the glowing frame on the surface for --crop
      }
      if (q.get('shotRainAblate')) {
        // Measure the curtain instead of squinting at it: hide the rain points
        // for one frame and report what they covered.
        api.world.rainFx.points.visible = false;
        await api.step(1 / 30, true);
        const B = snap();
        api.world.rainFx.points.visible = true;
        let lifted = 0, peak = 0;
        for (let k = 0; k < A.length; k += 4) {
          const d = Math.max(Math.abs(A[k] - B[k]), Math.abs(A[k + 1] - B[k + 1]), Math.abs(A[k + 2] - B[k + 2]));
          if (d > 4) lifted++;
          if (d > peak) peak = d;
        }
        await info(`rain curtain covers ${lifted} pixels, peak delta ${peak}`);
        await save('shot_no_rain', B);
        await api.step(1 / 30, true);
        snap(); // glowing frame back for --crop
      }
      // --wet-probe: render one box with a wetified material into a small
      // target from above and below, dry and soaked, and print the face
      // luminance. Undersides must barely move; smoother materials must react
      // harder than rough ones.
      if (q.get('shotWetProbe')) {
        const r2 = api.renderer;
        const target = new api.world.envRT.constructor(64, 64);
        const scene2 = new api.scene.constructor();
        scene2.environment = api.world.envRT.texture;
        const sunUp = new api.world.sun.constructor(0xffffff, 2.4);
        sunUp.position.set(0, 4, 1);
        const sunDown = new api.world.sun.constructor(0xffffff, 2.4);
        sunDown.position.set(0, -4, -1);
        const hemi = new api.world.hemi.constructor(0xffffff, 0x000000, 0.25);
        scene2.add(sunUp, sunDown, hemi);
        let boxCtor = null;
        api.scene.traverse((o) => {
          if (!boxCtor && o.isMesh && o.geometry && o.geometry.type === 'BoxGeometry') boxCtor = o.geometry.constructor;
        });
        await info(`probe: boxCtor=${!!boxCtor} wetMats=${api.world.wetMats.length} patched=${api.world.wetInstalled}`);
        // Two materials, wetified with their own dry roughness captured: a
        // rough one and a smooth one. uWetBase is read at install time, so the
        // value has to be set before wetify, not between renders.
        const roughMat = new (api.director.base.mats.bark.constructor)(0xb3a796);
        roughMat.roughness = 0.92;
        api.world.wetify(roughMat);
        const smoothMat = new (api.director.base.mats.bark.constructor)(0xb3a796);
        smoothMat.roughness = 0.25;
        api.world.wetify(smoothMat);
        const mesh = new (api.scene.children.find((o) => o.isMesh).constructor)(new boxCtor(1.6, 0.3, 1.6), roughMat);
        mesh.position.set(0, 0, 0);
        scene2.add(mesh);
        const cam = api.camera.clone();
        cam.near = 0.05; cam.far = 50; cam.aspect = 1; cam.updateProjectionMatrix();
        const lum = () => {
          // The wetness mask reads the world's up vector in view space from a
          // CPU-side uniform, so the probe has to feed it its own camera.
          const inv = new (cam.matrixWorld.constructor)().copy(cam.matrixWorld).invert();
          api.world.wetSky.value.set(0, 1, 0).transformDirection(inv);
          r2.setRenderTarget(target);
          r2.render(scene2, cam);
          r2.setRenderTarget(null);
          const buf = new Uint8Array(64 * 64 * 4);
          r2.readRenderTargetPixels(target, 0, 0, 64, 64, buf);
          let sum = 0;
          for (let p = 0; p < buf.length; p += 4) {
            sum += 0.299 * buf[p] + 0.587 * buf[p + 1] + 0.114 * buf[p + 2];
          }
          return sum / (64 * 64);
        };
        const level = api.world.wetU.value;
        cam.position.set(0, 1.3, 0.7); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
        // Control: the same box with an unpatched material, to tell a black
        // shader apart from a black render target.
        mesh.material = new (api.director.base.mats.bark.constructor)(0xb3a796);
        const control = lum();
        mesh.material = roughMat;
        api.world.wetU.value = 0; const topDry = lum();
        api.world.wetU.value = 1; const topWet = lum();
        mesh.material = smoothMat;
        api.world.wetU.value = 0; const smoothDry = lum();
        api.world.wetU.value = 1; const smoothWet = lum();
        cam.position.set(0, -1.3, -0.7); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
        mesh.material = roughMat;
        api.world.wetU.value = 0; const underDry = lum();
        api.world.wetU.value = 1; const underWet = lum();
        api.world.wetU.value = level;
        target.dispose();
        const rel = (dry, wet) => ((wet - dry) / dry * 100).toFixed(1);
        await info(`wet probe: control ${control.toFixed(1)}, rough top ${topDry.toFixed(1)} -> ${topWet.toFixed(1)} (${rel(topDry, topWet)}%), `
          + `smooth top ${smoothDry.toFixed(1)} -> ${smoothWet.toFixed(1)} (${rel(smoothDry, smoothWet)}%), `
          + `underside ${underDry.toFixed(1)} -> ${underWet.toFixed(1)} (${rel(underDry, underWet)}%)`);
      }
      if (q.get('shotWetAblate')) {
        // Same view bone dry, to measure what the wet sheen actually contributes
        // rather than trusting an eyeball against an overcast sky.
        // Wet vs bone dry, with the rain curtain dropped from BOTH frames so
        // only the surfaces may differ: the distribution of the difference is
        // what separates hollows filling in from a film laid on evenly.
        const rainLevel = w.rain, wet = w.wet;
        w.rain = 0;
        await api.step(1 / 30, true);
        const wetFrame = snap();      // soaked ground, no curtain
        w.wet = 0;
        await api.step(1 / 30, true);
        const B = snap();             // same ground, dry
        w.rain = rainLevel; w.wet = wet;
        let sum = 0, lifted = 0, peak = 0, unchanged = 0, strong = 0;
        for (let k = 0; k < B.length; k += 4) {
          const d = Math.abs(wetFrame[k] - B[k]) + Math.abs(wetFrame[k + 1] - B[k + 1]) + Math.abs(wetFrame[k + 2] - B[k + 2]);
          sum += d;
          if (d > 12) lifted++;
          if (d <= 3) unchanged++;
          if (d > 60) strong++;
          if (d > peak) peak = d;
        }
        const total = B.length / 4;
        // How much of the island's baked basin field stands water at this
        // rain level. Mirrors the shader's poolDepth test (upper bound: the
        // CPU mirror cannot see the surface normal, so steep cells inside a
        // basin are still counted).
        let flooding = 0, basins = 0;
        {
          const pd = api.world.puddleData;
          // Read the level from before the ablation: applyWetness(0) already
          // zeroed the uniform, and this mirror wants the soaked value.
          const soakedLevel = wet;
          for (let i = 0; i < pd.length; i += 4) {
            if (pd[i] > 0) basins++;
            const shelter = pd[i + 1] / 255;
            const level = soakedLevel * (1 - shelter);
            const need = 0.66 - 0.46 * level + (pd[i + 2] / 255 - 0.5) * 0.12;
            if (level > 0.04 && pd[i] / 255 > need) flooding++;
          }
        }
        await info(`wet vs dry: mean per-pixel delta ${(sum / total / 3).toFixed(1)}, `
          + `unchanged ${((unchanged / total) * 100).toFixed(0)}% of pixels, `
          + `${lifted} differ by >4/channel, ${strong} strongly (>20/channel), peak ${peak}; `
          + `basin cells ${basins}, flooding now ${flooding}`);
        await save('shot_dry', B);
        await api.step(1 / 30, true);
        snap(); // wet frame back on the surface for --crop
      }
      // --torch-probe: measure what a torch's point light actually lifts off
      // the environment instead of eyeballing a dark screen. Walks in on the
      // camp torch nearest the spawn at 3/6/10/16 m, flame sprites hidden in
      // both frames so the delta is the light pool alone, not its bloom.
      if (q.get('shotTorchProbe')) {
        const b = api.director.base;
        let hideFlames = false, zeroMine = -1;
        const orig = b.updateTorches.bind(b);
        b.updateTorches = (dt, night, p) => {
          orig(dt, night, p);
          // The flame sprites and their bloom stay out of both frames, so the
          // difference is the light pool on the environment. The zeroing has
          // to happen after the ramp, or updateTorches overwrites it.
          if (hideFlames) for (const t of b.torches) { t.flame.visible = t.halo.visible = false; }
          if (zeroMine >= 0) b.lights[zeroMine].intensity = 0;
        };
        // Mean of the lower centre band: where a torch pool lands on the
        // ground and the palisade in front of the camera.
        const lum = (data) => {
          let sum = 0, n = 0;
          for (let y = Math.floor(H * 0.35); y < H; y += 2) {
            for (let x = Math.floor(W * 0.2); x < Math.floor(W * 0.8); x += 2) {
              const k = (y * W + x) * 4;
              sum += 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2];
              n++;
            }
          }
          return sum / n;
        };
        const sp = api.player.pos;
        let tr = b.torches[0], best = Infinity;
        for (const t of b.torches) {
          const d = Math.hypot(t.x - sp.x, t.z - sp.z);
          if (d < best) { best = d; tr = t; }
        }
        const torchIndex = b.torches.indexOf(tr);
        const len = Math.hypot(tr.x - sp.x, tr.z - sp.z) || 1;
        const nx = (sp.x - tr.x) / len, nz = (sp.z - tr.z) / len; // away from the wall
        hideFlames = true;
        const rows = [];
        for (const d of [3, 6, 10, 16]) {
          const cx = tr.x + nx * d, cz = tr.z + nz * d;
          const gy = api.world.getHeight(cx, cz);
          api.player.pos.set(cx, gy, cz);
          api.player.eyeFloor = gy;
          api.player.setRotation(Math.atan2(cx - tr.x, cz - tr.z),
            Math.atan2(tr.y - gy - 1.6, d));
          // 3 s of settling: the pool parks on the nearest torches, fades the
          // ones it leaves out and ramps the new ones back up.
          for (let i = 0; i < 90; i++) await api.step(1 / 30, false);
          const mine = b.lightSlots.findIndex((s) => s.torch === torchIndex);
          await api.step(1 / 30, true);
          const liveFrame = snap();
          const live = lum(liveFrame);
          zeroMine = mine;
          await api.step(1 / 30, true);
          const moon = lum(snap());
          zeroMine = -1;
          if (d === 3) await save('shot_torch_3m', liveFrame);
          if (d === 16) await save('shot_torch_16m', liveFrame);
          rows.push(`  ${String(d).padStart(2)} m: torch lifts ${(live - moon).toFixed(1)} `
            + `(no torch ${moon.toFixed(1)}, with ${live.toFixed(1)}) `
            + `${mine >= 0 ? `slot ${mine} at ${b.lightSlots[mine].cur.toFixed(2)}` : 'UNOWNED'}`);
        }
        await info(`torch pool reach from a camp torch at y=${tr.y.toFixed(2)}:\n` + rows.join('\n'));
        await post('/__done', 'done');
        return;
      }
      // --sidearm knife|machete|crowbar: draw a sidearm in the camp and swing
    // it, so the melee models and the two-handed grip can be looked at.
    if (q.get('shotSidearm')) {
      api.step(1, false); // the opening weapon swap has to finish first
      // A zombie wandering into the foreground photographs as a "wrong
      // weapon": clear the round's dead so the frame holds only the hands.
      api.zombies.clear();
      api.weapons.giveSidearm(q.get('shotSidearm'));
      api.weapons.drawSidearm();
      api.step(0.7, false); // the draw is a 0.45 s switch
      api.weapons.melee();
      for (let i = 0; i < 20; i++) api.step(1 / 30, i === 12); // mid-swing
      const vis = Object.entries(api.weapons.models).filter(([, m]) => m.group.visible).map(([k]) => k);
      const box = (() => {
        const m = api.weapons.model(api.weapons.current);
        m.group.updateMatrixWorld(true);
        const b = new api.THREE.Box3().setFromObject(m.group);
        // The materials tell which builder actually ran: a knife is steel,
        // rubber and brass; a pistol is poly, parker, inset and tritium.
        const mats = [];
        m.group.traverse((o) => { if (o.isMesh) mats.push(o.material.color ? o.material.color.getHex().toString(16) : 'x'); });
        return `${b.min.x.toFixed(2)},${b.min.y.toFixed(2)},${b.min.z.toFixed(2)}..`
          + `${b.max.x.toFixed(2)},${b.max.y.toFixed(2)},${b.max.z.toFixed(2)}`
          + ` meshes ${mats.length} colours ${[...new Set(mats)].join(',')}`;
      })();
      await info(`sidearm asked ${q.get('shotSidearm')}: rack ${api.weapons.sidearm?.id}, drawn ${api.weapons.drawnSidearm},`
        + ` held ${api.weapons.current.id}, state ${api.weapons.state},`
        + ` visible models ${vis.join(',')} | ${box}`
        // Which groups are actually parented where, because the frame said
        // pistol while the state said crowbar: the render is the arbiter.
        + ` | root children ${api.weapons.root.children.length}: `
        + Object.entries(api.weapons.models).map(([k, m]) =>
            `${k} vis=${m.group.visible} parent=${m.group.parent === api.weapons.root ? 'root' : 'other'}`).join(' '));
      // --crop reads the surface, so hand it the frame that was just drawn
      // instead of the reference frame: otherwise a swing or a grenade is
      // photographed as whatever was on screen before it.
      snap();
      await save('shot_kit', snap());
    }
    // --throw frag|molotov|gas: spend one named grenade down the look axis
    // and keep rendering while it flies, lands and works. The pouch is forced
    // to one of that type so the order of the pouch is not in the way.
    if (q.get('shotThrow')) {
      const id = q.get('shotThrow');
      api.step(1, false); // likewise: a throw is refused mid-swap
      // The weapon lamp blows out the ground in front of the camera, and an
      // additive fire inside a saturated pool cannot be seen. Off for this
      // shot so the grenade's own light and particles are the only ones there.
      api.weapons.flashlightMode = 'off';
      api.weapons.pouch = { frag: 0, molotov: 0, gas: 0 };
      api.weapons.pouch[id] = 1;
      api.weapons.throwGrenade();
      // A frag is worth seeing at the blast; a bottle or a canister later,
      // once it has landed and is doing its work.
      const frames = id === 'frag' ? 55 : 110;
      for (let i = 0; i < frames; i++) api.step(1 / 30, i === frames - 1);
      const it = api.director.throwables.items[0];
      const p = api.player.pos;
      const alive = (L) => L.pool.alive.reduce((s, v) => s + v, 0);
      // Where the live additive particles actually are: a fire that is
      // simulated but never seen is a depth/position bug, and this says so.
      const near = (() => {
        const L = api.effects.layers[1], P = L.pool;
        let n = 0, sx = 0, sy = 0, sz = 0;
        for (let i = 0; i < P.capacity; i++) {
          if (!P.alive[i]) continue;
          n++; sx += P.x[i]; sy += P.y[i]; sz += P.z[i];
        }
        return n ? `${n} particles, mean ${sx / n | 0},${sy / n | 0},${sz / n | 0}` : 'none';
      })();
      await info(`threw ${id}: ${api.weapons.pouch[id]} left, live grenades ${api.director.throwables.items.length}`
        + `, lights lit ${api.director.throwables.lights.filter((f) => f.L.intensity > 0.01).length}`
        + `, particles additive ${alive(api.effects.layers[1])} normal ${alive(api.effects.layers[0])} | ${near}`
        + (it ? ` | grenade ${it.pos.x.toFixed(1)},${it.pos.y.toFixed(2)},${it.pos.z.toFixed(1)}`
          + ` is ${Math.hypot(it.pos.x - p.x, it.pos.z - p.z).toFixed(1)} m away, active ${it.active}`
          + `, flight ${it.t.toFixed(1)} s, life left ${it.life.toFixed(1)}` : ' | gone'));
      snap(); // likewise: the crop below must see the grenade, not the reference
      await save('shot_kit', snap());
    }
    if (q.get('shotCrop')) {
        const [x, y, w, h] = q.get('shotCrop').split(',').map(Number);
        const z = Number(q.get('shotZoom') || 3);
        const cc = document.createElement('canvas');
        cc.width = w * z; cc.height = h * z;
        const cx = cc.getContext('2d');
        cx.imageSmoothingEnabled = false; // keep pixels readable when zooming in
        cx.drawImage(surf, x, y, w, h, 0, 0, w * z, h * z);
        await post('/__png', 'shot_zoom|' + cc.toDataURL('image/png'));
      }
      await post('/__done', 'done');
      return;
    }

    const ssao = api.composer.passes.find((p) => p.ssaoMaterial);
    if (!ssao) { await fail(new Error('no SSAOPass in the composer')); return; }
    const withSprites = () => { // pre-fix AO buffer: mist/flame billboards included
      ssao.overrideVisibility = () => {
        api.scene.traverse((o) => {
          ssao._visibilityCache.set(o, o.visible);
          if (o.isPoints || o.isLine) o.visible = false;
        });
      };
    };
    const asNow = () => { delete ssao.overrideVisibility; };

    asNow(); await api.step(1 / 30, true);
    const A = snap();
    withSprites(); await api.step(1 / 30, true);
    const B = snap();
    asNow();

    const D = new Uint8ClampedArray(A.length);
    let changed = 0;
    for (let k = 0; k < A.length; k += 4) {
      const d = Math.max(Math.abs(A[k] - B[k]), Math.abs(A[k + 1] - B[k + 1]), Math.abs(A[k + 2] - B[k + 2]));
      if (d > 10) changed++;
      for (let c = 0; c < 3; c++) D[k + c] = Math.min(255, d * 6);
      D[k + 3] = 255;
    }
    await info(`AO difference: ${changed} pixels`);
    await save('ao_now', A);
    await save('ao_with_sprites', B);
    await save('ao_diff', D);
    await post('/__done', 'done');
  }
})();
