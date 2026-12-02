(() => {
  const report = (value) => fetch('/__result', { method: 'POST', body: value });
  window.addEventListener('error', (event) => report(event.error?.stack || event.message));
  window.addEventListener('unhandledrejection', (event) => report(event.reason?.stack || String(event.reason)));
  const error = console.error.bind(console);
  console.error = (...args) => {
    error(...args);
    if (args.some((item) => item instanceof Error)) report(args.map((item) => item.stack || String(item)).join(' '));
  };
  let api, movement = 0, aim = 0, button = -1;
  Object.defineProperty(window, 'game', { get: () => api, set: (value) => { api = value; api.manual = true; } });
  Object.defineProperty(navigator, 'getGamepads', {
    value: () => [{ index: 2, connected: true, mapping: 'standard', id: 'Xbox Test Controller',
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === button, value: Number(i === button) })),
      axes: [0, movement, aim, 0] }]
  });
  const step = (seconds = 0.033) => api.step(seconds);
  const press = (index) => { button = index; step(); button = -1; step(); };
  const $ = (id) => document.getElementById(id);
  const check = (value, description) => { if (!value) throw new Error(description); };
  const ready = setInterval(() => {
    if (!api?.step || !$('loading').classList.contains('done')) return;
    clearInterval(ready);
    try {
      check(api.world.seed === 220517, 'Requested test seed was ignored');
      check(api.director.base.windows.length === 16, 'Barricade count changed');
      check(api.world.buildings.lofts.length === 2, 'Upper floors are missing');
      press(0);
      check(api.director.state === 'playing', 'A did not start the game from the main menu');
      const start = api.player.pos.clone();
      movement = -1; step(0.55);
      check(api.player.pos.distanceTo(start) >= 1, 'Left stick did not move the player');
      press(10); step(0.12);
      check(api.player.running, 'L3 did not latch sprint');
      press(10);
      check(!api.player.running, 'Second L3 did not end sprint');
      movement = 0;
      // Torch lights must ramp, never snap: run the pooled lights through a
      // night walk and watch each one frame by frame.
      {
        const base = api.director.base;
        const tod = api.world.timeOfDay, frozen = api.world.freezeTime;
        const where = api.player.pos.clone();
        api.world.freezeTime = true;
        api.world.timeOfDay = 0.76;
        let jump = 0;
        let prev = base.lights.map((L) => L.intensity);
        movement = -1;
        for (let i = 0; i < 45; i++) {
          step();
          const now = base.lights.map((L) => L.intensity);
          for (let k = 0; k < now.length; k++) jump = Math.max(jump, Math.abs(now[k] - prev[k]));
          prev = now;
        }
        movement = 0;
        check(prev.some((v) => v > 0.5), 'Torches light the compound at night');
        check(jump < 4, `Torch lights ramp instead of popping (one-frame change reached ${jump.toFixed(1)})`);
        api.player.pos.copy(where);
        api.world.freezeTime = frozen;
        api.world.timeOfDay = tod;
      }
      // Rain: run the clock into a squall and confirm the curtain, the wet
      // sheen on timber, and the dry-off afterwards all follow the schedule.
      {
        const w = api.world, base = api.director.base;
        const savedClock = w.clock, savedSqualls = w.squalls, savedWeather = w.weather;
        const tod = w.timeOfDay, frozen = w.freezeTime;
        w.freezeTime = true;
        const sq = w.squalls[0];
        w.clock = sq.start + sq.len * 0.5;
        for (let i = 0; i < 120; i++) step();
        check(w.rain > 0.25, `Rain swells inside a squall (got ${w.rain.toFixed(2)})`);
        check(w.rainFx.points.visible && w.rainFx.points.geometry.drawRange.count > 1000,
          'The rain curtain is drawn during a squall');
        check(w.wet > 0.2, 'The ground turns wet while it rains');
        const bark = base.mats.bark;
        // Wetness is a shader pass driven by one shared level uniform (see
        // materials.installWetness), so the material keeps its dry roughness and
        // the shader decides how slick it looks - which it can only do if it
        // knows which way the surface faces and what the surface is made of.
        check(bark.userData.wetPatched === true && w.wetU.value > 0.2,
          'Timber gets the wetness pass under rain');
        check(Math.abs(bark.roughness - bark.userData.dryRough) < 1e-6,
          'The material keeps its dry roughness: wetness is computed in the shader');
        check(w.terrainMat.userData.uniforms.uRain.value > 0.2, 'The terrain shader gets the wetness term');
        check(w.wetInstalled > 0, 'The wetness pass was installed on scene materials');
        // Puddle basins and roof shelter are baked into one grid (see
        // World.bakePuddles / bakeShelter): rain needs somewhere to stand in,
        // and somewhere to be dry under.
        {
          let basins = 0, shaded = 0;
          for (let i = 0; i < w.puddleData.length; i += 4) {
            if (w.puddleData[i] > 40) basins++;
            if (w.puddleData[i + 1] > 128) shaded++;
          }
          const cells = w.puddleGrid * w.puddleGrid;
          check(basins > 400 && basins < cells * 0.5, 'The bake finds hollows, not the whole island');
          // Roofs are a small share of a 400 m island: 66 slabs cover a few
          // hundred of the 65,536 cells, which is what the bake reports.
          check(shaded > 100 && shaded < cells * 0.2,
            `Roof slabs mark ground out of the rain (slabs=${w.buildings.slabs.length} basins=${basins} shaded=${shaded})`);
        }
        // --- wetness shading probe -------------------------------------------
        // Which way a surface faces, and how rough it is when dry, are only
        // observable in pixels, so render one box into a private render target
        // in a private scene: lit evenly from above and below, viewed from
        // above and below, dry and soaked. A rail's underside that is lit just
        // as well as its top must barely change under rain, its top has to
        // darken, and a smooth surface has to keep its brightness where a rough
        // one only soots - which is what "rougher surfaces stay less shiny"
        // means in pixels.
        {
          const renderer = api.renderer;
          const RT = api.world.envRT.constructor;
          const target = new RT(64, 64);
          const scene2 = new api.scene.constructor();
          // Diagnostic: a known-colour background tells a broken readback apart
          // from a black material.
          scene2.background = new (api.scene.background.constructor)(1, 0, 0);
          scene2.environment = api.world.envRT.texture;
          const sunUp = new api.world.sun.constructor(0xffffff, 2.4);
          sunUp.position.set(0, 4, 1);
          const sunDown = new api.world.sun.constructor(0xffffff, 2.4);
          sunDown.position.set(0, -4, -1);
          const hemi = new api.world.hemi.constructor(0xffffff, 0x000000, 0.25);
          scene2.add(sunUp, sunDown, hemi);
          // Sit the probe on a grid cell the bake says is out of the rain-free
          // air (shelter channel 0), so the roof mask cannot confuse the test.
          let gx = 0, gz = 0;
          for (let i = 0; i < w.puddleData.length; i += 4) {
            if (w.puddleData[i + 1] === 0) {
              const k = i / 4;
              gx = ((k % w.puddleGrid + 0.5) / w.puddleGrid - 0.5) * 400;
              gz = ((Math.floor(k / w.puddleGrid) + 0.5) / w.puddleGrid - 0.5) * 400;
              break;
            }
          }
          // A flat box with known faces: the top face points at the sky, the
          // bottom face points at the ground, so one number per face per wet
          // level isolates the mask from everything else.
          let boxCtor = null;
          api.scene.traverse((o) => { if (!boxCtor && o.isMesh && o.geometry?.type === 'BoxGeometry') boxCtor = o.geometry.constructor; });
          const mesh = new (api.scene.children.find((c) => c.isMesh).constructor)(new boxCtor(1.6, 0.3, 1.6), api.director.base.mats.bark);
          const cam = api.camera.clone();
          cam.near = 0.05; cam.far = 50; cam.aspect = 1; cam.updateProjectionMatrix();
          // uWetBase is captured when the pass is installed, so each test
          // material has to carry its dry roughness before wetify.
          const roughMat = new (api.director.base.mats.bark.constructor)(0xb3a796);
          roughMat.roughness = 0.92;
          w.wetify(roughMat);
          const smoothMat = new (api.director.base.mats.bark.constructor)(0xb3a796);
          smoothMat.roughness = 0.25;
          w.wetify(smoothMat);
          // Control render with an unpatched material: it separates a broken
          // render target from a material that failed to shade.
          const controlMat = new (api.director.base.mats.bark.constructor)(0xb3a796);
          let __probeCalls = 0, __probeMean = 0;
          const luminance = () => {
            // The wetness mask reads a CPU-side up-vector uniform, so feed the
            // probe camera's own view transform before each render.
            const inv = new (cam.matrixWorld.constructor)().copy(cam.matrixWorld).invert();
            w.wetSky.value.set(0, 1, 0).transformDirection(inv);
            renderer.setRenderTarget(target);
            renderer.render(scene2, cam);
            __probeCalls = renderer.info.render.calls;
            renderer.setRenderTarget(null);
            const buf = new Uint8Array(64 * 64 * 4);
            renderer.readRenderTargetPixels(target, 0, 0, 64, 64, buf);
            let all = 0;
            for (let p = 0; p < buf.length; p += 4) {
              all += 0.299 * buf[p] + 0.587 * buf[p + 1] + 0.114 * buf[p + 2];
            }
            __probeMean = all / (64 * 64);
            let sum = 0, n = 0;
            for (let y = 28; y < 36; y++) {
              for (let x = 28; x < 36; x++) {
                const p = (y * 64 + x) * 4;
                sum += 0.299 * buf[p] + 0.587 * buf[p + 1] + 0.114 * buf[p + 2];
                n++;
              }
            }
            return sum / n;
          };
          const level = w.wetU.value;
          const wetOn = (v) => { w.wetU.value = v; w.terrainMat.userData.uniforms.uRain.value = v; };
          mesh.position.set(gx, 0, gz);
          mesh.scale.setScalar(0.6);
          scene2.add(mesh);
          mesh.material = controlMat;
          cam.position.set(gx, 1.3, gz + 0.7);
          cam.lookAt(gx, 0, gz);
          cam.updateMatrixWorld(true);
          wetOn(0); const control = luminance();
          mesh.material = roughMat;
          wetOn(0); const roughDry = luminance();
          wetOn(1); const roughWet = luminance();
          mesh.material = smoothMat;
          wetOn(0); const smoothDry = luminance();
          wetOn(1); const smoothWet = luminance();
          // From below: the rough timber again, equally lit, facing the ground.
          // Rain cannot land on it, so the two renders must be the same pixels.
          mesh.material = roughMat;
          cam.position.set(gx, -1.3, gz - 0.7);
          cam.lookAt(gx, 0, gz);
          cam.updateMatrixWorld(true);
          wetOn(0); const underDry = luminance();
          wetOn(1); const underWet = luminance();
          wetOn(level);
          scene2.remove(mesh);
          target.dispose();
          const rel = (dry, wet) => Math.abs((wet - dry) / dry);
          check(Math.abs(underWet - underDry) < 3,
            `Undersides stay dry under rain (that face moved ${Math.abs(underWet - underDry).toFixed(1)} of 255)`);
          check(roughWet < roughDry * 0.8,
            `Sky-facing timber darkens under rain (${roughDry.toFixed(1)} -> ${roughWet.toFixed(1)})`);
          // The rough surface only soots under rain; the smooth one keeps its
          // brightness because the water film on it mirrors the sky.
          check(rel(smoothDry, smoothWet) < rel(roughDry, roughWet) * 0.7,
            `Rough surfaces darken, smooth ones gain mirror (rough ${(rel(roughDry, roughWet) * 100).toFixed(0)}%, `
            + `smooth ${(rel(smoothDry, smoothWet) * 100).toFixed(0)}%)`);
          window.__wetProbe = { roughDry, roughWet, smoothDry, smoothWet, underDry, underWet };
        }
        // Dry-down: with the schedule cleared and no storm floor, the curtain
        // must stop while the ground keeps a long wet tail.
        const soaked = w.wet;
        w.squalls = [];
        w.weather = 0;
        w.clock = sq.start + sq.len + 60;
        for (let i = 0; i < 260; i++) step();
        check(w.rain < 0.02 && !w.rainFx.points.visible, 'Rain stops once the squall ends');
        check(w.wet < soaked && w.wet > 0.2,
          `Wet ground lingers after the rain (from ${soaked.toFixed(2)} to ${w.wet.toFixed(2)})`);
        // Rain audio can only be proven in a real browser: its noise loop has
        // to be long enough that the hiss cannot come back on a beat (the
        // shared 2 s wind buffer did exactly that), and the graph - filters,
        // buffer source and gain - has to survive the rain calls the game
        // makes every frame.
        {
          const a = api.audio;
          check(a.ctx && a.rainGain && a.rainCut && a.rainTop, 'The rain audio graph built');
          check(a.rainNoise.duration > 8 && a.rainNoise !== a.noise,
            `Rain loops its own long noise bed (shared ${a.noise.duration.toFixed(1)} s, rain ${a.rainNoise.duration.toFixed(1)} s)`);
        }
        w.squalls = savedSqualls;
        w.weather = savedWeather;
        api.world.clock = savedClock;
        api.world.freezeTime = frozen;
        api.world.timeOfDay = tod;
      }
      // --- the kit: sidearm slot and grenade pouch ---------------------------------
      // Everything here runs through the controller bindings a player would
      // use (Back draws the sidearm, Left bumper throws the next grenade), so
      // the wiring and the mechanics are both under test.
      {
        const G = api.director, W = api.weapons, T = api.THREE;
        const where = api.player.pos.clone();
        const frozen = api.world.freezeTime, tod = api.world.timeOfDay;
        const guns = W.inventory.length;
        api.world.freezeTime = true;
        api.world.timeOfDay = 0.78;
        api.player.pos.set(0, api.world.getHeight(0, 0), 0);
        api.player.eyeFloor = api.player.pos.y;
        api.player.setRotation(0.7, 0);
        step(0.3);
        const fwd = api.camera.getWorldDirection(new T.Vector3());
        const inFront = (d) => api.zombies.spawn(api.player.pos.x + fwd.x * d,
          api.player.pos.z + fwd.z * d, { health: 1e9, speed: 0, type: 'walker', damage: 0 });

        press(8); // the sidearm key: issue and draw a knife
        check(W.sidearm?.id === 'knife' && W.drawnSidearm, 'The sidearm key did not draw a combat knife');
        check(W.inventory.length === guns, 'The melee slot displaced one of the guns');
        step(0.6); // the draw is a 0.45 s switch, not an instant swap
        check(W.current.id === 'knife' && W.def.melee, 'The held item is not the sidearm');
        check(W.state === 'idle', 'The draw never settled');

        // Reach is the difference between the sidearms: a crowbar bites where
        // a knife cannot. The counters only move on a kill, so this one gets
        // a body that can actually die.
        W.giveSidearm('crowbar');
        step(0.6);
        let bar = api.zombies.spawn(api.player.pos.x + fwd.x * 1.7, api.player.pos.z + fwd.z * 1.7,
          { health: 200, speed: 0, type: 'walker', damage: 0 });
        W.melee();
        step(1.0);
        check(bar.state === 'dead', 'A crowbar swing did not take the kill it was on top of');
        check(G.run.melee > 0 && G.run.byWeapon.crowbar > 0, 'A crowbar kill is not tracked as a sidearm hit');
        api.zombies.clear();
        W.giveSidearm('knife');
        step(0.3);
        let far = inFront(1.9);
        const farBefore = far.health;
        W.melee();
        step(1.0);
        check(far.health === farBefore, 'A knife out-reached its own reach');
        api.zombies.clear();

        // The grenade pouch spends in order, and none of it can touch the
        // player: a frag detonated at the thrower's own feet hurts nothing.
        W.drawSidearm(false);
        step(0.6); // stowing the sidearm is a swap: throwing mid-swap is refused
        const health = G.health;
        api.player.pitch = -1.25; // straight down at the feet
        step(0.1);
        check(W.pouch.frag === 2, 'A run does not start with two frags');
        press(4); // throw
        check(W.pouch.frag === 1 && W.state === 'throwing', 'The throw key did not spend a frag');
        step(4);
        check(G.throwables.items.length === 0, 'The frag is still flying long after its fuse');
        check(G.health === health, 'A grenade damaged the player who threw it');
        api.player.pitch = 0;
        step(0.3);

        // The rest of the pouch works on a radius and a timer. A level throw
        // carries about 13 m and the exact landing depends on the ground, so
        // the zombies stand in a line down the throw axis: whichever item
        // lands, something is close enough to be affected.
        W.pouch = { frag: 0, molotov: 1, gas: 1 };
        const row = [3, 6, 9, 12, 15].map((d) => inFront(d));
        const damaged = () => row.reduce((s, z) => s + (1e9 - z.health), 0);
        press(4);
        step(8);
        check(W.pouch.molotov === 0, 'The throw after the frags did not take a molotov');
        const burned = damaged();
        check(burned > 0, 'The molotov burned nothing in the line');
        press(4);
        step(8);
        check(W.pouch.gas === 0, 'The throw after the molotov did not take the acid gas');
        check(damaged() > burned, 'The acid gas did not choke anything in the line');
        // The gas is still choking the line at this point (its canister runs
        // long), so the empty-pouch check is about items, not damage.
        const live = G.throwables.items.length;
        press(4);
        step(0.2);
        check(W.pouch.frag === 0 && W.pouch.molotov === 0 && W.pouch.gas === 0,
          'An empty pouch kept throwing grenades');
        check(G.throwables.items.length === live, 'An empty throw put a grenade in the world');

        // Everything dry: the knife is issued on its own, and swinging it
        // still burns no ammo.
        for (const w of W.inventory) { w.mag = 0; w.reserve = 0; }
        W.drawSidearm(false);
        step(0.2);
        check(W.drawnSidearm && W.sidearm.id === 'knife', 'A dry player was never issued a knife');
        const shots = G.run.shots;
        W.triggerPressed = true;
        step(0.2);
        check(G.run.shots === shots, 'Swinging a sidearm counts as a shot');
        W.refillAll();
        api.zombies.clear();
        api.player.pos.copy(where);
        api.world.freezeTime = frozen;
        api.world.timeOfDay = tod;
      }
      // --- the plant kit: a gadget bought, planted where you look, then left
      // working the dead it can see (see js/turrets.js) -------------------------
      // The bench keeps its wares off a gamepad, because a turret is aimed by
      // pointing the view: that gate is asserted first, and then the label a
      // mouse player has is put back so the whole buy-plant-shoot chain runs
      // through the same calls the input layer makes.
      {
        const G = api.director;
        const where = api.player.pos.clone();
        const frozen = api.world.freezeTime, tod = api.world.timeOfDay;
        api.world.freezeTime = true;
        api.player.pos.set(0, api.world.getHeight(0, 0), 0);
        api.player.eyeFloor = api.player.pos.y;
        api.player.setRotation(0.7, 0);
        api.weapons.trigger = api.weapons.triggerPressed = api.weapons.ads = false;
        api.zombies.clear();
        G.throwables.reset();
        G.spawnTimer = 999; // no fresh arrivals while the plant is judged
        step(0.2);
        const bench = G.stations.find((s) => s.kind === 'gadget');
        check(!!bench, 'The generated map has no Gadget Bench');
        G.points = 900;
        G.nearStation = bench;
        check(G.promptFor(bench).cost === null && G.promptFor(bench).text.includes('mouse'),
          'The bench will not sell a plant these controls cannot make');
        G.interact();
        check(G.points === 900 && G.turretCredit === 0, 'The bench spent points on unplantable kit');
        api.hud.turretBinding = 'Q'; // what refreshInput gives a mouse player
        G.points = 2000;
        G.interact();
        check(G.points === 0 && G.turretCredit === 1, 'The purchase spent its points and owed one plant');
        G.turretKey(); // the Q key's handler, exactly as the input layer calls it
        check(G.planting, 'The gadget key did not arm placement');
        step(0.2);
        check(G.turrets.ghostGroup.visible && G.turrets.ghost.visible,
          'No semi-transparent preview appears while placing');
        const ghostAt = G.turrets.ghost.position;
        check(Math.hypot(ghostAt.x, ghostAt.z) > 3, 'The ghost stands out along the view, not at the feet');
        check(G.turrets.ghostReach.scale.x === 45, 'The reach ring is the turret\'s range');
        check(G.turrets.list.length === 0 && G.turretCredit === 1, 'Sighting alone plants nothing');
        G.plantTurret(); // the click, routed through the same call main.js makes
        check(G.turrets.list.length === 1 && G.turretCredit === 0 && G.run.turrets === 1,
          'The click did not plant the turret and spend the purchase');
        check(!G.planting, 'The last purchase left placement');
        const sentry = G.turrets.list[0];
        check(sentry.root.visible, 'A plant shows itself');
        // The enemy has to stand somewhere this plant can actually see. A
        // look line commonly ends on a barricade (and the ghost walks back
        // off it), so the body is put behind the plant, back across the open
        // camp, at the first distance its sight test accepts.
        const shotsBefore = G.run.shots, pointsBefore = G.points;
        let watched = null, seenAt = 0;
        for (const d of [3, 4, 5, 6, 8, 10, 12]) {
          const candidate = api.zombies.spawn(sentry.x + Math.sin(sentry.home) * d,
            sentry.z + Math.cos(sentry.home) * d, { health: 400, speed: 0, type: 'walker', damage: 0 });
          step(1.4); // the head slews most of a turn, and hit volumes need a frame
          if (candidate.health < 400) { watched = candidate; seenAt = d; break; }
          api.zombies.clear();
        }
        check(watched, 'The plant could find nothing to shoot at across the open camp');
        check(G.run.shots > shotsBefore, 'The turret spent no rounds');
        // Rounds keep coming until the body dies, and the kill is credited to
        // the gadget the way a grenade kill is credited to the pouch.
        for (let i = 0; i < 14 && watched.state !== 'dead'; i++) step(0.5);
        check(watched.state === 'dead', 'The turret could not finish the body it found');
        check(G.run.byWeapon.sentry > 0 && G.points > pointsBefore, 'A turret kill is not credited and scored');
        check(!('mag' in sentry), 'A plant holds no rounds of its own');
        // It keeps working with the next body in sight: there is no magazine
        // to empty and no station meant to restock one.
        api.zombies.clear();
        api.zombies.spawn(sentry.x + Math.sin(sentry.home) * seenAt,
          sentry.z + Math.cos(sentry.home) * seenAt, { health: 1e9, speed: 0, type: 'walker', damage: 0 });
        const stillWorking = G.run.shots;
        step(1.2);
        check(G.run.shots > stillWorking, 'The plant went quiet after its first kill');
        api.zombies.clear();
        G.turrets.reset();
        check(G.turrets.list.length === 0, 'A new run left a turret planted');
        api.hud.turretBinding = '';
        api.player.pos.copy(where);
        api.player.eyeFloor = api.player.pos.y;
        api.world.freezeTime = frozen;
        api.world.timeOfDay = tod;
      }
      const standing = api.camera.position.y;
      press(1); step(0.24);
      check(api.player.crouched && api.camera.position.y < standing - 0.4, 'B did not lower the player into crouch');
      press(1); step(0.24);
      check(!api.player.crouched && api.camera.position.y > standing - 0.12, 'B did not return the player to standing');
      const feet = api.player.pos.y;
      press(0); step(0.24);
      check(api.player.pos.y > feet + 0.6 && api.player.pos.y < feet + 1.22, 'Jump arc is too short or too high');
      step(0.5);
      check(api.player.grounded, 'Player did not land from the jump');
      aim = 0.9; step(0.16); aim = 0;
      const yaw = api.player.yaw;
      step(0.16);
      check(Math.abs(api.player.yaw - yaw) < 1e-5, 'Camera drifted after releasing the stick');
      press(9);
      check(!$('menuMain').hidden, 'Menu button did not pause');
      check($('menuMain').scrollHeight <= $('menuMain').clientHeight + 1, 'Main menu overflows the compact viewport');
      $('btnSettings').click();
      [...$('settingsTabs').children].find((tab) => tab.textContent === 'Controls').click();
      const slider = $('set-padTurnRate');
      for (let page = 0; !slider.getClientRects().length && !$('settingsNext').disabled && page < 12; page++) {
        $('settingsNext').click();
      }
      slider.focus();
      const speed = api.settings.get('padTurnRate');
      aim = 0.9; step(); aim = 0; step();
      check(api.settings.get('padTurnRate') === speed, 'Slider changed without entering edit mode');
      press(0);
      aim = 0.9; step(); aim = 0; step();
      check(api.settings.get('padTurnRate') === speed + 5, 'Controller could not adjust the slider');
      press(1);
      check(!$('menuSettings').hidden && !slider.classList.contains('pad-adjusting'), 'B did not exit slider editing');
      $('btnBack').click();
      api.unpause();
      api.director.startRound(2);
      check(api.director.roundTime === 85, 'Round two must start at 1:25');
      const barricade = api.director.base.windows.find((w) => w.zone === 0);
      api.director.rng.drop = () => 0;
      api.director.maybeDrop(barricade.out);
      const bonus = api.director.powerups.at(-1);
      check(bonus && Math.hypot(bonus.x - barricade.out.x, bonus.z - barricade.out.z) > 2,
        'A zombie killed outside put its bonus beyond the playable side of the barricade');
      api.player.pos.set(bonus.x, api.world.getHeight(bonus.x, bonus.z), bonus.z);
      api.player.vel.set(0, 0, 0);
      step();
      check(!api.director.powerups.includes(bonus), 'The redirected bonus could not be collected');
      api.player.pos.set(barricade.in.x, barricade.y, barricade.in.z);
      api.player.vel.set(0, 0, 0);
      barricade.boards[0].present = false;
      step();
      button = 3; step(0.52); button = -1;
      check(barricade.boards[0].present, 'Holding Y did not repair the window');
      for (const id of ['marshal', 'courier', 'breach', 'sentinel', 'surveyor']) {
        api.weapons.give(id);
        check(api.weapons.current.id === id && api.weapons.model(api.weapons.current).muzzle,
          `Weapon failed to equip: ${id}`);
      }
      press(9);
      $('btnControls').click();
      document.querySelector('[data-guide="mouse"]').click();
      $('btnKeyBindings').click();
      const bindForward = document.querySelector('[aria-label="Rebind Move forward"]');
      bindForward.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyI', cancelable: true }));
      check(bindForward.textContent === 'I' && $('hint').textContent.startsWith('I /'), 'Custom key did not save and update the HUD');
      $('btnBack2').click();
      api.unpause();
      api.player.vel.set(0, 0, 0);
      api.player.pos.set(0, api.world.getHeight(0, 0), 0);
      const position = api.player.pos.clone();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyI', cancelable: true }));
      step(0.45);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyI' }));
      check(api.player.pos.distanceTo(position) > 1, 'The new key did not move the player');
      const camp = api.director.base.activeWindows();
      api.zombies.clear();
      camp.forEach((w) => { w.spawns = 0; });
      camp.forEach(() => check(api.director.spawnZombie(), 'A camp window could not spawn a zombie'));
      check(camp.every((w) => w.spawns === 1), 'Spawns did not rotate across all starting windows');
      const arrivals = api.zombies.list.slice();
      step(8);
      check(arrivals.every((z) => ['breach', 'climb', 'chase'].includes(z.state)),
        'A zombie could not reach its assigned window');
      const scenery = new api.THREE.Scene();
      scenery.add(api.world.terrain.clone());
      scenery.add(new api.THREE.DirectionalLight());
      scenery.environment = api.scene.environment;
      api.renderer.debug.onShaderError = (gl, _program, vert, frag) => {
        throw new Error(gl.getShaderInfoLog(frag) || gl.getShaderInfoLog(vert));
      };
      api.renderer.compile(scenery, api.camera);
      report('PASS');
    } catch (failure) {
      report(failure.stack || String(failure));
    }
  }, 40);
})();
