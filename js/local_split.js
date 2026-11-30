import { browserGamepads, ControllerHandler } from './controller_support.js';

// Each seat owns a browser gamepad index or the shared keyboard/mouse input.
// The desktop browser combines keyboards and mice into a single input stream.
export class LocalSplitInputs {
  constructor(devices) {
    if (devices.length < 2 || devices.length > 4) throw new RangeError('Choose two to four local seats.');
    if (devices.some((device) => device !== 'keyboard' && (!Number.isInteger(device) || device < 0))) {
      throw new TypeError('Choose keyboard and mouse or a valid gamepad index.');
    }
    if (new Set(devices).size !== devices.length) throw new Error('Assign each input device to one seat.');
    this.seats = devices.map((device) => ({
      device,
      controller: device === 'keyboard' ? null : new ControllerHandler()
    }));
  }

  update(pads = browserGamepads().pads, {
    leftDeadZone = 0.1, rightDeadZone = 0.08, layout = 'auto', windows
  } = {}) {
    const available = new Map(Array.from(pads).filter(Boolean).map((pad) => [pad.index, pad]));
    for (const { device, controller } of this.seats) {
      if (!controller) continue;
      const pad = available.get(device);
      controller.update(rightDeadZone, pad ? [pad] : [], windows, layout, leftDeadZone);
    }
  }
}

// Coordinates use a top-left origin, like the HUD. For three players the last
// seat takes the full second row so each viewport can be used.
export function splitViewports(width, height, players) {
  if (!Number.isInteger(players) || players < 2 || players > 4) throw new RangeError('Invalid local player count.');
  const halfWidth = Math.floor(width / 2);
  const halfHeight = Math.floor(height / 2);
  if (players === 2 && width >= height) {
    return [{ x: 0, y: 0, width: halfWidth, height }, { x: halfWidth, y: 0, width: width - halfWidth, height }];
  }
  if (players === 2) {
    return [{ x: 0, y: 0, width, height: halfHeight }, { x: 0, y: halfHeight, width, height: height - halfHeight }];
  }
  const top = [
    { x: 0, y: 0, width: halfWidth, height: halfHeight },
    { x: halfWidth, y: 0, width: width - halfWidth, height: halfHeight }
  ];
  if (players === 3) return [...top, { x: 0, y: halfHeight, width, height: height - halfHeight }];
  return [...top,
    { x: 0, y: halfHeight, width: halfWidth, height: height - halfHeight },
    { x: halfWidth, y: halfHeight, width: width - halfWidth, height: height - halfHeight }];
}
