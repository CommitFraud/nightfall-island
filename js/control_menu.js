export const INPUT_NAMES = { mouse: 'Mouse & keyboard', controller: 'Controller', touch: 'Touchscreen' };

const ACTIONS = ['Move', 'Look', 'Sprint', 'Jump / swim up', 'Aim down sights', 'Fire', 'Reload',
  'Swap weapon', 'Melee', 'Draw sidearm', 'Place turret', 'Throw grenade (hold Aim to sight it)', 'Pick throwable (3)', 'Use / hold to repair or revive', 'Chat', 'Pause / resume', 'Crouch'];
const MAPPINGS = {
  mouse: ['WASD / arrow keys', 'Mouse', 'Shift', 'Space', 'Right click', 'Left click', 'R', '1 / 2 / wheel', 'E', 'V', 'Q, then click', 'G', '3', 'F', 'Enter', 'Esc', 'Hold C'],
  // The plant kit is mouse & keyboard only: a turret is aimed by pointing
  // the view, and every gamepad button a live round uses is already spoken
  // for, so the row says "not on this device" instead of inventing one.
  xbox: ['Left stick', 'Right stick', 'Click left stick to toggle', 'A', 'LT', 'RT', 'X', 'RB', 'Click right stick', 'Back', 'Not on a gamepad', 'Left bumper', 'D-pad ↓', 'Y', 'D-pad ↑', 'Menu ☰', 'B to toggle'],
  ps5: ['Left stick', 'Right stick', 'L3 to toggle', 'Cross', 'L2', 'R2', 'Square', 'R1', 'R3', 'Select', 'Not on a gamepad', 'L1', 'D-pad ↓', 'Triangle', 'D-pad ↑', 'Options', 'Circle to toggle'],
  standard: ['Left stick', 'Right stick', 'Click left stick to toggle', 'Bottom button', 'Left trigger', 'Right trigger', 'Left face button', 'Right bumper', 'Click right stick', 'Back button', 'Not on a gamepad', 'Left bumper', 'D-pad ↓', 'Top button', 'D-pad ↑', 'Start / Menu', 'Right face button to toggle'],
  touch: ['Drag anywhere in the lower left', 'Drag the right side or swipe on Fire', 'Tap Sprint to toggle', 'Tap Jump', 'Tap Aim to toggle', 'Hold Fire', 'Tap Reload', 'Tap Swap', 'Tap Melee', 'Tap Knife', 'Not on touch', 'Tap Throw', 'Tap Pouch', 'Tap or hold Use', 'Tap Chat', 'Tap Menu', 'Tap Crouch to toggle']
};
// Binding ids, not key codes: the guide asks "what is this action bound to".
const GUIDE_KEYS = ['moveForward', null, 'sprint', 'jump', 'ads', 'fire', 'reload',
  null, 'melee', 'sidearm', 'placeTurret', 'throw', 'slot3', 'interact', 'chat', null, 'crouch'];

export function showControlGuide(mode, controller, bindings) {
  const pad = controller.pad;
  const model = controller.type;
  const type = mode === 'controller' ? model : mode;
  const title = document.getElementById('controllerInfo');
  title.hidden = mode !== 'controller';
  document.getElementById('controllerInputTest').hidden = mode !== 'controller' || !controller.seen;
  if (mode === 'controller') {
    const names = { xbox: 'Xbox controller', ps5: 'PS5 DualSense', standard: 'Standard controller' };
    if (pad) {
      const detected = controller.receivedInput ? 'Input received.' : 'Press a face button or move a stick.';
      title.textContent = `${names[model]} connected. ${detected} Use the left stick or D-pad to move, and the bottom button to select.`;
    } else if (controller.seen) {
      title.textContent = `The browser sees a controller, but its layout isn’t supported (${controller.seen.buttons.length} buttons, ${controller.seen.axes.length} axes).`;
    } else if (controller.access !== 'available') {
      title.textContent = 'This browser is not allowing gamepad input on this page. Open the hosted game in a full browser window.';
    } else {
      title.textContent = 'The browser hasn’t reported a controller. Click the game window, then press a face button. If it still doesn’t appear, reconnect the controller and retry in a regular browser tab.';
    }
  }
  document.getElementById('controlBindings').replaceChildren(...ACTIONS.map((action, i) => {
    const row = document.createElement('tr');
    const name = document.createElement('th');
    const binding = document.createElement('td');
    name.scope = 'row';
    name.textContent = action;
    const key = GUIDE_KEYS[i];
    binding.textContent = mode === 'mouse' && bindings && key ? bindings.label(key) : MAPPINGS[type][i];
    if (mode === 'mouse' && bindings && i === 0) {
      binding.textContent = ['moveForward', 'moveBack', 'moveLeft', 'moveRight'].map((id) => bindings.label(id, true)).join(' / ');
    }
    if (mode === 'mouse' && bindings && i === 7) {
      binding.textContent = `${bindings.label('slot1')} / ${bindings.label('slot2')} / wheel`;
    }
    row.append(name, binding);
    return row;
  }));
}

