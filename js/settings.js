// Settings: a schema of every adjustable option, a tabbed menu built from it,
// quality presets, and persistence in localStorage. `onChange(key, value)`
// is called whenever a value changes (and once for every key at startup).

const STORAGE_KEY = 'nightfall.settings.v1';

const pct = (v) => `${Math.round(v)}%`;

export const PRESETS = {
  low:    { renderScale: 75,  aa: 0, shadows: 1, ssao: false, bloom: true, godrays: false, clouds: 1, rain: false, grass: 40,  grassDist: 25, aniso: 2,  detail: false },
  medium: { renderScale: 100, aa: 2, shadows: 2, ssao: false, bloom: true, godrays: true,  clouds: 2, rain: true, grass: 60,  grassDist: 35, aniso: 4,  detail: true },
  high:   { renderScale: 100, aa: 4, shadows: 2, ssao: true,  bloom: true, godrays: true,  clouds: 2, rain: true, grass: 80,  grassDist: 45, aniso: 8,  detail: true },
  ultra:  { renderScale: 100, aa: 8, shadows: 3, ssao: true,  bloom: true, godrays: true,  clouds: 3, rain: true, grass: 100, grassDist: 70, aniso: 16, detail: true }
};

export const TABS = [
  { id: 'gameplay', label: 'Gameplay' },
  { id: 'graphics', label: 'Graphics' },
  { id: 'display', label: 'Display' },
  { id: 'controls', label: 'Controls' },
  { id: 'audio', label: 'Audio' },
  { id: 'world', label: 'World' }
];

