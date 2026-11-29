// Procedural audio â€” no sound files needed. Everything is synthesized
// with the Web Audio API: wind, birds (day) / crickets (night), footsteps
// that vary by surface, jump/land thuds, and a coin pickup chime.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.day = 1;
    this.nextBird = 0;
    this.nextCricket = 0;
    // Volumes (0..1) set by the settings menu; applied once the context exists.
    this.vol = { master: 0.7, ambience: 1, effects: 1, muted: false };
  }

  setVolume(kind, v) {
    this.vol[kind] = v;
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.vol.muted ? 0 : this.vol.master, t, 0.03);
    this.ambBus.gain.setTargetAtTime(this.vol.ambience, t, 0.03);
    this.sfxBus.gain.setTargetAtTime(this.vol.effects, t, 0.03);
    this.musicBus.gain.setTargetAtTime(this.vol.music ?? 0.8, t, 0.03);
  }

  // Pause menu: silence everything without tearing the graph down.
  setPaused(paused) {
    if (!this.ctx) return;
    if (paused && this.ctx.state === 'running') this.ctx.suspend();
    else if (!paused && this.ctx.state === 'suspended') this.ctx.resume();
  }

  // Must be called from a user gesture (the click that locks the pointer).
  start() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    try {
      this.init();
    } catch (e) {
      console.warn('Audio disabled:', e);
      this.ctx = null;
    }
  }

  init() {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();

    this.master = ctx.createGain();
    this.master.gain.value = this.vol.muted ? 0 : this.vol.master;
    this.master.connect(ctx.destination);
    this.ambBus = ctx.createGain();
    this.ambBus.gain.value = this.vol.ambience;
    this.ambBus.connect(this.master);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.vol.effects;
    this.sfxBus.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.vol.music ?? 0.8;
    this.musicBus.connect(this.master);

    // Tension drone: detuned low saws through a slow filter; its level
    // follows how many zombies are around (setDanger).
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 260;
    droneFilter.Q.value = 4;
    [55, 55.4, 82.4, 65.4].forEach((f) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(droneFilter);
      o.start();
    });
    const dl = ctx.createOscillator();
    dl.frequency.value = 0.05;
    const dla = ctx.createGain();
    dla.gain.value = 140;
    dl.connect(dla).connect(droneFilter.frequency);
    dl.start();
    droneFilter.connect(this.droneGain).connect(this.musicBus);
    this.nextBeat = 0;

    // Shared 2-second white-noise buffer reused by wind and footsteps.
    const len = Math.floor(ctx.sampleRate * 2);
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // --- wind: looping noise through a slowly moving lowpass filter
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.noise;
    windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 350;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.25;
    windSrc.connect(this.windFilter).connect(this.windGain).connect(this.ambBus);
    windSrc.start();

    // Gusts: slow oscillator modulates the filter cutoff.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.value = 220;
    lfo.connect(lfoAmt).connect(this.windFilter.frequency);
    lfo.start();

    // Breathing: another slow oscillator modulates wind volume.
    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.07;
    const lfo2Amt = ctx.createGain();
    lfo2Amt.gain.value = 0.08;
    lfo2.connect(lfo2Amt).connect(this.windGain.gain);
    lfo2.start();
    this.ctx = ctx; // set only after everything initialized cleanly
  }

  setDay(day) {
    this.day = day;
    if (this.ctx && this.windGain) this.windGain.gain.value = 0.16 + 0.12 * day;
  }

  // Called every frame; schedules sparse ambient chirps.
  ambience(dt) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.day > 0.4 && now >= this.nextBird) {
      this.bird();
      this.nextBird = now + 2 + Math.random() * 6;
    }
    if (this.day < 0.3 && now >= (this.nextHowl || 0)) {
      if (this.nextHowl) this.howl();
      this.nextHowl = now + 14 + Math.random() * 22;
    }
    if (this.day < 0.3 && now >= this.nextCricket) {
      this.cricket();
      this.nextCricket = now + 0.3 + Math.random() * 1.2;
    }
  }

  bird() {
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    const base = 1600 + Math.random() * 1400;
    const notes = 2 + ((Math.random() * 2) | 0);
    for (let i = 0; i < notes; i++) {
      const t = t0 + i * (0.07 + Math.random() * 0.05);
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(base * (0.9 + Math.random() * 0.2), t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      o.connect(g).connect(this.ambBus);
      o.start(t);
      o.stop(t + 0.09);
    }
  }

  cricket() {
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    const base = 4100 + Math.random() * 700;
    for (let i = 0; i < 3; i++) {
      const t = t0 + i * 0.09;
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = base;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.025, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(this.ambBus);
      o.start(t);
      o.stop(t + 0.06);
    }
  }

  // One footfall: filtered noise scuff + low thud, tuned per surface.
  footstep(surface, ratio) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    let vol = 0.10 + 0.10 * ratio;
    let cutoff = 1300; // grass
    if (surface === 'sand') { cutoff = 700; vol *= 0.8; }
    else if (surface === 'rock') { cutoff = 2200; vol *= 1.15; }
    else if (surface === 'snow') { cutoff = 500; vol *= 0.7; }
    else if (surface === 'water') { cutoff = 1600; vol *= 0.9; }

    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.9 + Math.random() * 0.25;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    src.connect(f).connect(g).connect(this.sfxBus);
    src.start(t, Math.random() * 1.8);
    src.stop(t + 0.2);

    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = 85 + Math.random() * 35;
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(0.06 + 0.05 * ratio, t + 0.01);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(og).connect(this.sfxBus);
    o.start(t);
    o.stop(t + 0.14);
  }

  land(inWater = false) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (inWater) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(1800, t);
      f.frequency.exponentialRampToValueAtTime(500, t + 0.35);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.35, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
      src.connect(f).connect(g).connect(this.sfxBus);
      src.start(t, Math.random());
      src.stop(t + 0.45);
      return;
    }
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.18, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(g).connect(this.sfxBus);
    o.start(t);
    o.stop(t + 0.25);
  }

  coin() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    [1250, 1680].forEach((freq, i) => {
      const s = t + i * 0.09;
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, s);
      g.gain.linearRampToValueAtTime(0.12, s + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.12);
      o.connect(g).connect(this.sfxBus);
      o.start(s);
      o.stop(s + 0.14);
    });
  }

  // --- combat sound kit ----------------------------------------------------
  // Filtered noise burst. Returns nothing; everything is fire-and-forget.
  noiseHit({ t = 0, dur = 0.2, vol = 0.3, type = 'lowpass', freq = 1500, freqEnd = null, q = 0.7, bus = null, pan = 0 } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const s = ctx.currentTime + t;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, s);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, s + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, s);
    g.gain.linearRampToValueAtTime(vol, s + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, s + dur);
    let node = src.connect(f).connect(g);
    if (pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      node = node.connect(p);
    }
    node.connect(bus || this.sfxBus);
    src.start(s, Math.random() * Math.max(0, 1.9 - dur));
    src.stop(s + dur + 0.05);
  }

  tone({ t = 0, dur = 0.2, vol = 0.2, type = 'sine', freq = 440, freqEnd = null, bus = null, attack = 0.005, pan = 0 } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const s = ctx.currentTime + t;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, s);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, s + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, s);
    g.gain.linearRampToValueAtTime(vol, s + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, s + dur);
    let node = o.connect(g);
    if (pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      node = node.connect(p);
    }
    node.connect(bus || this.sfxBus);
    o.start(s);
    o.stop(s + dur + 0.05);
  }

  gun(kind) {
    if (!this.ctx) return;
    const v = (x) => x * (0.9 + Math.random() * 0.2);
    switch (kind) {
      case 'pistol':
        this.noiseHit({ dur: 0.16, vol: v(0.55), freq: 3200, freqEnd: 600 });
        this.tone({ dur: 0.1, vol: 0.35, freq: 180, freqEnd: 60 });
        this.noiseHit({ t: 0.02, dur: 0.35, vol: 0.08, freq: 900, freqEnd: 200 });
        break;
      case 'smg':
        this.noiseHit({ dur: 0.1, vol: v(0.42), freq: 4000, freqEnd: 900 });
        this.tone({ dur: 0.07, vol: 0.25, freq: 160, freqEnd: 70 });
        break;
      case 'rifle':
        this.noiseHit({ dur: 0.15, vol: v(0.55), freq: 3000, freqEnd: 500 });
        this.tone({ dur: 0.12, vol: 0.4, freq: 140, freqEnd: 45 });
        this.noiseHit({ t: 0.03, dur: 0.4, vol: 0.07, freq: 700, freqEnd: 150 });
        break;
      case 'dmr':
        // heavy, sharp crack with a long rolling tail
        this.noiseHit({ dur: 0.2, vol: v(0.75), freq: 3600, freqEnd: 450 });
        this.tone({ dur: 0.16, vol: 0.5, freq: 120, freqEnd: 38 });
        this.noiseHit({ t: 0.04, dur: 0.8, vol: 0.1, freq: 600, freqEnd: 110 });
        break;
      case 'lmg':
        this.noiseHit({ dur: 0.17, vol: v(0.6), freq: 2400, freqEnd: 400 });
        this.tone({ dur: 0.15, vol: 0.5, freq: 120, freqEnd: 40 });
        break;
      case 'shotgun':
        this.noiseHit({ dur: 0.35, vol: v(0.8), freq: 2200, freqEnd: 250 });
        this.tone({ dur: 0.25, vol: 0.6, freq: 110, freqEnd: 35 });
        this.noiseHit({ t: 0.05, dur: 0.6, vol: 0.12, freq: 600, freqEnd: 120 });
        // pump
        this.noiseHit({ t: 0.42, dur: 0.06, vol: 0.18, type: 'bandpass', freq: 1800, q: 3 });
        this.noiseHit({ t: 0.55, dur: 0.06, vol: 0.2, type: 'bandpass', freq: 1300, q: 3 });
        break;
      case 'plasma':
        this.tone({ dur: 0.35, vol: 0.28, type: 'sawtooth', freq: 1400, freqEnd: 120 });
        this.tone({ dur: 0.3, vol: 0.2, type: 'square', freq: 700, freqEnd: 90 });
        this.noiseHit({ dur: 0.2, vol: 0.15, type: 'highpass', freq: 3000 });
        break;
      default:
        break;
    }
  }

  emptyClick() {
    this.noiseHit({ dur: 0.03, vol: 0.2, type: 'bandpass', freq: 2500, q: 4 });
  }

  reload(dur = 2, empty = false) {
    // mag release, mag out, new mag seated
    this.noiseHit({ t: 0.1, dur: 0.06, vol: 0.2, type: 'bandpass', freq: 1500, q: 3 });
    this.noiseHit({ t: dur * 0.3, dur: 0.12, vol: 0.12, type: 'bandpass', freq: 700, q: 2 });
    this.noiseHit({ t: dur * 0.72, dur: 0.07, vol: 0.28, type: 'bandpass', freq: 1700, q: 3 });
    this.tone({ t: dur * 0.72, dur: 0.05, vol: 0.08, type: 'square', freq: 900 });
    if (empty) {
      // bolt / slide release: a sharp metallic slam
      this.noiseHit({ t: dur * 0.88, dur: 0.09, vol: 0.38, type: 'bandpass', freq: 2600, q: 5 });
      this.tone({ t: dur * 0.88, dur: 0.08, vol: 0.12, type: 'triangle', freq: 1400, freqEnd: 900 });
    }
  }

  // one shotgun shell pushed into the tube
  shellIn() {
    this.noiseHit({ dur: 0.07, vol: 0.25, type: 'bandpass', freq: 1300, q: 3 });
    this.tone({ t: 0.03, dur: 0.05, vol: 0.08, type: 'square', freq: 620, freqEnd: 420 });
  }

  weaponSwitch() {
    this.noiseHit({ dur: 0.12, vol: 0.12, type: 'bandpass', freq: 1200, q: 2 });
  }

  swish() {
    this.noiseHit({ dur: 0.18, vol: 0.18, type: 'bandpass', freq: 600, freqEnd: 2500, q: 1.5 });
  }

  meleeHit() {
    this.tone({ dur: 0.12, vol: 0.4, freq: 120, freqEnd: 50 });
    this.noiseHit({ dur: 0.1, vol: 0.3, freq: 900 });
  }

  hit(head, killed) {
    // squelch + a crisp tick so hits read clearly
    this.noiseHit({ dur: 0.08, vol: 0.18, type: 'bandpass', freq: head ? 1800 : 700, q: 2 });
    this.tone({ dur: 0.04, vol: head ? 0.12 : 0.07, type: 'square', freq: head ? 2400 : 1600 });
    if (killed && head) this.noiseHit({ t: 0.02, dur: 0.25, vol: 0.3, freq: 1200, freqEnd: 200 });
  }

  explosion(plasma) {
    if (plasma) {
      this.tone({ dur: 0.5, vol: 0.4, type: 'sawtooth', freq: 300, freqEnd: 40 });
      this.noiseHit({ dur: 0.5, vol: 0.35, freq: 4000, freqEnd: 300 });
    } else {
      this.tone({ dur: 1.2, vol: 0.7, freq: 70, freqEnd: 25 });
      this.noiseHit({ dur: 1.4, vol: 0.6, freq: 1800, freqEnd: 80 });
    }
  }

  zombieGroan(dist, pan, type) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now < (this.groanCooldown || 0)) return;
    this.groanCooldown = now + 0.35;
    const ctx = this.ctx;
    const s = now;
    const dur = 0.7 + Math.random() * 0.9;
    const vol = 0.22 / (1 + dist * 0.12);
    const base = (type === 'brute' ? 55 : type === 'walker' ? 85 : 115) + Math.random() * 40;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(base, s);
    o.frequency.linearRampToValueAtTime(base * (0.75 + Math.random() * 0.2), s + dur);
    const vib = ctx.createOscillator();
    vib.frequency.value = 5 + Math.random() * 4;
    const vibA = ctx.createGain();
    vibA.gain.value = base * 0.06;
    vib.connect(vibA).connect(o.frequency);
    // two vocal formants make it sound throaty
    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.value = 450 + Math.random() * 200;
    f1.Q.value = 5;
    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.value = 900 + Math.random() * 300;
    f2.Q.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, s);
    g.gain.linearRampToValueAtTime(vol, s + 0.12);
    g.gain.setValueAtTime(vol, s + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0008, s + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(f1).connect(g);
    o.connect(f2).connect(g);
    g.connect(p).connect(this.sfxBus);
    o.start(s); vib.start(s);
    o.stop(s + dur + 0.05); vib.stop(s + dur + 0.05);
    // breathy rasp
    this.noiseHit({ dur, vol: vol * 0.35, type: 'bandpass', freq: 1200, q: 1.5, pan });
  }

  zombieSwipe() {
    this.noiseHit({ dur: 0.2, vol: 0.2, type: 'bandpass', freq: 500, freqEnd: 1800, q: 1.2 });
  }

  playerHurt() {
    this.tone({ dur: 0.25, vol: 0.45, freq: 90, freqEnd: 40 });
    this.noiseHit({ dur: 0.15, vol: 0.3, freq: 1000, freqEnd: 300 });
    this.tone({ dur: 0.5, vol: 0.06, type: 'sine', freq: 3800, freqEnd: 3600 }); // ear ring
  }

  death() {
    this.tone({ dur: 2.5, vol: 0.4, type: 'sawtooth', freq: 220, freqEnd: 40, bus: this.musicBus });
    this.tone({ dur: 2.5, vol: 0.3, type: 'sawtooth', freq: 233, freqEnd: 42, bus: this.musicBus });
  }

  buy() {
    this.tone({ dur: 0.12, vol: 0.18, type: 'triangle', freq: 880 });
    this.tone({ t: 0.08, dur: 0.2, vol: 0.18, type: 'triangle', freq: 1320 });
    this.noiseHit({ dur: 0.08, vol: 0.12, type: 'highpass', freq: 5000 });
  }

  deny() {
    this.tone({ dur: 0.18, vol: 0.2, type: 'square', freq: 140 });
    this.tone({ t: 0.12, dur: 0.18, vol: 0.2, type: 'square', freq: 110 });
  }

  perk() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone({ t: i * 0.08, dur: 0.5, vol: 0.12, type: 'triangle', freq: f, bus: this.musicBus }));
  }

  boxOpen() {
    this.noiseHit({ dur: 0.4, vol: 0.2, type: 'bandpass', freq: 400, q: 2 });
    [392, 466, 554, 659].forEach((f, i) => this.tone({ t: 0.1 + i * 0.12, dur: 0.6, vol: 0.08, type: 'sine', freq: f, bus: this.musicBus }));
  }

  tick() {
    this.tone({ dur: 0.03, vol: 0.05, type: 'square', freq: 1800 + Math.random() * 400 });
  }

  boxReveal() {
    this.tone({ dur: 0.6, vol: 0.15, type: 'triangle', freq: 784 });
    this.tone({ t: 0.05, dur: 0.6, vol: 0.12, type: 'triangle', freq: 1175 });
  }

  pickup() {
    this.noiseHit({ dur: 0.15, vol: 0.2, type: 'bandpass', freq: 1500, q: 2 });
    this.tone({ dur: 0.1, vol: 0.1, type: 'triangle', freq: 1000 });
  }

  // --- base: barricades and gates -----------------------------------------
  boardBreak(vol = 1) {
    // splintering crack + a dull wooden knock
    this.noiseHit({ dur: 0.16, vol: 0.45 * vol, type: 'bandpass', freq: 1300 + Math.random() * 500, freqEnd: 500, q: 1.4 });
    this.noiseHit({ t: 0.02, dur: 0.3, vol: 0.25 * vol, type: 'lowpass', freq: 600, q: 0.8 });
    this.tone({ dur: 0.14, vol: 0.18 * vol, type: 'triangle', freq: 150 + Math.random() * 40, freqEnd: 90 });
  }

  boardFix() {
    // board slapped into place, then two hammer blows
    this.noiseHit({ dur: 0.08, vol: 0.25, type: 'bandpass', freq: 900, q: 1.5 });
    for (const t of [0.12, 0.26]) {
      this.tone({ t, dur: 0.07, vol: 0.2, type: 'square', freq: 2200, freqEnd: 900 });
      this.noiseHit({ t, dur: 0.06, vol: 0.2, type: 'highpass', freq: 2500 });
    }
  }

  gateOpen() {
    // chain rattle, creaking hinges, heavy thud
    for (let i = 0; i < 6; i++) this.noiseHit({ t: i * 0.05, dur: 0.06, vol: 0.12, type: 'bandpass', freq: 3000 + Math.random() * 2000, q: 4 });
    this.tone({ t: 0.25, dur: 0.9, vol: 0.06, type: 'sawtooth', freq: 180, freqEnd: 120 });
    this.tone({ t: 0.3, dur: 0.8, vol: 0.05, type: 'sawtooth', freq: 260, freqEnd: 330 });
    this.noiseHit({ t: 1.15, dur: 0.5, vol: 0.35, type: 'lowpass', freq: 220 });
  }

  // limb torn off
  gore() {
    this.noiseHit({ dur: 0.25, vol: 0.35, type: 'lowpass', freq: 700, freqEnd: 200, q: 1.5 });
    this.noiseHit({ t: 0.03, dur: 0.12, vol: 0.2, type: 'bandpass', freq: 1800, q: 2 });
  }

  powerupSpawn() {
    this.tone({ dur: 0.5, vol: 0.12, type: 'sine', freq: 600, freqEnd: 1200 });
  }

  powerup() {
    [660, 880, 1320].forEach((f, i) => this.tone({ t: i * 0.07, dur: 0.35, vol: 0.15, type: 'triangle', freq: f }));
    this.tone({ dur: 0.9, vol: 0.12, type: 'sawtooth', freq: 110, bus: this.musicBus });
  }

  // --- round music (original, synthesized) ----------------------------------
  drum(t, vol = 0.55) {
    this.tone({ t, dur: 0.45, vol, type: 'sine', freq: 110, freqEnd: 38, bus: this.musicBus });
    this.noiseHit({ t, dur: 0.12, vol: vol * 0.35, freq: 500, freqEnd: 120, bus: this.musicBus });
  }

  // brass-like note: two detuned saws with a slow attack
  horn(t, freq, dur, vol = 0.085) {
    for (const d of [0.996, 1.004]) this.tone({ t, dur, vol, type: 'sawtooth', freq: freq * d, attack: 0.08, bus: this.musicBus });
    this.tone({ t, dur, vol: vol * 0.7, type: 'triangle', freq: freq / 2, attack: 0.1, bus: this.musicBus });
  }

  // War drums, then a falling-and-climbing horn call. Every fifth round adds
  // a deep choir-like swell.
  roundStart(n = 1) {
    [0, 0.42, 0.63, 0.84, 1.26, 1.68].forEach((t, i) => this.drum(t, i % 3 === 0 ? 0.6 : 0.35));
    const d = 146.83;
    [[0.84, 1, 0.5], [1.32, 1.189, 0.4], [1.68, 1.122, 0.4], [2.1, 0.749, 0.55], [2.62, 1, 1.9]]
      .forEach(([t, k, dur]) => this.horn(t, d * k, dur));
    this.noiseHit({ t: 2.6, dur: 1.8, vol: 0.12, freq: 350, freqEnd: 60, bus: this.musicBus });
    if (n % 5 === 0) {
      [73.4, 87.3, 110, 155.6].forEach((f) => this.tone({ t: 2.6, dur: 3.5, vol: 0.11, type: 'sawtooth', freq: f, attack: 1.1, bus: this.musicBus }));
      this.drum(3.1, 0.6);
      this.drum(3.6, 0.6);
    }
  }

  // A calmer phrase that resolves upward: you made it.
  roundEnd() {
    [[0, 146.8], [0.35, 174.6], [0.7, 220], [1.05, 293.7]].forEach(([t, f]) => this.horn(t, f, 0.7, 0.05));
    [146.8, 185, 220, 293.7].forEach((f) => this.tone({ t: 1.5, dur: 2.6, vol: 0.07, type: 'triangle', freq: f, attack: 0.3, bus: this.musicBus }));
    this.drum(1.5, 0.4);
  }

  // --- the dead, close by -----------------------------------------------------
  zombieStep(dist, pan, type, crawler) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now < (this.stepCooldown || 0)) return;
    this.stepCooldown = now + 0.06;
    const brute = type === 'brute';
    const vol = (brute ? 0.75 : 0.42) / (1 + dist * 0.25);
    if (crawler) {
      this.noiseHit({ dur: 0.28, vol: vol * 0.8, type: 'bandpass', freq: 600, freqEnd: 300, q: 1, pan });
      return;
    }
    this.noiseHit({ dur: 0.11, vol, type: 'lowpass', freq: 500 + Math.random() * 350, pan });
    if (brute) this.tone({ dur: 0.2, vol: vol * 0.9, freq: 70, freqEnd: 34, pan });
    else if (Math.random() < 0.4) this.noiseHit({ t: 0.08, dur: 0.18, vol: vol * 0.5, type: 'bandpass', freq: 1600, q: 0.8, pan }); // dragged foot
  }

  // A sharp hiss and snarl right at your back.
  behindWarning(pan = 0) {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime;
    if (now < (this.behindCooldown || 0)) return false;
    this.behindCooldown = now + 3.5;
    this.noiseHit({ dur: 0.45, vol: 0.4, type: 'bandpass', freq: 700, freqEnd: 2600, q: 2.2, pan });
    this.tone({ t: 0.1, dur: 0.55, vol: 0.22, type: 'sawtooth', freq: 75, freqEnd: 135, pan });
    this.tone({ t: 0.1, dur: 0.55, vol: 0.12, type: 'square', freq: 113, freqEnd: 196, pan });
    return true;
  }

  // --- the forge ----------------------------------------------------------------
  forgeStrike() {
    [1180, 1870, 2730, 3910].forEach((f, i) => this.tone({ dur: 0.5 - i * 0.08, vol: 0.14 - i * 0.025, type: 'sine', freq: f }));
    this.noiseHit({ dur: 0.07, vol: 0.35, type: 'highpass', freq: 2000 });
    this.tone({ dur: 0.18, vol: 0.4, freq: 130, freqEnd: 60 });
  }

  forgeDone() {
    this.noiseHit({ dur: 0.9, vol: 0.2, type: 'bandpass', freq: 5000, freqEnd: 1200, q: 1.5 }); // quench
    [392, 494, 587, 784, 988].forEach((f, i) => this.tone({ t: 0.15 + i * 0.07, dur: 0.9, vol: 0.12, type: 'triangle', freq: f }));
  }

  // distant sounds of the night, panned somewhere around you
  howl() {
    const pan = Math.random() * 1.6 - 0.8;
    const base = 260 + Math.random() * 120;
    this.tone({ dur: 1.1, vol: 0.035, type: 'triangle', freq: base, freqEnd: base * 1.55, attack: 0.35, bus: this.ambBus, pan });
    this.tone({ t: 0.9, dur: 1.7, vol: 0.04, type: 'triangle', freq: base * 1.5, freqEnd: base * 0.8, attack: 0.2, bus: this.ambBus, pan });
  }
  // Called every frame: drone intensity + heartbeat when health is low.
  setDanger(level, lowHealth) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.droneGain.gain.setTargetAtTime(level * 0.06, t, 0.8);
    if (lowHealth && t >= this.nextBeat) {
      this.nextBeat = t + 0.85;
      this.tone({ dur: 0.12, vol: 0.5, freq: 60, freqEnd: 40, bus: this.musicBus });
      this.tone({ t: 0.18, dur: 0.12, vol: 0.35, freq: 55, freqEnd: 38, bus: this.musicBus });
    }
  }
}
