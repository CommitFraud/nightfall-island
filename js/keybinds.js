export const DEFAULT_BINDINGS = {
  KeyW: ['Move forward', 'KeyW', 'ArrowUp'],
  KeyS: ['Move backward', 'KeyS', 'ArrowDown'],
  KeyA: ['Move left', 'KeyA', 'ArrowLeft'],
  KeyD: ['Move right', 'KeyD', 'ArrowRight'],
  ShiftLeft: ['Sprint', 'ShiftLeft', 'ShiftRight'],
  Space: ['Jump', 'Space'],
  KeyC: ['Crouch', 'KeyC'],
  Mouse0: ['Fire', 'Mouse0'],
  Mouse2: ['Aim down sights', 'Mouse2'],
  KeyR: ['Reload', 'KeyR'],
  KeyE: ['Interact / repair', 'KeyE', 'KeyF'],
  KeyV: ['Melee', 'KeyV', 'KeyQ'],
  KeyB: ['Draw sidearm', 'KeyB'],
  KeyG: ['Throw grenade', 'KeyG'],
  Digit1: ['Weapon slot 1', 'Digit1'],
  Digit2: ['Weapon slot 2', 'Digit2'],
  KeyT: ['Multiplayer chat', 'KeyT', 'Enter']
};
// v2 adds the two kit bindings, so an older save (which cannot hold them)
// falls back to defaults instead of failing validation half the time.
const STORAGE = 'nightfall.keybinds.v2';
const supported = (code) => /^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|Arrow(Up|Down|Left|Right)|Space|Enter|Shift(Left|Right)|Mouse[0-4]|Backquote|Bracket(Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash)$/.test(code);
const labelFor = (code) => ({ Mouse0: 'Left click', Mouse1: 'Middle click', Mouse2: 'Right click',
  Mouse3: 'Mouse 4', Mouse4: 'Mouse 5', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift' })[code]
  || code.replace(/^(Key|Digit)/, '').replace(/^Arrow/, 'Arrow ');

export class KeyBindings {
  constructor(storage = globalThis.localStorage) {
    this.storage = storage;
    this.bindings = this.defaults();
    try {
      const saved = JSON.parse(storage?.getItem(STORAGE) || '{}');
      const used = new Set();
      const ids = Object.keys(DEFAULT_BINDINGS);
      if (ids.every((id) => Array.isArray(saved?.[id]) && saved[id].length
        && saved[id].every((code) => typeof code === 'string' && supported(code) && !used.has(code) && used.add(code)))) {
        this.bindings = Object.fromEntries(ids.map((id) => [id, saved[id]]));
      }
    } catch { /* Defaults remain available when storage is blocked. */ }
  }

  defaults() {
    return Object.fromEntries(Object.entries(DEFAULT_BINDINGS).map(([id, [, ...keys]]) => [id, keys]));
  }

  action(code) {
    return Object.keys(this.bindings).find((id) => this.bindings[id].includes(code));
  }

  label(id, primaryOnly = false) {
    return (primaryOnly ? this.bindings[id].slice(0, 1) : this.bindings[id]).map(labelFor).join(' / ');
  }

  bind(id, code) {
    if (!Object.hasOwn(this.bindings, id) || !supported(code)) return false;
    const previous = this.bindings[id][0];
    if (this.bindings[id].includes(code)) return true;
    const occupied = this.action(code);
    if (occupied) this.bindings[occupied] = this.bindings[occupied].map((key) => key === code ? previous : key);
    this.bindings[id] = [code];
    this.save();
    return true;
  }

  reset() {
    this.bindings = this.defaults();
    this.save();
  }

  save() {
    try { this.storage?.setItem(STORAGE, JSON.stringify(this.bindings)); } catch { /* In-memory bindings remain usable. */ }
  }
}

export class KeyBindingMenu {
  constructor(bindings, list, status, onChange) {
    Object.assign(this, { bindings, list, status, onChange });
    this.buttons = new Map();
    for (const [id, [label]] of Object.entries(DEFAULT_BINDINGS)) {
      const name = document.createElement('span');
      name.textContent = label;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn small';
      button.setAttribute('aria-label', `Rebind ${label}`);
      button.onclick = () => {
        this.pending = id;
        this.status.textContent = `Press a key or mouse button for ${label}. Esc cancels.`;
        this.render();
      };
      this.buttons.set(id, button);
      list.append(name, button);
    }
    this.render();
  }

  capture(code) {
    if (!this.pending) return false;
    if (code !== 'Escape' && !this.bindings.bind(this.pending, code)) {
      this.status.textContent = 'Choose a gameplay key or mouse button. Esc cancels.';
      return true;
    }
    const cancelled = code === 'Escape';
    this.cancel();
    if (!cancelled) {
      this.onChange();
      this.status.textContent = 'Binding saved.';
    }
    return true;
  }

  cancel() {
    this.pending = null;
    this.status.textContent = '';
    this.render();
  }

  reset() {
    this.bindings.reset();
    this.cancel();
    this.onChange();
    this.status.textContent = 'Default bindings restored.';
  }

  render() {
    for (const [id, button] of this.buttons) {
      button.textContent = id === this.pending ? 'Waiting for input…' : this.bindings.label(id);
    }
  }
}
