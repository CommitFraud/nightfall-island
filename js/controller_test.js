import { ControllerHandler, controllerType, stick } from './controller_support.js';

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
check(controllerType('Wireless Controller (Vendor: 054c Product: 0ce6)') === 'ps5', 'Recognize DualSense by hardware ID');
check(Math.abs(Math.hypot(...stick([1, 1], 0, 0.16)) - 1) < 1e-6, 'Normalize diagonal movement');
buttons[7].value = 0.7;
buttons[5].pressed = true;
input.update(0.16, [pad]);
check(input.pressed('fire') && input.pressed('use'), 'Trigger and bumper mapping');
input.update(0.16, [pad]);
check(input.held('fire') && !input.pressed('fire'), 'Held trigger does not repeat press');
input.update(0.16, []);
check(!input.held('fire') && !input.active, 'Disconnect resets input');
input.update(0.16, [{ ...pad, mapping: '' }]);
check(input.seen && !input.pad, 'Report an unmapped controller without guessing its axes');
const rawButtons = Array.from({ length: 15 }, () => ({ pressed: false, value: 0 }));
const raw = { ...pad, mapping: '', buttons: rawButtons, axes: [0, 0, 0, -1, -1, 0, 0, 0, 0, 2] };
input.update(0.16, [raw], true);
check(input.mapping === 'windows-hid' && !input.active, 'Recognize a neutral raw Xbox controller');
raw.axes[4] = 0.75;
raw.axes[5] = -0.8;
raw.axes[9] = -1;
rawButtons[7].pressed = true;
input.update(0.16, [raw], true);
check(input.pressed('fire') && input.pressed('use') && input.pressed('up') && input.look[1] < 0,
  'Convert Xbox Bluetooth trigger, bumper, D-pad, and right stick');
const sony = { ...raw, id: 'DualSense', index: 1, buttons: rawButtons.map(() => ({ pressed: false, value: 0 })),
  axes: [0, 0, 0, -1, -1, 0, 0, 0, 0, 2] };
sony.buttons[1].pressed = true;
input.update(0.16, [{ ...pad, axes: [0, 0, 0, 0], buttons: buttons.map(() => ({ pressed: false, value: 0 })) }, sony], true);
check(input.type === 'ps5' && input.pressed('south') && input.receivedInput, 'Use active DualSense instead of idle gamepad');
console.log('PASS: controller detection, analog axes, button edges, and connection changes');
