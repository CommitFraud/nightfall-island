// The engine: services (named singletons), an ordered list of systems run
// once per frame, and the event bus. Everything the game does each frame is a
// system, so adding a feature means adding a system, not editing the loop.
//
// Frame order is fixed by PHASES, then by `order`, then by registration
// order. A system that throws is disabled-for-the-frame and reported once;
// the rest of the frame still runs (a throw inside setAnimationLoop would
// otherwise freeze the game for good).
import { Events } from './events.js';

export const PHASES = ['input', 'simulate', 'late', 'present'];

export class Engine {
  constructor({ strict = false, report = console.error } = {}) {
    this.strict = strict;
    this.report = report;
    this.events = new Events({ strict, report });
    this.services = new Map();
    this.systems = [];
    this.failed = new Set(); // systems already reported, so a broken one does not flood the console
    this.frameCount = 0;
    this.seq = 0;
  }

  // --- services ---------------------------------------------------------------
  provide(name, value) {
    if (this.services.has(name)) throw new Error(`Service "${name}" is already provided`);
    this.services.set(name, value);
    return value;
  }

  get(name) {
    if (!this.services.has(name)) throw new Error(`Unknown service "${name}"`);
    return this.services.get(name);
  }

  has(name) {
    return this.services.has(name);
  }

  // --- systems ----------------------------------------------------------------
  // system: { name, phase?, order?, update(frame, engine), enabled?(frame) }
  addSystem(system) {
    const { name, phase = 'simulate', order = 0, update } = system;
    if (!name) throw new Error('A system needs a name');
    if (!PHASES.includes(phase)) throw new Error(`System "${name}": unknown phase "${phase}"`);
    if (typeof update !== 'function') throw new Error(`System "${name}" needs an update function`);
    if (this.systems.some((s) => s.name === name)) throw new Error(`System "${name}" is already registered`);
    this.systems.push({ ...system, phase, order, rank: PHASES.indexOf(phase), seq: this.seq++ });
    this.systems.sort((a, b) => a.rank - b.rank || a.order - b.order || a.seq - b.seq);
    return () => this.removeSystem(name);
  }

  removeSystem(name) {
    this.systems = this.systems.filter((s) => s.name !== name);
    this.failed.delete(name);
  }

  system(name) {
    return this.systems.find((s) => s.name === name);
  }

  // Run every system once. `frame` is a plain object the systems share for
  // this frame (dt, flags, values one system computes for a later one).
  step(frame) {
    this.frameCount++;
    const timings = this.timings; // Map set by the dev console's stats overlay; null = no timing cost
    for (const s of this.systems) {
      if (s.enabled && !s.enabled(frame, this)) { timings?.delete(s.name); continue; }
      const t0 = timings ? performance.now() : 0;
      try {
        s.update(frame, this);
      } catch (error) {
        if (this.strict) throw error;
        if (!this.failed.has(s.name)) {
          this.failed.add(s.name);
          this.report(`[engine] system "${s.name}" failed (further errors from it are silenced):`, error);
          this.events.emit('engine:systemError', { system: s.name, error });
        }
      }
      if (timings) timings.set(s.name, performance.now() - t0);
    }
    return frame;
  }
}