export function showControllerInput(controller) {
  const output = document.getElementById('controllerInputTest');
  if (output.hidden) return;
  const movable = (stick) => stick.map((value) => Math.round(value * 100)).join(', ');
  const held = ['south', 'east', 'west', 'swap', 'aim', 'fire', 'use', 'menu'].filter((action) => controller.held(action));
  const raw = controller.seen;
  const text = controller.pad ? `Move ${movable(controller.move)} | Look ${movable(controller.look)} | Buttons ${held.join(', ') || 'idle'}`
    : raw ? `Raw axes ${movable(raw.axes)} | Buttons ${Array.from(raw.buttons).flatMap((b, i) => b.pressed ? [i] : []).join(', ') || 'idle'}` : '';
  if (output.textContent !== text) output.textContent = text;
}

export class ControllerMenu {
  constructor(dialog) {
    this.dialog = dialog;
    this.preview = dialog.querySelector('output');
    const grid = dialog.querySelector('.gamepad-letters');
    for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-.!?') {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = letter;
      button.onclick = () => this.add(letter);
      grid.append(button);
    }
    dialog.querySelector('[data-keyboard="space"]').onclick = () => this.add(' ');
    dialog.querySelector('[data-keyboard="delete"]').onclick = () => { this.preview.value = this.preview.value.slice(0, -1); };
    dialog.querySelector('[data-keyboard="done"]').onclick = () => this.finish(true);
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); this.finish(false); });
  }

  add(text) {
    if (this.field.maxLength < 0 || this.preview.value.length < this.field.maxLength) this.preview.value += text;
  }

  finish(save) {
    if (save) this.field.value = this.preview.value;
    this.dialog.close();
    this.field.focus();
  }

  update(pad, scope, back, repeat = 120) {
    if (this.dialog.open) {
      scope = this.dialog;
      back = () => this.finish(false);
    }
    if (!scope) return;
    const focus = document.activeElement;
    const slider = focus?.type === 'range' && scope.contains(focus) && focus.getClientRects().length ? focus : null;
    if (this.editing !== slider) this.endAdjustment();
    if (pad.pressed('east') || pad.pressed('back')) {
      if (this.editing) this.endAdjustment();
      else back();
      return;
    }
    if (slider && pad.pressed('south')) {
      if (!this.editing) {
        this.editing = slider;
        slider.classList.add('pad-adjusting');
        this.direction = '';
      }
      return;
    }
    const [x, y] = pad.move;
    const adjustX = this.editing ? pad.look[0] : 0;
    const requested = pad.held('up') ? 'up' : pad.held('down') ? 'down'
      : pad.held('left') ? 'left' : pad.held('right') ? 'right'
        : Math.abs(adjustX) >= 0.44 ? (adjustX < 0 ? 'left' : 'right')
        : Math.max(Math.abs(x), Math.abs(y)) < (this.direction ? 0.24 : 0.34) ? ''
          : Math.abs(x) > Math.abs(y) ? (x < 0 ? 'left' : 'right') : (y < 0 ? 'up' : 'down');
    const now = performance.now();
    const same = this.direction === requested && this.scope === scope;
    const action = requested && (!same || now >= this.repeatAt) ? requested : '';
    if (action) this.repeatAt = now + (same ? repeat : 180);
    this.direction = requested;
    this.scope = scope;
    const direction = action === 'up' ? -1 : action === 'down' ? 1 : 0;
    const side = action === 'left' ? -1 : action === 'right' ? 1 : 0;
    if (!direction && !side && !pad.pressed('south')) return;
    const items = [...scope.querySelectorAll('button, input, select, a[href]')]
      .filter((node) => !node.disabled && node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
    if (!items.length) return;
    const index = items.indexOf(focus);
    if (index < 0 && pad.pressed('south') && !direction && !side) {
      const primary = items.find((item) => item.classList.contains('primary'));
      (primary || items[0]).focus({ preventScroll: true });
      primary?.click();
      return;
    }
    if (this.editing) {
      if (side) {
        if (side > 0) focus.stepUp();
        else focus.stepDown();
        focus.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return;
    }
    if (side && index >= 0 && focus.type === 'select-one') {
      focus.selectedIndex = Math.max(0, Math.min(focus.options.length - 1, focus.selectedIndex + side));
      focus.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (direction || side || index < 0) {
      const delta = this.dialog.open && direction ? direction * 8 : direction || side;
      let next = items[index < 0 ? 0 : (index + delta + items.length) % items.length];
      if (index >= 0 && !this.dialog.open && (direction || side)) {
        const r = focus.getBoundingClientRect();
        let best = Infinity;
        for (const item of items) {
          if (item === focus) continue;
          const target = item.getBoundingClientRect();
          const dx = target.x + target.width / 2 - r.x - r.width / 2;
          const dy = target.y + target.height / 2 - r.y - r.height / 2;
          const forward = direction ? dy * direction : dx * side;
          const cross = direction ? dx : dy;
          if (forward < 4) continue;
          const score = forward + Math.abs(cross) * 2.5;
          if (score < best) { best = score; next = item; }
        }
      }
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    if (focus.type === 'text' && !focus.readOnly) {
      this.field = focus;
      this.preview.value = focus.value;
      this.dialog.showModal();
      this.dialog.querySelector('button').focus();
    } else {
      focus.click();
    }
  }

  endAdjustment() {
    if (!this.editing) return;
    this.editing.classList.remove('pad-adjusting');
    this.editing = null;
    this.direction = '';
  }
}
