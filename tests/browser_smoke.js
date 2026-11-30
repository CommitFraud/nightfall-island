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
        check(bark.userData.dryRough !== undefined && bark.roughness < bark.userData.dryRough - 0.1,
          'Timber goes slick under rain');
        check(w.terrainMat.userData.uniforms.uRain.value > 0.2, 'The terrain shader gets the wetness term');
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
        w.squalls = savedSqualls;
        w.weather = savedWeather;
        api.world.clock = savedClock;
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
