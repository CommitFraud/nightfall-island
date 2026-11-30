import { browserGamepads, ControllerHandler, controllerLook, controllerType, stick } from './controller_support.js';

function check(condition, description) {
  if (!condition) throw new Error(description);
}

const input = new ControllerHandler();
const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
const pad = { index: 0, connected: true, mapping: 'standard', id: 'Xbox Wireless Controller',
  buttons, axes: [0.05, 0, 0.85, -0.4] };
input.update(0.16, [pad]);
check(input.type === 'xbox', 'Recognize Xbox');
check(input.move[0] === 0 && input.look[0] > 0.7 && input.look[1] < 0, 'Dead zone and right stick');
check(input.intent, 'Deliberate stick movement selects the controller in Automatic');
input.update(0.16, [pad]);
check(!input.intent, 'A held stick does not keep taking over the selected input');
check(controllerType('Wireless Controller (Vendor: 054c Product: 0ce6)') === 'ps5', 'Recognize DualSense by hardware ID');
const fullTurn = (fps) => {
  let yaw = 0, aim = [1, 0];
  for (let i = 0; i < fps; i++) {
    aim = controllerLook([1, 0], aim, 1 / fps, 'precision', 0.03, 0.95);
    yaw += aim[0] * 230 / fps;
  }
  return yaw;
};
check([30, 60, 144].every((fps) => Math.abs(fullTurn(fps) - 230) < 1e-8),
  'The turn rate is stable across frame rates');
const fine = controllerLook([0.2, 0], [0, 0], 1 / 60, 'precision', 0, 0.95);
check(fine[0] > 0.06 && fine[0] < 0.09, 'Precision reduces near-center sensitivity');
check(controllerLook([0, 0], [0.8, 0.2], 1 / 60, 'precision', 0.1, 0.95).every((x) => x === 0),
  'Aim stops immediately in the dead zone');
check(controllerLook([0.2, 0], [0.8, 0], 1 / 60, 'precision', 0.1, 0.95)[0] === fine[0],
  'Backing off the stick brakes without carrying aim past the target');
check(controllerLook([-0.2, 0], [0.8, 0], 1 / 60, 'precision', 0.1, 0.95)[0] < 0,
  'A direction reversal never continues the old turn');
check(Math.abs(Math.hypot(...stick([1, 1], 0, 0.16)) - 1) < 1e-6, 'Normalize diagonal movement');
buttons[7].value = 0.7;
buttons[3].pressed = true;
buttons[5].pressed = true;
input.update(0.16, [pad]);
check(input.pressed('fire') && input.pressed('use') && input.pressed('swap'), 'Trigger, Y interaction, and bumper swap');
check(input.intent, 'A fresh button press selects the controller');
input.update(0.16, [pad]);
check(input.held('fire') && !input.pressed('fire'), 'Held trigger does not repeat press');
input.update(0.16, []);
check(!input.held('fire') && !input.active, 'Disconnect resets input');
input.update(0.16, [{ ...pad, mapping: '' }]);
check(input.pad && input.held('fire'), 'Recognize compact Xbox without a mapping label');
const anonymized = { ...pad, id: '', mapping: '' };
input.update(0.16, { 0: null, 1: anonymized, length: 2 });
check(input.pad && input.held('fire') && input.look[0] > 0.7,
  'Standard-shaped input works with blank identifiers and array-like browser lists');
const sticksOnly = { ...anonymized, buttons: [], axes: [0.8, 0, -0.7, 0.5] };
for (const layout of ['auto', 'xbox', 'ps5']) {
  input.update(0.16, [sticksOnly], true, layout);
  check(input.mapping === 'four-axis' && input.move[0] > 0.7 && input.look[0] < -0.5,
    'Four browser axes drive both sticks even when buttons are missing or a raw layout is saved');
}
const tenButtons = Array.from({ length: 10 }, (_, i) => ({ pressed: i === 7 }));
input.update(0.16, [{ ...pad, mapping: '', buttons: tenButtons }]);
check(input.held('menu') && !input.held('fire'), 'Compact Xbox maps Start without repurposing a missing trigger');
const unknown = { ...pad, id: 'Unknown USB controller', mapping: '', axes: [0, 0, 0, 0, 0] };
input.update(0.16, [unknown]);
check(input.seen && !input.pad, 'Report unknown layouts');
input.update(0.16, [unknown], false, 'standard');
check(input.pressed('fire') && input.held('use'), 'Apply explicit Standard layout');
input.update(0.16, []);
check(!input.pad && !input.active, 'Clear actions when input is unavailable');
const legacyBrowser = { webkitGetGamepads() { return this.list; }, list: { 1: anonymized, length: 2 } };
check(browserGamepads(legacyBrowser).pads[1] === anonymized, 'Legacy polling preserves the navigator receiver');
check(browserGamepads({ getGamepads() { throw new Error('Blocked'); } }).access === 'blocked',
  'Distinguish a blocked API from a disconnected controller');
const rawButtons = Array.from({ length: 15 }, () => ({ pressed: false, value: 0 }));
const raw = { ...pad, mapping: '', buttons: rawButtons, axes: [0, 0, 0, -1, -1, 0, 0, 0, 0, 2] };
input.update(0.16, [raw], true);
check(input.mapping === 'windows-hid' && !input.active, 'Recognize a neutral raw Xbox controller');
raw.axes[4] = 0.75;
raw.axes[5] = -0.8;
raw.axes[9] = -1;
rawButtons[7].pressed = true;
rawButtons[4].pressed = true;
input.update(0.16, [raw], true);
check(input.pressed('fire') && input.pressed('swap') && input.pressed('use') && input.pressed('up') && input.look[1] < 0,
  'Convert Xbox Bluetooth trigger, bumper, Y, D-pad, and right stick');
const sony = { ...raw, id: 'DualSense', index: 1, buttons: rawButtons.map(() => ({ pressed: false, value: 0 })),
  axes: [0, 0, 0, -1, -1, 0, 0, 0, 0, 2] };
sony.buttons[1].pressed = true;
input.update(0.16, [{ ...pad, axes: [0, 0, 0, 0], buttons: buttons.map(() => ({ pressed: false, value: 0 })) }, sony], true);
check(input.type === 'ps5' && input.pressed('south') && input.receivedInput, 'Use active DualSense instead of idle gamepad');
console.log('PASS: controller detection, analog axes, button edges, and connection changes');
