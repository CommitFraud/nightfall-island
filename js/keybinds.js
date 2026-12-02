// Ids name the action, not a key, so a whole layout can be reshuffled without
// the game's handlers chasing key codes. Defaults follow Call of Duty's PC
// keyboard & mouse layout: melee on E, use/interact on F, lethal equipment
// (throw grenade) on G, tactical equipment (sidearm) on Q, chat on Enter,
// reload on R, crouch on C, sprint on Shift, weapon switch on 1 / 2 plus the
// scroll wheel. Arrow keys and Right Shift stay as movement/sprint aliases
// because they are alternatives rather than keys being replaced; the keys this
// game used before (V, B, T) are not kept, so one key means one action.
export const DEFAULT_BINDINGS = {
  moveForward: ['Move forward', 'KeyW', 'ArrowUp'],
  moveBack: ['Move backward', 'KeyS', 'ArrowDown'],
  moveLeft: ['Move left', 'KeyA', 'ArrowLeft'],
  moveRight: ['Move right', 'KeyD', 'ArrowRight'],
  sprint: ['Sprint', 'ShiftLeft', 'ShiftRight'],
  jump: ['Jump', 'Space'],
  crouch: ['Crouch', 'KeyC'],
  fire: ['Fire', 'Mouse0'],
  ads: ['Aim down sights', 'Mouse2'],
  reload: ['Reload', 'KeyR'],
  interact: ['Use / interact', 'KeyF'],
  melee: ['Melee', 'KeyE'],
  sidearm: ['Draw sidearm', 'KeyQ'],
  throw: ['Throw grenade', 'KeyG'],
  slot1: ['Weapon slot 1', 'Digit1'],
  slot2: ['Weapon slot 2', 'Digit2'],
  chat: ['Multiplayer chat', 'Enter']
};
// v3 renames every binding id, so an older save cannot be validated against
// them and falls back to the defaults above rather than half-loading.
const STORAGE = 'nightfall.keybinds.v3';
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