export const SCHEMA = [
  // --- gameplay
  { key: 'difficulty', tab: 'gameplay', label: 'Difficulty', type: 'select', def: 'normal',
    options: [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']],
    desc: 'Zombie health, speed and how hard they hit. Applies to newly spawned zombies.' },
  { key: 'adsSensitivity', tab: 'gameplay', label: 'Aiming sensitivity', type: 'range', min: 20, max: 150, step: 5, def: 75, fmt: pct,
    desc: 'Mouse speed while aiming down sights, relative to normal.' },
  { key: 'autoReload', tab: 'gameplay', label: 'Auto-reload when empty', type: 'toggle', def: true },
  { key: 'flashlight', tab: 'gameplay', label: 'Weapon flashlight', type: 'select', def: 'auto',
    options: [['auto', 'Auto (dark)'], ['on', 'Always on'], ['off', 'Off']] },
  { key: 'damageNumbers', tab: 'gameplay', label: 'Show damage numbers', type: 'toggle', def: true },
  { key: 'hitmarkers', tab: 'gameplay', label: 'Show hitmarkers', type: 'toggle', def: true },

  // --- graphics
  { key: 'preset', tab: 'graphics', label: 'Quality preset', type: 'select', def: 'high',
    options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra'], ['custom', 'Custom']],
    desc: 'Sets everything below at once. Changing any of them switches to Custom.' },
  { key: 'renderScale', tab: 'graphics', label: 'Render resolution', type: 'range', min: 50, max: 150, step: 5, def: 100, fmt: pct,
    desc: 'Percent of your screen resolution. Lower is faster.' },
  { key: 'aa', tab: 'graphics', label: 'Anti-aliasing (MSAA)', type: 'select', def: 4,
    options: [[0, 'Off'], [2, '2×'], [4, '4×'], [8, '8×']] },
  { key: 'shadows', tab: 'graphics', label: 'Shadows', type: 'select', def: 2,
    options: [[0, 'Off'], [1, 'Low'], [2, 'Medium'], [3, 'High']] },
  { key: 'ssao', tab: 'graphics', label: 'Ambient occlusion (SSAO)', type: 'toggle', def: true },
  { key: 'bloom', tab: 'graphics', label: 'Bloom', type: 'toggle', def: true },
  { key: 'godrays', tab: 'graphics', label: 'God rays', type: 'toggle', def: true },
  { key: 'clouds', tab: 'graphics', label: 'Volumetric clouds', type: 'select', def: 2,
    options: [[0, 'Off'], [1, 'Low'], [2, 'Medium'], [3, 'High']] },
  { key: 'rain', tab: 'graphics', label: 'Rain & wet ground', type: 'toggle', def: true,
    desc: 'Rain showers, the wet sheen they leave and the sound. Storm maps rain the most.' },
  { key: 'grass', tab: 'graphics', label: 'Grass & flower density', type: 'range', min: 0, max: 100, step: 5, def: 80, fmt: pct },
  { key: 'grassDist', tab: 'graphics', label: 'Grass draw distance', type: 'range', min: 15, max: 100, step: 5, def: 45, fmt: (v) => `${v} m`,
    desc: 'Grass blades are drawn within this radius around you. Larger costs more.' },
  { key: 'aniso', tab: 'graphics', label: 'Texture filtering', type: 'select', def: 8,
    options: [[1, 'Bilinear'], [2, '2×'], [4, '4×'], [8, '8×'], [16, '16×']] },
  { key: 'detail', tab: 'graphics', label: 'Surface detail (normal maps)', type: 'toggle', def: true },

  // --- display
  { key: 'fov', tab: 'display', label: 'Field of view', type: 'range', min: 55, max: 110, step: 1, def: 75, fmt: (v) => `${v}°` },
  { key: 'brightness', tab: 'display', label: 'Brightness', type: 'range', min: 40, max: 200, step: 5, def: 100, fmt: pct },
  { key: 'cinematic', tab: 'display', label: 'Cinematic grading', type: 'range', min: 0, max: 100, step: 5, def: 100, fmt: pct,
    desc: 'Colour grade, vignette, subtle film grain and lens fringing.' },
  { key: 'toneMapping', tab: 'display', label: 'Tone mapping', type: 'select', def: 'aces',
    options: [['aces', 'ACES Filmic'], ['agx', 'AgX'], ['none', 'None']],
    desc: 'How bright highlights are compressed. Brightness has the most effect with ACES/AgX.' },
  { key: 'fog', tab: 'display', label: 'Fog intensity', type: 'range', min: 0, max: 200, step: 5, def: 100, fmt: pct,
    desc: 'Also adjustable while playing with the - and = keys.' },
  { key: 'minimapZoom', tab: 'display', label: 'Minimap zoom', type: 'range', min: 50, max: 250, step: 10, def: 100, fmt: pct },
  { key: 'showMinimap', tab: 'display', label: 'Show minimap', type: 'toggle', def: true },
  { key: 'showCrosshair', tab: 'display', label: 'Show crosshair', type: 'toggle', def: true },
  { key: 'showFps', tab: 'display', label: 'Show FPS counter', type: 'toggle', def: false },

  // --- controls
  { key: 'inputMode', tab: 'controls', label: 'Input device', type: 'select', def: 'auto',
    options: [['auto', 'Automatic'], ['mouse', 'Mouse & keyboard'], ['controller', 'Controller'], ['touch', 'Touchscreen']] },
  { key: 'sensitivity', tab: 'controls', input: 'mouse', label: 'Mouse sensitivity', type: 'range', min: 10, max: 300, step: 5, def: 100, fmt: pct },
  { key: 'invertY', tab: 'controls', input: 'mouse', label: 'Invert mouse Y', type: 'toggle', def: false },
  { key: 'padLayout', tab: 'controls', input: 'controller', label: 'Controller layout', type: 'select', def: 'auto',
    options: [['auto', 'Automatic'], ['standard', 'Standard'], ['xbox', 'Xbox Bluetooth (raw)'], ['ps5', 'DualSense (raw)']] },
  { key: 'padTurnRate', tab: 'controls', input: 'controller', label: 'Horizontal turn speed', type: 'range', min: 45, max: 360, step: 5, def: 230, fmt: (v) => `${v}°/s` },
  { key: 'padDeadZone', tab: 'controls', input: 'controller', label: 'Right stick dead zone', type: 'range', min: 3, max: 35, step: 1, def: 8, fmt: pct },
  { key: 'padMoveDeadZone', tab: 'controls', input: 'controller', label: 'Left stick dead zone', type: 'range', min: 3, max: 35, step: 1, def: 10, fmt: pct },
  { key: 'padPitch', tab: 'controls', input: 'controller', label: 'Vertical look speed', type: 'range', min: 25, max: 150, step: 5, def: 95, fmt: pct },
  { key: 'padADS', tab: 'controls', input: 'controller', label: 'Aim-down-sights speed', type: 'range', min: 15, max: 150, step: 5, def: 80, fmt: pct },
  { key: 'padMoveScale', tab: 'controls', input: 'controller', label: 'Controller walk speed', type: 'range', min: 55, max: 100, step: 5, def: 100, fmt: pct },
  { key: 'padCurve', tab: 'controls', input: 'controller', label: 'Stick response curve', type: 'select', def: 'dynamic',
    options: [['linear', 'Linear'], ['precision', 'Precision'], ['dynamic', 'Dynamic']] },
  { key: 'padSmoothing', tab: 'controls', input: 'controller', label: 'Look smoothing', type: 'range', min: 0, max: 100, step: 5, def: 5, fmt: pct },
  { key: 'padOuter', tab: 'controls', input: 'controller', label: 'Outer stick threshold', type: 'range', min: 65, max: 100, step: 5, def: 95, fmt: pct },
  { key: 'padMenuRepeat', tab: 'controls', input: 'controller', label: 'Menu repeat interval', type: 'range', min: 60, max: 260, step: 10, def: 90, fmt: (v) => `${v} ms` },
  { key: 'padInvertY', tab: 'controls', input: 'controller', label: 'Invert stick Y', type: 'toggle', def: false },
  { key: 'touchSensitivity', tab: 'controls', input: 'touch', label: 'Swipe sensitivity', type: 'range', min: 25, max: 250, step: 5, def: 100, fmt: pct },
  { key: 'touchInvertY', tab: 'controls', input: 'touch', label: 'Invert swipe Y', type: 'toggle', def: false },
  { key: 'touchAutoFire', tab: 'controls', input: 'touch', label: 'Auto-fire while aiming', type: 'toggle', def: false,
    desc: 'Fire when aiming down sights at a visible zombie.' },
  { key: 'headBob', tab: 'controls', label: 'Head bob', type: 'toggle', def: true },
  { key: 'alwaysRun', tab: 'controls', input: 'mouse', label: 'Always run (Shift walks)', type: 'toggle', def: false },

  // --- audio
  { key: 'volMaster', tab: 'audio', label: 'Master volume', type: 'range', min: 0, max: 100, step: 1, def: 70, fmt: pct },
  { key: 'volAmbience', tab: 'audio', label: 'Ambience (wind, birds, crickets)', type: 'range', min: 0, max: 100, step: 1, def: 100, fmt: pct },
  { key: 'volEffects', tab: 'audio', label: 'Effects (guns, zombies, footsteps)', type: 'range', min: 0, max: 100, step: 1, def: 100, fmt: pct },
  { key: 'volMusic', tab: 'audio', label: 'Music & stingers', type: 'range', min: 0, max: 100, step: 1, def: 80, fmt: pct },
  { key: 'muted', tab: 'audio', label: 'Mute all sound', type: 'toggle', def: false },

  // --- world
  { key: 'timeOfDay', tab: 'world', label: 'Time of day', type: 'range', min: 0, max: 24, step: 0.25, def: 17.5, persist: false,
    fmt: (v) => `${String(Math.floor(v) % 24).padStart(2, '0')}:${String(Math.round((v % 1) * 60) % 60).padStart(2, '0')}` },
  { key: 'dayLength', tab: 'world', label: 'Day length', type: 'range', min: 1, max: 30, step: 1, def: 12, fmt: (v) => `${v} min`,
    desc: 'Real-time minutes for one full day/night cycle.' },
  { key: 'freezeTime', tab: 'world', label: 'Freeze time of day', type: 'toggle', def: false },
  { key: 'cloudCover', tab: 'world', label: 'Cloud cover', type: 'range', min: 0, max: 100, step: 5, def: 45, fmt: pct },
  { key: 'wind', tab: 'world', label: 'Wind strength', type: 'range', min: 0, max: 250, step: 10, def: 100, fmt: pct }
];

const PRESET_KEYS = Object.keys(PRESETS.high);

export class Settings {
  constructor({ tabsEl, bodyEl, onChange, readLive, defaultPreset = 'high' }) {
    this.onChange = onChange;
    this.readLive = readLive || (() => undefined);
    this.values = {};
    this.controls = {};
    this.defaultPreset = defaultPreset;
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    } catch {
      saved = {};
    }
    const legacyPad = 'padTurnRate' in saved && !('padMoveDeadZone' in saved);
    if (legacyPad) {
      const previousDefaults = { padTurnRate: 135, padDeadZone: 16, padPitch: 75, padADS: 55, padMoveScale: 90,
        padCurve: 'precision', padSmoothing: 20, padMenuRepeat: 120 };
      for (const [key, value] of Object.entries(previousDefaults)) {
        if (saved[key] === value) delete saved[key];
      }
    }
    for (const s of SCHEMA) {
      const fallback = s.key === 'preset' ? defaultPreset : (PRESETS[defaultPreset][s.key] ?? s.def);
      this.values[s.key] = s.persist !== false && s.key in saved ? saved[s.key] : fallback;
    }
    this.buildUI(tabsEl, bodyEl);
    if (legacyPad) this.save();
  }

  // Apply every value once (call after the game is set up).
  applyAll() {
    for (const s of SCHEMA) this.onChange(s.key, this.values[s.key]);
  }

  get(key) {
    return this.values[key];
  }

  set(key, value, { fromPreset = false } = {}) {
    const s = SCHEMA.find((x) => x.key === key);
    if (!s) return;
    if (s.type === 'range') value = Math.min(s.max, Math.max(s.min, Number(value)));
    if (s.type === 'select' && typeof s.def === 'number') value = Number(value);
    this.values[key] = value;
    this.syncControl(key);
    this.onChange(key, value);

    if (key === 'preset' && value !== 'custom') {
      const p = PRESETS[value];
      for (const k of PRESET_KEYS) this.set(k, p[k], { fromPreset: true });
    } else if (!fromPreset && PRESET_KEYS.includes(key) && this.values.preset !== 'custom') {
      this.values.preset = 'custom';
      this.syncControl('preset');
    }
    this.save();
  }

  bump(key, delta) {
    this.set(key, this.values[key] + delta);
  }

  reset() {
    for (const s of SCHEMA) if (s.persist !== false) this.set(s.key, s.def, { fromPreset: true });
    this.set('preset', this.defaultPreset);
  }

  resetControllerTuning() {
    for (const s of SCHEMA) {
      if (s.input === 'controller' && (s.type === 'range' || s.key === 'padCurve')) this.set(s.key, s.def);
    }
  }

  save() {
    const out = {};
    for (const s of SCHEMA) if (s.persist !== false) out[s.key] = this.values[s.key];
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
    } catch {
      /* storage may be unavailable (private mode) — settings still work */
    }
  }

  // Pull live values (e.g. the current time of day) into the menu.
  refreshLive() {
    for (const s of SCHEMA) {
      if (s.persist !== false) continue;
      const v = this.readLive(s.key);
      if (v !== undefined) {
        this.values[s.key] = v;
        this.syncControl(s.key);
      }
    }
  }

  // --- UI -------------------------------------------------------------
  buildUI(tabsEl, bodyEl) {
    this.tabButtons = {};
    this.panels = {};
    for (const t of TABS) {
      const b = document.createElement('button');
      b.className = 'tab';
      b.textContent = t.label;
      b.addEventListener('click', () => this.showTab(t.id));
      tabsEl.appendChild(b);
      this.tabButtons[t.id] = b;
      const panel = document.createElement('div');
      panel.className = 'panel';
      bodyEl.appendChild(panel);
      this.panels[t.id] = panel;
    }
    for (const s of SCHEMA) this.panels[s.tab].appendChild(this.buildRow(s));
    this.pager = document.getElementById('settingsPager');
    this.previousPage = document.getElementById('settingsPrev');
    this.nextPage = document.getElementById('settingsNext');
    this.pageNumber = document.getElementById('settingsPageNumber');
    this.previousPage.onclick = () => { this.page--; this.renderPage(); };
    this.nextPage.onclick = () => { this.page++; this.renderPage(); };
    window.addEventListener('resize', () => this.renderPage());
    this.showTab('gameplay');
  }

  showTab(id) {
    this.tab = id;
    this.page = 0;
    for (const t of TABS) {
      this.tabButtons[t.id].classList.toggle('active', t.id === id);
      this.panels[t.id].style.display = t.id === id ? '' : 'none';
    }
    this.renderPage();
  }

  showInput(mode) {
    if (this.inputMode === mode) return;
    this.inputMode = mode;
    this.renderPage();
  }

  renderPage() {
    const columns = window.innerWidth >= 560 ? 2 : 1;
    // Reserve space for wrapped tab labels, long setting descriptions, and the pager.
    const rows = Math.max(1, Math.min(8, Math.floor((window.innerHeight - 208) / 86)));
    const size = columns * rows;
    const visible = Object.values(this.controls).filter(({ schema }) => schema.tab === this.tab
      && (!schema.input || schema.input === this.inputMode));
    const pages = Math.max(1, Math.ceil(visible.length / size));
    this.page = Math.max(0, Math.min(this.page, pages - 1));
    const current = new Set(visible.slice(this.page * size, (this.page + 1) * size));
    for (const control of Object.values(this.controls)) {
      control.row.hidden = !current.has(control);
    }
    this.pager.hidden = pages === 1;
    this.previousPage.disabled = this.page === 0;
    this.nextPage.disabled = this.page === pages - 1;
    this.pageNumber.textContent = `${this.page + 1} / ${pages}`;
  }

  buildRow(s) {
    const row = document.createElement('div');
    row.className = `row row-${s.type}`;
    const head = document.createElement('div');
    head.className = 'row-head';
    const label = document.createElement('label');
    label.textContent = s.label;
    head.appendChild(label);
    row.appendChild(head);

    const c = { schema: s, row };
    if (s.type === 'range') {
      const out = document.createElement('span');
      out.className = 'row-value';
      head.appendChild(out);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = s.min;
      input.max = s.max;
      input.step = s.step;
      input.id = `set-${s.key}`;
      label.htmlFor = input.id;
      input.addEventListener('input', () => this.set(s.key, Number(input.value)));
      row.appendChild(input);
      c.input = input;
      c.out = out;
    } else if (s.type === 'toggle') {
      const sw = document.createElement('label');
      sw.className = 'switch';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.id = `set-${s.key}`;
      label.htmlFor = input.id;
      input.addEventListener('change', () => this.set(s.key, input.checked));
      const knob = document.createElement('span');
      sw.append(input, knob);
      head.appendChild(sw);
      c.input = input;
    } else if (s.type === 'select') {
      const seg = document.createElement('div');
      seg.className = 'segmented';
      seg.setAttribute('role', 'radiogroup');
      seg.setAttribute('aria-label', s.label);
      c.buttons = s.options.map(([val, text]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.setAttribute('role', 'radio');
        b.addEventListener('click', () => this.set(s.key, val));
        seg.appendChild(b);
        return { val, b };
      });
      row.appendChild(seg);
    }
    if (s.desc) {
      const d = document.createElement('div');
      d.className = 'row-desc';
      d.textContent = s.desc;
      row.appendChild(d);
    }
    this.controls[s.key] = c;
    this.syncControl(s.key);
    return row;
  }

  syncControl(key) {
    const c = this.controls[key];
    if (!c) return;
    const v = this.values[key];
    const s = c.schema;
    if (s.type === 'range') {
      c.input.value = v;
      c.out.textContent = s.fmt ? s.fmt(v) : String(v);
      const f = ((v - s.min) / (s.max - s.min)) * 100;
      c.input.style.setProperty('--fill', `${f}%`);
    } else if (s.type === 'toggle') {
      c.input.checked = !!v;
    } else if (s.type === 'select') {
      for (const { val, b } of c.buttons) {
        const on = String(val) === String(v);
        b.classList.toggle('active', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      }
    }
  }
}
