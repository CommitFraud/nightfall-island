import * as THREE from 'three';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor({ hintEl, minimapCanvas, crosshairEl, fpsEl }) {
    this.hintEl = hintEl;
    this.crosshairEl = crosshairEl;
    this.fpsEl = fpsEl;
    this.canvas = minimapCanvas;
    this.ctx = minimapCanvas.getContext('2d');
    this.zoom = 1;
    this.mapImage = null;
    this.fpsFrames = 0;
    this.fpsTime = 0;
    this.lastScore = '';
    this.showHitmarkers = true;

    this.el = {
      round: $('round'), points: $('points'), pops: $('pointPops'), perks: $('perks'),
      weapon: $('weaponName'), ammo: $('ammo'), mag: $('mag'), reserve: $('reserve'), reloadHint: $('reloadHint'),
      kit: $('kitLine'), sep: document.querySelector('#ammo .sep'),
      health: document.querySelector('#healthBar span'), vignette: $('vignette'), hurt: $('hurtFlash'),
      flash: $('screenFlash'), hit: $('hitmarker'), dmg: $('dmgNums'), prompt: $('prompt'),
      banner: $('banner'), announce: $('announce'), powerups: $('powerups'),
      dir: $('dmgDir'), stamBox: $('stamina'), stam: document.querySelector('#stamina span')
    };
    this.cache = {};
    this.numbers = [];
    this._v = new THREE.Vector3();
  }

  // Only touch the DOM when a value actually changes.
  put(key, el, prop, value) {
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    if (prop === 'text') el.textContent = value;
    else if (prop === 'html') el.innerHTML = value;
    else el.style[prop] = value;
  }

  restart(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth; // reflow so the CSS animation replays
    el.classList.add(cls);
  }

  setRoundTime(seconds, breakTime = false, surge = false, duration = 1) {
    const el = $('roundTimer');
    const total = Math.ceil(seconds);
    el.hidden = total <= 0;
    const clock = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    this.put('roundTimer', $('roundTimerClock'), 'text', clock);
    this.put('roundPhase', $('roundTimerPhase'), 'text', breakTime ? 'RESTOCK' : surge ? 'FINAL SURGE' : 'SURVIVE');
    el.classList.toggle('urgent', surge && !breakTime);
    el.style.setProperty('--remaining', String(Math.min(1, seconds / duration)));
  }

  setRound(n, pulse = false) {
    this.put('round', this.el.round, 'text', n > 0 ? String(n) : '');
    if (pulse) this.restart(this.el.round, 'pulse');
  }

  setPoints(n) {
    this.put('points', this.el.points, 'text', Math.round(n).toLocaleString());
  }

  pointsPop(n) {
    const d = document.createElement('div');
    d.className = n < 0 ? 'pop neg' : 'pop';
    d.textContent = n < 0 ? `−${-n}` : `+${n}`;
    d.style.left = `${18 + Math.random() * 40}px`;
    d.style.bottom = `${6 + Math.random() * 22}px`;
    this.el.pops.appendChild(d);
    setTimeout(() => d.remove(), 900);
  }

  denyFlash() {
    this.restart(this.el.points, 'deny');
  }

  setPerks(list) {
    this.el.perks.innerHTML = '';
    for (const p of list) {
      const d = document.createElement('div');
      d.className = 'perk';
      const [r, g, b] = p.color.map((c) => Math.min(255, Math.round((c / 3.2) * 255)));
      d.style.background = `rgb(${r},${g},${b})`;
      d.style.color = `rgb(${r},${g},${b})`;
      d.title = p.name;
      d.innerHTML = `<span style="color:#fff">${p.name.split(' ').map((w) => w[0]).join('')}</span>`;
      this.el.perks.appendChild(d);
    }
  }

  setHealth(f) {
    this.put('hp', this.el.health, 'width', `${Math.round(f * 100)}%`);
    this.put('vig', this.el.vignette, 'opacity', String(Math.round(Math.pow(1 - f, 1.4) * 100) / 100));
  }

  // Red flash + an arc pointing toward whoever hit you.
  hurt(from, player) {
    this.restart(this.el.hurt, 'show');
    if (!from || !player) return;
    const dx = from.x - player.pos.x;
    const dz = from.z - player.pos.z;
    const yaw = player.yaw;
    const fwd = dx * -Math.sin(yaw) + dz * -Math.cos(yaw);
    const right = dx * Math.cos(yaw) + dz * -Math.sin(yaw);
    const ang = Math.atan2(right, fwd);
    const d = document.createElement('div');
    d.className = 'hitdir';
    d.style.transform = `rotate(${ang}rad)`;
    this.el.dir.appendChild(d);
    setTimeout(() => d.remove(), 1200);
  }

  setStamina(s, exhausted) {
    this.put('stw', this.el.stam, 'width', `${Math.round(s * 100)}%`);
    this.put('sto', this.el.stamBox, 'opacity', s < 0.995 ? '1' : '0');
    if (this.cache.tired !== exhausted) {
      this.cache.tired = exhausted;
      this.el.stamBox.classList.toggle('tired', exhausted);
    }
  }

  flashScreen() {
    this.restart(this.el.flash, 'show');
  }

  hitmarker(kill) {
    if (!this.showHitmarkers) return;
    this.el.hit.classList.toggle('kill', kill);
    this.restart(this.el.hit, 'show');
  }

  damageNumber(pos, dmg, head, insta) {
    if (this.numbers.length > 30) {
      const old = this.numbers.shift();
      old.el.remove();
    }
    const el = document.createElement('div');
    el.className = `dmg${head ? ' head' : ''}${insta ? ' insta' : ''}`;
    el.textContent = insta ? 'KILL' : String(Math.round(dmg));
    this.el.dmg.appendChild(el);
    this.numbers.push({
      el, pos: pos.clone(), t: 0, dx: (Math.random() - 0.5) * 30
    });
  }

  prompt(pr, points) {
    if (!pr) {
      this.put('prompt-d', this.el.prompt, 'display', 'none');
      return;
    }
    let html = `<kbd>${this.useBinding || 'F'}</kbd>${pr.text}`;
    if (pr.cost) html += `<span class="cost${pr.cost > points ? ' poor' : ''}">${pr.cost}</span>`;
    this.put('prompt-h', this.el.prompt, 'html', html);
    this.put('prompt-d', this.el.prompt, 'display', 'block');
  }

  banner(big, sub = '') {
    this.el.banner.querySelector('.big').textContent = big;
    this.el.banner.querySelector('.sub').textContent = sub;
    this.restart(this.el.banner, 'show');
  }

  announce(text) {
    this.el.announce.textContent = text;
    this.restart(this.el.announce, 'show');
  }

  setPowerups(timers) {
    let html = '';
    if (timers.double > 0) html += `<div class="pu">2× POINTS ${Math.ceil(timers.double)}</div>`;
    if (timers.insta > 0) html += `<div class="pu insta">DEATH TOUCH ${Math.ceil(timers.insta)}</div>`;
    this.put('pu', this.el.powerups, 'html', html);
  }

  // A drawn sidearm has no magazine: the counter goes quiet rather than showing
  // a discouraging 0 / 0 for a weapon that never runs out.
  setAmmo(name, mag, reserve, magSize, reloading, melee = false) {
    this.put('wname', this.el.weapon, 'text', name);
    // A drawn sidearm has no magazine: the counter goes quiet (and the slash
    // between the numbers goes with it) rather than showing a discouraging
    // 0 / 0 for a weapon that never runs out.
    this.put('mag', this.el.mag, 'text', melee ? '—' : String(mag));
    this.put('res', this.el.reserve, 'text', melee ? '' : String(reserve));
    this.put('sep', this.el.sep, 'text', melee ? '' : '/');
    const low = !melee && mag <= Math.ceil(magSize * 0.25);
    if (this.cache.low !== low) {
      this.cache.low = low;
      this.el.ammo.classList.toggle('low', low);
    }
    let hint = '';
    if (melee) hint = 'No ammo needed';
    else if (reloading) hint = 'Reloading…';
    else if (mag === 0 && reserve === 0) hint = 'No ammo';
    else if (low && reserve > 0) hint = 'Press R to reload';
    this.put('rh', this.el.reloadHint, 'text', hint);
  }

  setKit(line) {
    this.put('kit', this.el.kit, 'text', line);
  }

  setCrosshair(spreadPx, visible) {
    const s = `${Math.round(spreadPx)}px`;
    if (this.cache.xs !== s) {
      this.cache.xs = s;
      this.crosshairEl.style.setProperty('--spread', s);
    }
    this.put('xo', this.crosshairEl, 'opacity', visible ? '1' : '0');
  }

  // Damage numbers float up from where they were hit.
  update(dt, camera) {
    const W = window.innerWidth;
    const H = window.innerHeight;
    for (let i = this.numbers.length - 1; i >= 0; i--) {
      const n = this.numbers[i];
      n.t += dt;
      if (n.t > 0.8) {
        n.el.remove();
        this.numbers.splice(i, 1);
        continue;
      }
      const v = this._v.copy(n.pos).project(camera);
      if (v.z > 1) {
        n.el.style.display = 'none';
        continue;
      }
      n.el.style.display = '';
      const x = (v.x + 1) * 0.5 * W + n.dx * n.t;
      const y = (1 - v.y) * 0.5 * H - 50 * n.t;
      n.el.style.left = `${x}px`;
      n.el.style.top = `${y}px`;
      n.el.style.opacity = String(1 - (n.t / 0.8) ** 2);
    }
  }

  // Pre-render the island once (terrain colour by surface + shading).
  bakeMap(world, worldSize = 400) {
    const N = 256;
    const c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d');
    const img = g.createImageData(N, N);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = ((i + 0.5) / N - 0.5) * worldSize;
        const z = ((j + 0.5) / N - 0.5) * worldSize;
        const h = world.getHeight(x, z);
        const shade = Math.max(0.6, Math.min(1.25, 1 + (world.getHeight(x - 1.5, z - 1.5) - h) * 0.25));
        let r, gg, b;
        const s = world.surfaceAt(x, z);
        if (h < -3) {
          const d = Math.min(1, (-3 - h) / 6);
          r = 40 - d * 20; gg = 110 - d * 50; b = 150 - d * 40;
        } else if (s === 'sand') { r = 196; gg = 180; b = 130; }
        else if (s === 'snow') { r = 230; gg = 235; b = 240; }
        else if (s === 'rock') { r = 120; gg = 115; b = 108; }
        else { r = 70; gg = 120; b = 55; }
        const k = h < -3 ? 1 : shade;
        const p = (j * N + i) * 4;
        img.data[p] = r * k;
        img.data[p + 1] = gg * k;
        img.data[p + 2] = b * k;
        img.data[p + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    this.mapImage = c;
    this.worldSize = worldSize;
  }

  setLocked(locked) {
    this.hintEl.style.opacity = locked ? '0' : '1';
  }

  setVisible(part, on) {
    const el = { minimap: this.canvas, crosshair: this.crosshairEl, fps: this.fpsEl }[part];
    if (el) el.style.display = on ? '' : 'none';
  }

  tickFps(dt) {
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fpsEl.textContent = `${Math.round(this.fpsFrames / this.fpsTime)} FPS`;
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }
  }

  // North-up radar: island map, trees, stations, zombies + heading.
  drawMinimap(px, pz, dx, dz, world, extra = {}) {
    if (this.canvas.style.display === 'none') return;
    const c = this.ctx;
    const S = 1.35 * this.zoom; // world units -> pixels
    const R = 84;
    const CX = 90;
    const CY = 90;

    c.clearRect(0, 0, 180, 180);
    c.save();
    c.beginPath();
    c.arc(CX, CY, R, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = '#1d4660';
    c.fillRect(0, 0, 180, 180);
    if (this.mapImage) {
      const half = this.worldSize / 2;
      c.globalAlpha = 0.9;
      c.drawImage(this.mapImage, CX - (px + half) * S, CY - (pz + half) * S, this.worldSize * S, this.worldSize * S);
      c.globalAlpha = 1;
    }

    const lim = (R + 4) / S;
    c.fillStyle = 'rgba(20, 60, 25, 0.85)';
    for (const t of world.trees) {
      const ox = t.x - px;
      const oz = t.z - pz;
      if (Math.abs(ox) > lim || Math.abs(oz) > lim) continue;
      c.fillRect(CX + ox * S - 1.5, CY + oz * S - 1.5, 3, 3);
    }

    // Compound walls: palisade, gates (amber = buyable, grey = sealed),
    // windows coloured by how many boards are left.
    const B = extra.base;
    if (B) {
      const line = (ax, az, bx, bz, color, w) => {
        c.strokeStyle = color;
        c.lineWidth = w;
        c.beginPath();
        c.moveTo(CX + (ax - px) * S, CY + (az - pz) * S);
        c.lineTo(CX + (bx - px) * S, CY + (bz - pz) * S);
        c.stroke();
      };
      for (const g of B.gates) {
        const w = g.seg;
        if (!g.open) line(w.ax, w.az, w.bx, w.bz, g.tagKey?.startsWith('s') ? '#8a8580' : '#ffb84a', 3.5);
      }
      for (const win of B.windows) {
        const w = win.seg;
        const k = B.boardsLeft(win) / win.boards.length;
        line(w.ax, w.az, w.bx, w.bz, `hsl(${Math.round(k * 110)}, 85%, 55%)`, 3.5);
      }
      c.lineCap = 'butt';
      for (const w of B.walls) if (w.type === 'wall') line(w.ax, w.az, w.bx, w.bz, '#3a2a1c', 2.6);
      c.lineWidth = 1;
    }

    // Buy stations
    for (const s of extra.stations || []) {
      const ox = s.x - px;
      const oz = s.z - pz;
      if (Math.abs(ox) > lim || Math.abs(oz) > lim) continue;
      c.fillStyle = s.kind === 'box' ? '#6fe0ff' : s.kind === 'perk' ? '#ff7ad9' : s.kind === 'ammo' ? '#9be05a' :
        s.kind === 'forge' ? '#b06cff' : s.kind === 'gadget' ? '#57e6a4' : '#e8c27a';
      c.fillRect(CX + ox * S - 3, CY + oz * S - 3, 6, 6);
      c.strokeStyle = 'rgba(0,0,0,0.7)';
      c.strokeRect(CX + ox * S - 3, CY + oz * S - 3, 6, 6);
    }
    // Planted turrets: a mint pip with a tick toward the way the head is
    // turned. The kit outlives the round you planted it in, so the map has
    // to say which compounds are already covered and which are still yours
    // to walk into - and a turret you cannot see across the compound is
    // otherwise impossible to remember.
    for (const t of extra.turrets || []) {
      const ox = t.x - px;
      const oz = t.z - pz;
      if (Math.abs(ox) > lim || Math.abs(oz) > lim) continue;
      const mx = CX + ox * S;
      const my = CY + oz * S;
      c.fillStyle = '#57e6a4';
      c.beginPath();
      c.arc(mx, my, 3, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = 'rgba(20, 90, 60, 0.95)';
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(mx, my);
      c.lineTo(mx - Math.sin(t.yaw) * 6, my - Math.cos(t.yaw) * 6);
      c.stroke();
      c.lineWidth = 1;
    }
    // Other players (multiplayer)
    for (const o of extra.players || []) {
      const ox = o.x - px;
      const oz = o.z - pz;
      if (Math.abs(ox) > lim || Math.abs(oz) > lim) continue;
      c.fillStyle = o.down ? '#ff9a2a' : '#4ad8ff';
      c.beginPath();
      c.arc(CX + ox * S, CY + oz * S, 4, 0, Math.PI * 2);
      c.fill();
    }
    // Zombies and critters. A critter's dot is amber and slightly larger, so
    // the map tells you "something low and fast is under your feet" apart
    // from a shuffling body, which is the difference between shooting down
    // and shooting past.
    c.fillStyle = '#ff2a1a';
    for (const z of extra.zombies || []) {
      if (z.state === 'dead') continue;
      const ox = z.pos.x - px;
      const oz = z.pos.z - pz;
      if (Math.abs(ox) > lim || Math.abs(oz) > lim) continue;
      if (z.critter) { c.fillStyle = '#ffb32a'; }
      c.beginPath();
      c.arc(CX + ox * S, CY + oz * S, z.critter ? 3.2 : 2.6, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#ff2a1a';
    }

    // Player arrow (map up = -z).
    c.save();
    c.translate(CX, CY);
    c.rotate(Math.atan2(dx, -dz));
    c.fillStyle = '#ffffff';
    c.strokeStyle = 'rgba(0,0,0,0.7)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(0, -8);
    c.lineTo(5, 6);
    c.lineTo(0, 3);
    c.lineTo(-5, 6);
    c.closePath();
    c.stroke();
    c.fill();
    c.restore();

    c.restore();
    c.lineWidth = 2;
    c.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    c.beginPath();
    c.arc(CX, CY, R, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.85)';
    c.font = 'bold 11px Segoe UI, Arial, sans-serif';
    c.textAlign = 'center';
    c.fillText('N', CX, CY - R + 12);
  }
}
