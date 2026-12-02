// One action map for every input device. A press on the keyboard, mouse,
// controller or touchscreen names an action; the action's entry here says
// what it does. A new key is one ACTIONS entry plus a binding: add it to
// DEFAULT_BINDINGS (keybinds.js) for the keyboard, and to PAD_ACTIONS /
// TOUCH_ACTIONS if a button should do it too. No handler in main.js changes.
//
// Only one-shot presses live here. Held controls (fire, aim, movement, sprint
// and crouch toggles) keep their per-device handling in main.js because what
// "held" means differs per device (a trigger's travel, a toggle, a finger).
//
// Each action runs with { game, weapons }. Callers check canAct() first, as
// they always did, so an action never fires from a menu or while downed.
export const ACTIONS = {
  reload: ({ weapons }) => weapons.reload(),
  interact: ({ game }) => game.interact(),
  melee: ({ weapons }) => weapons.melee(),
  sidearm: ({ weapons }) => weapons.sidearmKey(),
  throw: ({ weapons }) => weapons.throwGrenade(),
  placeTurret: ({ game }) => game.turretKey(),
  slot1: ({ weapons }) => weapons.select(0),
  slot2: ({ weapons }) => weapons.select(1),
  // the throwable selector (key 3, d-pad down)
  slot3: ({ weapons }) => weapons.cycleThrowable(),
  nextWeapon: ({ weapons }) => weapons.cycle(1),
  prevWeapon: ({ weapons }) => weapons.cycle(-1)
};

// Controller button (controller_support.js names) -> action, in the order the
// actions run when several are pressed in one frame. Two buttons for one
// action (swap and d-pad right) still run it once.
export const PAD_ACTIONS = {
  west: 'reload', use: 'interact', melee: 'melee', sidearm: 'sidearm', throw: 'throw',
  swap: 'nextWeapon', right: 'nextWeapon', left: 'prevWeapon', down: 'slot3'
};

// Touch button (data-touch names in index.html) -> action.
export const TOUCH_ACTIONS = {
  reload: 'reload', melee: 'melee', sidearm: 'sidearm', throw: 'throw',
  switch: 'nextWeapon', throwslot: 'slot3', use: 'interact'
};

// Returns act(action, source): runs the action and emits
// input:action { action, source } (source: 'mouse' | 'pad' | 'touch' | 'wheel').
// Unknown names return false, so a binding for a held control (moveForward,
// fire, chat...) passes through harmlessly.
export function createActions(events, ctx) {
  return (action, source) => {
    const run = ACTIONS[action];
    if (!run) return false;
    run(ctx);
    events.emit('input:action', { action, source });
    return true;
  };
}
