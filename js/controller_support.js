export const BUTTONS = {
  south: 0, east: 1, west: 2, use: 3, swap: 5, aim: 6, fire: 7,
  back: 8, menu: 9, sprint: 10, melee: 11, up: 12, down: 13, left: 14, right: 15
};
// Kit actions. Left bumper is the free shoulder button, so it throws; the
// Back/Select button is unused while a round is live, so it draws the sidearm
// (the same button that means "back" inside a menu).
BUTTONS.throw = 4;
BUTTONS.sidearm = 8;
// Chromium's Windows HID layouts for Xbox Bluetooth and DualSense.
const WINDOWS_RAW = {
  xbox: [0, 1, 3, 4, 6, 7, null, null, 10, 11, 13, 14],
  ps5: [1, 2, 0, 3, 4, 5, null, null, 8, 9, 10, 11]
};
const COMPACT_XBOX = [0, 1, 2, 3, 4, 5, null, null, 6, 7, 8, 9];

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

function sample(pad, deadZone, windows, layout, moveDeadZone) {
  const pressed = (button) => !!button && (button.pressed || button.value >= 0.4);
  const type = controllerType(pad.id);
  if (layout === 'standard' || pad.mapping === 'standard' || pad.axes.length === 4) {
    const compactXbox = layout !== 'standard' && pad.mapping !== 'standard'
      && (type === 'xbox' || layout === 'xbox') && pad.buttons.length === 10;
    const buttons = compactXbox ? COMPACT_XBOX.map((index) => index !== null && pressed(pad.buttons[index]))
      : Array.from(pad.buttons, pressed);
    return { pad, buttons, move: stick(pad.axes, 0, moveDeadZone),
      look: stick(pad.axes, 2, deadZone), mapping: pad.mapping === 'standard' ? 'standard' : 'four-axis' };
  }
  const raw = WINDOWS_RAW[layout === 'auto' ? type : layout];
  if ((layout === 'auto' && !windows) || !raw || pad.axes.length < 10 || pad.buttons.length <= Math.max(...raw)) return null;
  const buttons = raw.map((index) => index !== null && pressed(pad.buttons[index]));
  buttons[6] = pad.axes[3] > 0.15;
  buttons[7] = pad.axes[4] > 0.15;
  const hat = pad.axes[9];
  const direction = hat >= -1 && hat <= 1 && hat !== 0 ? Math.round((hat + 1) * 3.5) : -1;
  buttons.push([7, 0, 1].includes(direction), [3, 4, 5].includes(direction),
    [5, 6, 7].includes(direction), [1, 2, 3].includes(direction));
  return { pad, buttons, move: stick(pad.axes, 0, moveDeadZone),
    look: stick([pad.axes[2], pad.axes[5]], 0, deadZone), mapping: 'windows-hid' };
}

const inUse = (input) => input.buttons.some(Boolean) || input.move.some(Boolean) || input.look.some(Boolean);

export function controllerLook(input, previous, dt, curve, smoothing, outer) {
  const length = Math.hypot(...input);
  if (!length) return [0, 0];
  const strength = Math.min(1, length / outer);
  const response = curve === 'linear' ? strength : curve === 'dynamic'
    ? strength * (0.48 + 0.52 * strength) : strength ** 1.7;
  const gain = response / length;
  const blend = smoothing > 0 ? 1 - Math.exp(-dt / smoothing) : 1;
  return input.map((axis, i) => {
    const target = axis * gain;
    const last = previous[i];
    // Smooth acceleration only. Braking and reversing must never carry old aim past the stick.
    if (last * target < 0 || Math.abs(target) <= Math.abs(last)) return target;
    return last + (target - last) * blend;
  });
}

export function browserGamepads(browser = globalThis.navigator) {
  const getPads = browser?.getGamepads || browser?.webkitGetGamepads;
  if (typeof getPads !== 'function') return { pads: [], access: 'missing' };
  try {
    return { pads: Array.from(getPads.call(browser) || []), access: 'available' };
  } catch {
    return { pads: [], access: 'blocked' };
  }
}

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
  intent = false;

  update(deadZone, pads, windows = /Windows|^Win/.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || ''), layout = 'auto', moveDeadZone = deadZone) {
    if (!pads) {
      ({ pads, access: this.access } = browserGamepads());
    }
    const connected = Array.from(pads).filter((pad) => pad && pad.connected !== false);
    const candidates = connected.map((pad) => sample(pad, deadZone, windows, layout, moveDeadZone)).filter(Boolean);
    const previous = this.pad && candidates.find(({ pad }) => pad.index === this.pad.index && pad.id === this.pad.id);
    const changedButtons = candidates.find((input) => input !== previous && input.buttons.some(Boolean));
    const next = previous?.buttons.some(Boolean) ? previous
      : changedButtons || (previous && inUse(previous) ? previous : candidates.find(inUse) || previous || candidates[0]);
    const same = next && this.pad && next.pad.index === this.pad.index && next.pad.id === this.pad.id;
    this.previous = same ? this.buttons : [];
    this.intent = !!next && (next.buttons.some((held, i) => held && !this.previous[i])
      || Math.max(Math.hypot(...next.move), Math.hypot(...next.look)) >= 0.45
        && (!same || Math.max(Math.hypot(...this.move), Math.hypot(...this.look)) < 0.45));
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
