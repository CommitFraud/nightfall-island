// Event bus: the one way modules tell each other something happened.
// Replaces one-off callback slots (game.onGameOver, player.onStep, ...) so a
// new feature listens instead of editing the module that raises the event.
// A throwing listener is reported, never allowed to stop the others.

export class Events {
  constructor({ strict = false, report = console.error } = {}) {
    this.strict = strict;  // tests: rethrow so bugs surface
    this.report = report;
    this.map = new Map();
  }

  on(type, fn) {
    if (typeof fn !== 'function') throw new TypeError(`Listener for "${type}" must be a function`);
    if (!this.map.has(type)) this.map.set(type, new Set());
    this.map.get(type).add(fn);
    return () => this.off(type, fn);
  }

  once(type, fn) {
    const off = this.on(type, (payload) => { off(); fn(payload); });
    return off;
  }

  off(type, fn) {
    this.map.get(type)?.delete(fn);
  }

  emit(type, payload) {
    const set = this.map.get(type);
    if (!set) return 0;
    for (const fn of [...set]) {
      try {
        fn(payload);
      } catch (error) {
        if (this.strict) throw error;
        this.report(`[events] listener for "${type}" failed:`, error);
      }
    }
    return set.size;
  }
}
