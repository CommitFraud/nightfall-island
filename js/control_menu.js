export const INPUT_NAMES = { mouse: 'Mouse & keyboard', controller: 'Controller', touch: 'Touchscreen' };

const ACTIONS = ['Move', 'Look', 'Sprint', 'Jump / swim up', 'Aim down sights', 'Fire', 'Reload',
  'Swap weapon', 'Melee', 'Use / hold to repair or revive', 'Chat', 'Pause / resume'];
const MAPPINGS = {
  mouse: ['WASD / arrow keys', 'Mouse', 'Shift', 'Space', 'Right click', 'Left click', 'R', '1 / 2 / wheel', 'V / Q', 'E / F', 'T / Enter', 'Esc'],
  xbox: ['Left stick', 'Right stick', 'Press left stick', 'A', 'LT', 'RT', 'X', 'Y', 'Press right stick / B', 'RB', 'D-pad ↑', 'Menu ☰'],
  ps5: ['Left stick', 'Right stick', 'L3', 'Cross', 'L2', 'R2', 'Square', 'Triangle', 'R3 / Circle', 'R1', 'D-pad ↑', 'Options'],
  standard: ['Left stick', 'Right stick', 'Press left stick', 'Bottom button', 'Left trigger', 'Right trigger', 'Left face button', 'Top button', 'Press right stick / right face button', 'Right bumper', 'D-pad ↑', 'Start / Menu'],
  touch: ['Drag anywhere in the lower left', 'Drag the right side or swipe on Fire', 'Tap Sprint to toggle', 'Tap Jump', 'Tap Aim to toggle', 'Hold Fire', 'Tap Reload', 'Tap Swap', 'Tap Melee', 'Tap or hold Use', 'Tap Chat', 'Tap Menu']
};

export function showControlGuide(mode, controller) {
  const pad = controller.pad;
  const model = controller.type;
  const type = mode === 'controller' ? model : mode;
  const title = document.getElementById('controllerInfo');
  title.hidden = mode !== 'controller';
  if (mode === 'controller') {
    const names = { xbox: 'Xbox controller', ps5: 'PS5 DualSense', standard: 'Standard controller' };
    if (pad) {
      const detected = controller.receivedInput ? 'Input received.' : 'Press a face button or move a stick.';
      title.textContent = `${names[model]} connected. ${detected} Use the D-pad and bottom button to navigate menus.`;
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
    binding.textContent = MAPPINGS[type][i];
    row.append(name, binding);
    return row;
  }));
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

  update(pad, scope, back) {
    if (this.dialog.open) {
      scope = this.dialog;
      back = () => this.finish(false);
    }
    if (pad.pressed('east') || pad.pressed('back')) { back(); return; }
    const direction = pad.pressed('up') ? -1 : pad.pressed('down') ? 1 : 0;
    const side = pad.pressed('left') ? -1 : pad.pressed('right') ? 1 : 0;
    if (!direction && !side && !pad.pressed('south')) return;
    const items = [...scope.querySelectorAll('button, input, select, a[href]')]
      .filter((node) => !node.disabled && node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
    if (!items.length) return;
    const focus = document.activeElement;
    const index = items.indexOf(focus);
    if (side && ['range', 'select-one'].includes(focus.type)) {
      if (focus.type === 'range') {
        if (side > 0) focus.stepUp();
        else focus.stepDown();
        focus.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        focus.selectedIndex = Math.max(0, Math.min(focus.options.length - 1, focus.selectedIndex + side));
        focus.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    if (direction || side || index < 0) {
      const delta = this.dialog.open && direction ? direction * 8 : direction || side;
      items[index < 0 ? 0 : (index + delta + items.length) % items.length].focus();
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
}
