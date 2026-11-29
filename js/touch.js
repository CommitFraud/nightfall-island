export class TouchControls {
  constructor(root, actions) {
    this.root = root;
    this.x = 0;
    this.y = 0;
    this.held = new Set();
    this.releases = new Map();
    this.jumpQueued = false;
    const move = root.querySelector('#touchMove');
    const knob = move.firstElementChild;
    this.bind(move, (e) => {
      const rect = move.getBoundingClientRect();
      const radius = rect.width * 0.36;
      const update = ({ clientX, clientY }) => {
        const x = clientX - rect.left - rect.width / 2;
        const y = clientY - rect.top - rect.height / 2;
        const length = Math.hypot(x, y);
        const strength = Math.min(1, Math.max(0, (length / radius - 0.12) / 0.88));
        this.x = length ? x / length * strength : 0;
        this.y = length ? y / length * strength : 0;
        knob.style.transform = `translate(${this.x * radius}px, ${this.y * radius}px)`;
      };
      update(e);
      return {
        move: update,
        release: () => {
          this.x = this.y = 0;
          knob.style.transform = '';
        }
      };
    });
    this.bind(root.querySelector('#touchLook'), (e) => {
      let { clientX: x, clientY: y } = e;
      return { move: (next) => {
        actions.look(next.clientX - x, next.clientY - y);
        x = next.clientX;
        y = next.clientY;
      } };
    });
    for (const button of root.querySelectorAll('[data-touch]')) {
      const action = button.dataset.touch;
      if (action === 'pause' || action === 'chat') {
        button.addEventListener('click', actions[action]);
        continue;
      }
      this.bind(button, () => {
        if (action === 'jump') this.jumpQueued = true;
        this.held.add(action);
        button.classList.add('held');
        actions[action]?.(true);
        return { release: () => {
          this.held.delete(action);
          button.classList.remove('held');
          actions[action]?.(false);
        } };
      });
    }
  }

  bind(element, start) {
    let pointer = null;
    let gesture;
    const release = () => {
      const id = pointer;
      pointer = null;
      this.releases.delete(id);
      gesture?.release?.();
      gesture = null;
      if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
    };
    element.addEventListener('pointerdown', (e) => {
      if (pointer !== null || e.pointerType === 'mouse') return;
      e.preventDefault();
      pointer = e.pointerId;
      element.setPointerCapture(pointer);
      gesture = start(e);
      this.releases.set(pointer, release);
    });
    element.addEventListener('pointermove', (e) => {
      if (e.pointerId === pointer) gesture?.move?.(e);
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      element.addEventListener(event, (e) => { if (e.pointerId === pointer) release(); });
    }
  }

  clear() {
    for (const release of this.releases.values()) release();
    this.jumpQueued = false;
  }
}
