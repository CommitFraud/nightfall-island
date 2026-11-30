const BUTTONS = {
  south: 0, east: 1, west: 2, north: 3, use: 5, aim: 6, fire: 7,
  back: 8, menu: 9, sprint: 10, melee: 11, up: 12, down: 13, left: 14, right: 15
};
// Chromium's Windows HID layouts for Xbox Bluetooth and DualSense.
const WINDOWS_RAW = {
  xbox: [0, 1, 3, 4, 6, 7, null, null, 10, 11, 13, 14],
  ps5: [1, 2, 0, 3, 4, 5, null, null, 8, 9, 10, 11]
};

export function controllerType(id = '') {
  if (/dualsense|playstation\s*5|054c.*(?:0ce6|0df2)/i.test(id)) return 'ps5';
  if (/xbox|xinput|045e/i.test(id)) return 'xbox';
  return 'standard';
}

export function stick(axes, index, deadZone) {
  const x = axes[index] || 0;
  const y = axes[index + 1] || 0;
  const length = Math.hypot(x, y);
  if (length <= deadZone) return [0, 0];
  const strength = (Math.min(1, length) - deadZone) / (1 - deadZone);
  return [x / length * strength, y / length * strength];
}

function sample(pad, deadZone, windows) {
  const pressed = (button) => !!button && (button.pressed || button.value >= 0.4);
  if (pad.mapping === 'standard') {
    return { pad, buttons: pad.buttons.map(pressed), move: stick(pad.axes, 0, deadZone),
      look: stick(pad.axes, 2, deadZone), mapping: 'standard' };
  }
  const type = controllerType(pad.id);
  const raw = WINDOWS_RAW[type];
  if (!windows || !raw || pad.axes.length < 10 || pad.buttons.length <= Math.max(...raw)) return null;
  const buttons = raw.map((index) => index !== null && pressed(pad.buttons[index]));
  buttons[6] = pad.axes[3] > 0.15;
  buttons[7] = pad.axes[4] > 0.15;
  const hat = pad.axes[9];
  const direction = hat >= -1 && hat <= 1 && hat !== 0 ? Math.round((hat + 1) * 3.5) : -1;
  buttons.push([7, 0, 1].includes(direction), [3, 4, 5].includes(direction),
    [5, 6, 7].includes(direction), [1, 2, 3].includes(direction));
  return { pad, buttons, move: stick(pad.axes, 0, deadZone),
    look: stick([pad.axes[2], pad.axes[5]], 0, deadZone), mapping: 'windows-hid' };
}

const inUse = (input) => input.buttons.some(Boolean) || input.move.some(Boolean) || input.look.some(Boolean);

export class ControllerHandler {
  previous = [];
  buttons = [];
  move = [0, 0];
  look = [0, 0];
  pad = null;
  seen = null;
  access = 'available';
  mapping = '';
  receivedInput = false;

  update(deadZone, pads, windows = /Windows|^Win/.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || '')) {
    if (!pads) {
      try {
        this.access = typeof navigator.getGamepads === 'function' ? 'available' : 'missing';
        pads = navigator.getGamepads?.() || [];
      } catch {
        this.access = 'blocked';
        pads = [];
      }
    }
    const connected = [...pads].filter((pad) => pad?.connected);
    const candidates = connected.map((pad) => sample(pad, deadZone, windows)).filter(Boolean);
    const previous = candidates.find(({ pad }) => pad.index === this.pad?.index);
    const next = previous && inUse(previous) ? previous : candidates.find(inUse) || previous || candidates[0];
    const same = !!next && next.pad.index === this.pad?.index && next.pad.id === this.pad.id;
    this.previous = same ? this.buttons : [];
    this.pad = next?.pad || null;
    this.seen = this.pad || connected[0] || null;
    this.buttons = next?.buttons || [];
    this.move = next?.move || [0, 0];
    this.look = next?.look || [0, 0];
    this.mapping = next?.mapping || '';
    this.receivedInput = !!next && ((same && this.receivedInput) || inUse(next));
  }

  held(action) { return !!this.buttons[BUTTONS[action]]; }
  pressed(action) { return this.held(action) && !this.previous[BUTTONS[action]]; }
  get active() { return this.buttons.some(Boolean) || [...this.move, ...this.look].some(Boolean); }
  get type() { return controllerType(this.pad?.id); }
}
