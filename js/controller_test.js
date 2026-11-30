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
console.log('PASS: controller detection, analog axes, button edges, and connection changes');
