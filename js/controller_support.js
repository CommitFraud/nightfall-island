const BUTTONS = {
  south: 0, east: 1, west: 2, north: 3, use: 5, aim: 6, fire: 7,
  back: 8, menu: 9, sprint: 10, melee: 11, up: 12, down: 13, left: 14, right: 15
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

export class ControllerHandler {
  previous = [];
  buttons = [];
  move = [0, 0];
  look = [0, 0];
  pad = null;
  seen = null;

  update(deadZone, pads) {
    if (!pads) {
      try { pads = navigator.getGamepads?.() || []; }
      catch { pads = []; }
    }
    const connected = [...pads].filter((pad) => pad?.connected);
    this.seen = connected.find((pad) => pad.mapping === 'standard') || connected[0] || null;
    const candidates = connected.filter((pad) => pad.mapping === 'standard');
    const pad = candidates.find((p) => p.index === this.pad?.index) || candidates[0] || null;
    this.previous = pad?.index === this.pad?.index ? this.buttons : [];
    this.pad = pad;
    this.buttons = pad ? pad.buttons.map((b) => b.pressed || b.value >= 0.4) : [];
    this.move = stick(pad?.axes || [], 0, deadZone);
    this.look = stick(pad?.axes || [], 2, deadZone);
  }

  held(action) { return !!this.buttons[BUTTONS[action]]; }
  pressed(action) { return this.held(action) && !this.previous[BUTTONS[action]]; }
  get active() { return this.buttons.some(Boolean) || [...this.move, ...this.look].some(Boolean); }
  get type() { return controllerType(this.pad?.id); }
}
