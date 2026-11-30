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
    await info(`${W}x${H} tod=${w.timeOfDay.toFixed(3)} fog=${w.fogStrength} ssao=${api.settings.get('ssao')} zombies=${api.zombies.list.length}`);

    if (!q.get('shotCompare')) {
      await api.step(1 / 30, true);
      await save('shot', snap());
      if (q.get('shotGlowAblate')) {
        // Measure the eye glow instead of squinting at it: render with the glow
        // sprites, then with them hidden, and report what they contributed.
        const A = snap();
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
