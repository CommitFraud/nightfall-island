// Procedural audio â€” no sound files needed. Everything is synthesized
// with the Web Audio API: wind, birds (day) / crickets (night), footsteps
// that vary by surface, jump/land thuds, and a coin pickup chime.

// Every gun's report is built from the same layers, so the differences are
// what the ear uses to tell guns apart:
//   crack [from Hz, to Hz, s, level]  muzzle blast / supersonic snap (wide bandpass)
//   body  [from Hz, to Hz, s, level]  the weight of the blast (lowpass sweep)
//   thump [Hz, s, level]              the punch in the chest (sine, pitch falls)
//   ring  [Hz, to Hz, s, level, wave] metal resonance or a projectile's whistle
//   tail  [Hz, s, level]              the air carrying the shot away
//   echo  [[delay s, level], ...]     slap-back off trees and hills, outdoors only
//   mech  [[t, Hz, s, level, Q], ...] the action cycling, heard only at the gun
// Automatic guns keep to one mech click and short tails: they fire ten times a
// second, so every layer is paid for on every round.
import { renderGunBank } from './gun_bank.js';

const GUN_REPORTS = {
  // 9 mm service pistol: a quick, mid-bright pop, little weight, a slide that
  // snaps back and forward, and a brass case tinkling down a moment later.
  pistol: { crack: [4200, 1500, 0.028, 0.46], body: [2400, 260, 0.09, 0.28], thump: [180, 0.07, 0.26],
    tail: [900, 0.26, 0.07], echo: [[0.16, 0.035]],
    mech: [[0.035, 2900, 0.025, 0.06, 5], [0.052, 1900, 0.02, 0.045, 4], [0.32, 5200, 0.04, 0.025, 14]] },
  // .50 hand cannon: a deep bark with a steel frame that rings after it,
  // a heavier, slower slide and a fat case hitting the ground.
  marshal: { crack: [3300, 800, 0.05, 0.6], body: [1500, 160, 0.17, 0.42], thump: [128, 0.13, 0.5],
    ring: [2150, 1980, 0.18, 0.035, 'triangle'], tail: [700, 0.48, 0.1], echo: [[0.2, 0.06]],
    mech: [[0.05, 2100, 0.035, 0.08, 4], [0.078, 1300, 0.03, 0.07, 3], [0.4, 4300, 0.05, 0.03, 12]] },
  // Open-bolt SMG: small papery cracks, and the low clack of the bolt slamming
  // home is what makes a burst chatter rather than buzz.
  smg: { crack: [5600, 2200, 0.018, 0.34], body: [2800, 420, 0.055, 0.2], thump: [230, 0.04, 0.16],
    tail: [1100, 0.14, 0.05], echo: [[0.12, 0.02]], mech: [[0.012, 1150, 0.03, 0.07, 2.5]] },
  // Flechette PDW: the thinnest, brightest crack of the lot, and the darts
  // leave a falling whistle - a zip, not a bang.
  courier: { crack: [7200, 3600, 0.014, 0.3], crackQ: 1.6, body: [3400, 700, 0.04, 0.14], thump: [260, 0.03, 0.1],
    ring: [5400, 2400, 0.06, 0.03, 'triangle'], tail: [1500, 0.11, 0.045], echo: [[0.1, 0.015]],
    mech: [[0.01, 3300, 0.015, 0.05, 6]] },
  // 12-gauge pump: a wide, low boom with the longest body, rolling off the
  // hills, then the pump racked back (dull) and slammed home (bright) in time
  // with the viewmodel (weapons.js racks it 0.38-0.6 s after the shot).
  shotgun: { crack: [2600, 500, 0.06, 0.62], body: [1100, 90, 0.32, 0.55], thump: [88, 0.24, 0.62],
    tail: [620, 0.75, 0.13], echo: [[0.28, 0.08]],
    mech: [[0.42, 1500, 0.07, 0.15, 2.5], [0.55, 2200, 0.06, 0.17, 3]] },
  // Short-barrel breaching shotgun: less weight, much more blast - a harsher,
  // brighter bang that dies sooner, and a shorter, snappier pump.
  breach: { crack: [3400, 700, 0.045, 0.66], body: [1600, 140, 0.22, 0.5], thump: [104, 0.17, 0.52],
    tail: [800, 0.45, 0.11], echo: [[0.22, 0.06]],
    mech: [[0.41, 1750, 0.05, 0.14, 3], [0.52, 2600, 0.045, 0.16, 3.5]] },
  // 5.56 assault rifle: a sharp supersonic snap over a mid body, one bolt
  // carrier clack per round, a medium tail that carries.
  rifle: { crack: [6400, 2000, 0.022, 0.5], body: [2600, 300, 0.11, 0.3], thump: [150, 0.08, 0.34],
    tail: [850, 0.38, 0.08], echo: [[0.2, 0.045]], mech: [[0.03, 1800, 0.03, 0.07, 3]] },
  // .30 patrol carbine: rounder and lower than the rifle, and the gas system
  // leaves a short steel ping - the carbine's signature.
  sentinel: { crack: [5000, 1400, 0.03, 0.5], body: [2000, 220, 0.13, 0.34], thump: [140, 0.1, 0.38],
    ring: [1650, 1600, 0.14, 0.03, 'triangle'], tail: [800, 0.42, 0.085], echo: [[0.22, 0.05]],
    mech: [[0.04, 2300, 0.03, 0.08, 4]] },
  // 7.62 marksman rifle: a hard crack over a heavy boom and a long tail, and a
  // big bolt that clacks lower than the rifle's.
  dmr: { crack: [6800, 1300, 0.032, 0.6], body: [1700, 170, 0.18, 0.44], thump: [118, 0.14, 0.48],
    tail: [720, 0.6, 0.1], echo: [[0.26, 0.07]], mech: [[0.045, 1500, 0.04, 0.1, 3]] },
  // Bolt-action precision rifle: the loudest snap, a deep thump, thunder
  // rolling back twice off the island, then the bolt worked by hand.
  surveyor: { crack: [7600, 1100, 0.04, 0.68], body: [1400, 120, 0.22, 0.48], thump: [100, 0.18, 0.55],
    tail: [640, 0.85, 0.12], echo: [[0.34, 0.08], [0.72, 0.035]],
    mech: [[0.5, 1300, 0.05, 0.11, 3], [0.66, 2000, 0.045, 0.13, 4]] },
  // Belt-fed LMG: chunky low-mid rounds, a heavy bolt and the links of the
  // belt rattling through the feed tray.
  lmg: { crack: [4300, 1000, 0.03, 0.5], body: [1500, 180, 0.13, 0.42], thump: [108, 0.11, 0.45],
    tail: [700, 0.42, 0.09], echo: [[0.22, 0.05]],
    mech: [[0.015, 950, 0.035, 0.08, 2.5], [0.04, 4200, 0.02, 0.04, 7]] },
  // A planted turret: braced, so the crack arrives with almost no punch, and
  // the receiver housing clangs on every round - a machine, not a person.
  sentry: { crack: [6000, 2600, 0.016, 0.34], body: [2600, 500, 0.06, 0.2], thump: [200, 0.05, 0.16],
    ring: [880, 620, 0.09, 0.05, 'square'], tail: [1300, 0.15, 0.05], echo: [[0.12, 0.02]] }
};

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

    // --- rain: rain gets its own noise loop. Reusing the shared 2 s buffer
    // made the same hiss come back every two seconds, and a slow filter
    // sweep on top of that read as a woosh - a hand over a microphone, not
    // weather. An 11.3 s loop with its density drifting along the length
    // never repeats a stretch the ear can catch, and the level modulation
    // lives in the drop patter below instead of in a filter.
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    const rainLen = Math.floor(ctx.sampleRate * 11.3);
    this.rainNoise = ctx.createBuffer(1, rainLen, ctx.sampleRate);
    const rainData = this.rainNoise.getChannelData(0);
    for (let i = 0; i < rainLen; i++) {
      // Waves on the order of seconds, incommensurate with the loop length:
      // patches of harder and softer rain inside the sheet. Anything faster
      // than about a hertz and the bed starts buzzing instead of falling.
      const s = i / ctx.sampleRate;
      const band = 0.62 + 0.38 * Math.abs(Math.sin(s * 1.9) + 0.4 * Math.sin(s * 0.83));
      rainData[i] = (Math.random() * 2 - 1) * Math.min(1, band);
    }
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = this.rainNoise;
    rainSrc.loop = true;
    this.rainCut = ctx.createBiquadFilter();
    this.rainCut.type = 'highpass';
    this.rainCut.frequency.value = 900;
    this.rainTop = ctx.createBiquadFilter();
    this.rainTop.type = 'lowpass';
    this.rainTop.frequency.value = 6500;
    rainSrc.connect(this.rainCut).connect(this.rainTop).connect(this.rainGain).connect(this.ambBus);
    rainSrc.start();

    // Distant roar: the same bed played at half speed, from another point in
    // the loop, under a low cut-off - the body of a downpour over the whole
    // island, which only a heavy squall brings up.
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = this.rainNoise;
    roarSrc.loop = true;
    roarSrc.playbackRate.value = 0.5;
    const roarLp = ctx.createBiquadFilter();
    roarLp.type = 'lowpass';
    roarLp.frequency.value = 380;
    this.rainLow = ctx.createGain();
    this.rainLow.gain.value = 0;
    roarSrc.connect(roarLp).connect(this.rainLow).connect(this.ambBus);
    roarSrc.start(0, 4.1);

    // Close patter: thousands of tiny drop strikes baked into a 9.7 s loop
    // (not a multiple of the bed's 11.3 s), so the dense fizz of near rain
    // costs one buffer source instead of a node per drop. The discrete hits
    // in drop() ride on top as the nearest, loudest drops.
    const patLen = Math.floor(ctx.sampleRate * 9.7);
    const patter = ctx.createBuffer(1, patLen, ctx.sampleRate);
    const pd = patter.getChannelData(0);
    for (let n = Math.floor(9.7 * 700); n > 0; n--) {
      const at = Math.floor(Math.random() * patLen);
      const a = Math.pow(Math.random(), 2.2) * (Math.random() < 0.5 ? 1 : -1);
      const decay = 20 + Math.random() * 140; // samples: a tick or a small splat
      for (let k = 0, end = Math.min(patLen - at, decay * 5); k < end; k++) {
        pd[at + k] += a * Math.exp(-k / decay) * (Math.random() * 2 - 1);
      }
    }
    const patSrc = ctx.createBufferSource();
    patSrc.buffer = patter;
    patSrc.loop = true;
    this.rainPatF = ctx.createBiquadFilter();
    this.rainPatF.type = 'bandpass';
    this.rainPatF.frequency.value = 2600;
    this.rainPatF.Q.value = 0.6;
    this.rainPat = ctx.createGain();
    this.rainPat.gain.value = 0;
    patSrc.connect(this.rainPatF).connect(this.rainPat).connect(this.ambBus);
    patSrc.start();

    // Guns get their own bus with a peak limiter, so stacked rounds and their
    // tails never clip the mix but a single shot keeps its full punch.
    const comp = new DynamicsCompressorNode(ctx, { threshold: -4, knee: 2, ratio: 20, attack: 0.001, release: 0.12 });
    this.gunBus = ctx.createGain();
    this.gunBus.connect(comp).connect(this.sfxBus);
    this.gunBank = {};
    renderGunBank((kind, entry) => { this.gunBank[kind] = entry; })
      .catch((e) => console.warn('Gun sound bank failed, using live synthesis:', e));

    this.ctx = ctx; // set only after everything initialized cleanly
  }

  setDay(day) {
    this.day = day;
    if (this.ctx && this.windGain) this.windGain.gain.value = 0.16 + 0.12 * day;
  }

  // Rain level, straight from World.rain. Ramped because the world damps it
  // too: a squall should swell in, not switch on.
  // shelter: World.shelter, 1 under a roof slab (already damped by the world).
  setRain(level, shelter = 0) {
    this.rainL = level;
    this.rainShelter = shelter;
    if (!this.ctx || !this.rainGain) return;
    const now = this.ctx.currentTime;
    const wet = level > 0.02;
    // Half the old sheet level: at 0.44 the wash sat over every other
    // ambience track, and the drop patter below - not the wash - is what has
    // to carry the sense of rain. Under a roof the sheet is outside the walls.
    const target = wet ? (0.07 + 0.15 * level) * (1 - 0.4 * shelter) : 0;
    this.rainGain.gain.cancelScheduledValues(now);
    this.rainGain.gain.linearRampToValueAtTime(target, now + 0.15);
    // heavier rain loses more of the top end (the classic wash)
    this.rainCut.frequency.setTargetAtTime(700 + 1400 * (1 - level), now, 0.2);
    // a roof between you and the rain takes the top off everything
    this.rainTop?.frequency.setTargetAtTime(6500 - 5000 * shelter, now, 0.2);
    this.rainLow?.gain.setTargetAtTime(wet ? 0.13 * level ** 1.5 * (1 + 0.6 * shelter) : 0, now, 0.3);
    // outdoors the patter is bright strikes all around; indoors it is the
    // roof drumming overhead, lower and closer
    this.rainPat?.gain.setTargetAtTime(wet ? (0.05 + 0.2 * level) * (1 - 0.25 * shelter) : 0, now, 0.2);
    this.rainPatF?.frequency.setTargetAtTime(2600 - 1900 * shelter, now, 0.2);
  }

  // Called every frame; schedules sparse ambient chirps.
  ambience(dt) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const rain = this.rainL || 0;
    if (this.day > 0.4 && now >= this.nextBird && rain < 0.3) {
      this.bird();
      this.nextBird = now + 2 + Math.random() * 6;
    }
    if (this.day < 0.3 && now >= (this.nextHowl || 0)) {
      if (this.nextHowl) this.howl();
      this.nextHowl = now + 14 + Math.random() * 22;
    }
    if (this.day < 0.3 && now >= this.nextCricket && rain < 0.4) {
      this.cricket();
      this.nextCricket = now + 0.3 + Math.random() * 1.2;
    }
    // The drops: the loop is only the bed, and these short hits are the shapes
    // the ear reads as rain landing on the ground. Two layers - a bright tick
    // off hard stuff, a duller thud into soil and leaves - landing on no
    // regular beat, and denser the harder it falls.
    if (rain > 0.06 && now >= (this.nextDrop || 0)) {
      this.drop();
      this.nextDrop = now + 0.03 + Math.random() * (0.26 - 0.22 * rain);
    }
  }

  // One near raindrop: mostly a tight bandpass tick off something hard, some
  // duller thuds into soil and leaves, and now and then a drop into a puddle -
  // a resonant noise chirp rising in pitch, the bubble's "plink". Under a roof
  // the near drops are the roof itself being drummed, with the odd drip.
  drop() {
    const r = this.rainL;
    const pan = Math.random() * 1.6 - 0.8;
    const roll = Math.random();
    if (this.rainShelter > 0.5 && roll < 0.85) {
      this.noiseHit({ dur: 0.03 + Math.random() * 0.05, vol: 0.03 + 0.07 * r, type: 'lowpass',
        freq: 250 + Math.random() * 350, q: 2, pan, bus: this.ambBus });
      return;
    }
    if (roll > 0.82 || this.rainShelter > 0.5) {
      const f = 1300 + Math.random() * 1900;
      this.noiseHit({ dur: 0.05 + Math.random() * 0.05, vol: 0.05 + 0.05 * r, type: 'bandpass',
        freq: f, freqEnd: f * 1.9, q: 14, pan, bus: this.ambBus });
      return;
    }
    if (roll < 0.58) {
      this.noiseHit({
        dur: 0.02 + Math.random() * 0.05,
        vol: 0.04 + 0.09 * r,
        type: 'bandpass',
        freq: 1200 + Math.random() * 3400,
        freqEnd: 700 + Math.random() * 1500,
        q: 2.5 + Math.random() * 2.5,
        pan,
        bus: this.ambBus
      });
    } else {
      this.noiseHit({
        dur: 0.06 + Math.random() * 0.09,
        vol: 0.03 + 0.06 * r,
        type: 'lowpass',
        freq: 380 + Math.random() * 420,
        q: 1.4,
        pan,
        bus: this.ambBus
      });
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

  lowpass(freq) {
    return new BiquadFilterNode(this.ctx, { type: 'lowpass', frequency: freq });
  }

  // forged: the upgraded gun keeps its voice but is pitched down, punches
  // harder, carries further and gets a sub-bass drop under the thump.
  gun(kind, { distance = 0, pan = 0, covered = false, forged = false } = {}) {
    if (!this.ctx) return;
    const gain = (0.94 + Math.random() * 0.12) / (1 + distance * 0.11);
    const bank = this.gunBank?.[kind];
    if (bank) {
      // The rendered report (js/gun_bank.js): one buffer, round-robin through
      // its variations. Forged plays it slower: lower, longer, heavier.
      const ctx = this.ctx;
      const rate = (forged ? 0.88 : 1) * (0.985 + Math.random() * 0.03);
      const play = (buf, vol) => {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = rate;
        const g = ctx.createGain();
        g.gain.value = vol;
        let node = src.connect(g);
        if (distance > 3) node = node.connect(this.lowpass(16000 / (1 + distance * 0.05)));
        if (pan) node = node.connect(new StereoPannerNode(ctx, { pan }));
        node.connect(this.gunBus);
        src.start();
      };
      const set = covered ? bank.indoor : bank.outdoor;
      bank.next = (bank.next + 1) % set.length;
      play(set[bank.next], bank.vol * gain * (forged ? 1.12 : 1));
      if (bank.mech && distance < 3) play(bank.mech, 0.5);
      return;
    }
    // Live synthesis: used until the bank has rendered (and by the node tests).
    const air = 1 / (1 + distance * 0.016); // distance eats the top end first
    const low = forged ? 0.86 : 1;
    const heft = forged ? 1.25 : 1;
    if (kind === 'plasma') {
      // Not a gunshot: an ionised crackle, two detuned saws diving together
      // (the beating is the "wub"), and the discharge thump underneath.
      this.noiseHit({ dur: 0.18, vol: 0.16 * gain, type: 'bandpass', freq: 3600 * air, freqEnd: 900, q: 3, pan });
      this.tone({ dur: 0.34 * heft, vol: 0.2 * gain, type: 'sawtooth', freq: 1440 * low, freqEnd: 110, pan });
      this.tone({ dur: 0.3 * heft, vol: 0.1 * gain, type: 'square', freq: 1475 * low, freqEnd: 150, pan });
      this.tone({ dur: 0.22, vol: 0.28 * gain * heft, freq: 160 * low, freqEnd: 48, pan });
      return;
    }
    const p = GUN_REPORTS[kind] ?? GUN_REPORTS.pistol;
    const j = 0.96 + Math.random() * 0.08; // no two rounds quite alike
    const [c0, c1, cd, cv] = p.crack;
    this.noiseHit({ dur: cd, vol: cv * gain, type: 'bandpass', freq: c0 * air, freqEnd: c1 * air, q: p.crackQ ?? 0.8, pan });
    const [b0, b1, bd, bv] = p.body;
    this.noiseHit({ t: 0.003, dur: bd * heft, vol: bv * gain, freq: b0 * air * low * j, freqEnd: b1 * low, pan });
    const [tf, td, tv] = p.thump;
    this.tone({ dur: td * heft, vol: tv * gain * (forged ? 1.1 : 1), freq: tf * low * j, freqEnd: tf * low * 0.4, attack: 0.003, pan });
    if (forged) this.tone({ t: 0.012, dur: td * 1.8, vol: tv * gain * 0.3, freq: tf * 0.5, freqEnd: tf * 0.22, attack: 0.004, pan });
    if (p.ring) {
      const [rf, re, rd, rv, wave] = p.ring;
      this.tone({ t: 0.004, dur: rd, vol: rv * gain, type: wave, freq: rf * low, freqEnd: re * low, pan });
    }
    const [lf, ld, lv] = p.tail;
    if (covered) {
      // indoors: a bright early reflection, then a short boxy room ring
      this.noiseHit({ t: 0.012, dur: ld * 0.55 * heft, vol: lv * gain * 1.7, type: 'bandpass',
        freq: lf * 1.8, freqEnd: lf * 0.4, q: 0.9, pan: pan * 0.5 });
    } else {
      this.noiseHit({ t: 0.05, dur: ld * heft, vol: lv * gain, freq: lf * air, freqEnd: 120, pan: pan * 0.76 });
      for (const [delay, level] of p.echo) {
        this.noiseHit({ t: delay, dur: ld * 0.7 * heft, vol: level * gain, freq: lf * 0.6 * air, freqEnd: 110, pan: -pan * 0.4 });
      }
    }
    if (distance < 3 && p.mech) {
      for (const [t, f, d, v, q] of p.mech) this.noiseHit({ t, dur: d, vol: v, type: 'bandpass', freq: f, q, pan });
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

  // A windup. The light blade hisses high and short; an iron bar moves slower
  // and lower, which is all the difference a player needs to know what they
  // are holding without looking at the HUD.
  swish(id = null) {
    const heavy = id === 'crowbar' ? 1 : id === 'machete' ? 0.6 : 0;
    this.noiseHit({
      dur: 0.18 + heavy * 0.14,
      vol: 0.18 + heavy * 0.06,
      type: 'bandpass',
      freq: 600 - heavy * 260,
      freqEnd: 2500 - heavy * 1100,
      q: 1.5
    });
  }

  meleeHit(id = null) {
    // A knife is a quick bite, a crowbar is a heavy crack that carries.
    const heavy = id === 'crowbar' ? 1 : id === 'machete' ? 0.55 : id === 'knife' ? 0.15 : 0.5;
    this.tone({ dur: 0.12 + heavy * 0.08, vol: 0.3 + heavy * 0.16, freq: 120, freqEnd: 50 });
    this.noiseHit({ dur: 0.1, vol: 0.24 + heavy * 0.14, freq: 900 + heavy * 500 });
  }

  // --- the grenade pouch -----------------------------------------------------
  // Throwing: cloth across the shoulder, then the item's own signature. A
  // frag ticks out its fuse, a bottle rings and shatters, a canister hisses.
  throwOut() {
    this.noiseHit({ dur: 0.14, vol: 0.16, type: 'bandpass', freq: 500, freqEnd: 1500, q: 1.4 });
    this.tone({ t: 0.05, dur: 0.12, vol: 0.05, type: 'sine', freq: 300, freqEnd: 180 });
  }

  grenadeOut() {
    // a heavier object leaving the hand: a duller shove of air
    this.noiseHit({ dur: 0.2, vol: 0.18, type: 'bandpass', freq: 420, freqEnd: 1100, q: 1.2 });
  }

  bounce() {
    // the tin-can clink of a body skipping off hard ground
    this.noiseHit({ dur: 0.05, vol: 0.2, type: 'bandpass', freq: 2100, q: 4 });
    this.tone({ dur: 0.09, vol: 0.1, type: 'triangle', freq: 640, freqEnd: 430 });
  }

  fuseBurn() {
    // short, sputtering: the burn is audible for a second and a half, so a
    // thrown frag can be timed by sound
    for (let i = 0; i < 7; i++) {
      this.noiseHit({ t: i * 0.2 + Math.random() * 0.08, dur: 0.05 + Math.random() * 0.05,
        vol: 0.07 + Math.random() * 0.05, type: 'bandpass', freq: 2600 + Math.random() * 2200, q: 3 });
    }
    this.tone({ dur: 1.5, vol: 0.05, type: 'sawtooth', freq: 190, freqEnd: 90 });
  }

  glassBreak() {
    // the bottle going: one bright crack, then the shards ticking apart
    this.noiseHit({ dur: 0.09, vol: 0.3, type: 'bandpass', freq: 3400, freqEnd: 1400, q: 2.4 });
    for (let i = 0; i < 5; i++) {
      this.noiseHit({ t: 0.03 + i * 0.035 + Math.random() * 0.03, dur: 0.03, vol: 0.09,
        type: 'bandpass', freq: 4200 + Math.random() * 3200, q: 6 });
    }
    this.tone({ t: 0.02, dur: 0.22, vol: 0.12, type: 'square', freq: 240, freqEnd: 120 });
  }

  gasHiss() {
    // the classic hiss: high noise, held, with the pressure easing off
    this.noiseHit({ dur: 2.6, vol: 0.16, type: 'highpass', freq: 3200 });
    this.tone({ dur: 2.2, vol: 0.08, type: 'sawtooth', freq: 700, freqEnd: 260 });
  }

  fireBurn() {
    // a molotov settling in: low crackle that keeps its own pace
    for (let i = 0; i < 6; i++) {
      this.noiseHit({ t: i * 0.5 + Math.random() * 0.3, dur: 0.07, vol: 0.1,
        type: 'bandpass', freq: 1200 + Math.random() * 900, q: 2 });
    }
  }

  knifeIssue() {
    // the belt-rack tell that the knife is out: a short draw and a click
    this.noiseHit({ dur: 0.1, vol: 0.2, type: 'bandpass', freq: 900, freqEnd: 2600, q: 2 });
    this.tone({ t: 0.08, dur: 0.05, vol: 0.16, type: 'triangle', freq: 1700 });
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
    // A hound's voice is a snarl: a low roll with the teeth showing through.
    // A spider has no voice at all - it rasps, dry and high, which is what
    // gives one away when it is running under your feet in the dark.
    if (type === 'hound' || type === 'spider') {
      const vol = 0.26 / (1 + dist * 0.12);
      if (type === 'spider') {
        this.noiseHit({ dur: 0.5, vol: vol * 0.9, type: 'bandpass', freq: 3200, freqEnd: 1500, q: 2.5, pan });
        this.noiseHit({ t: 0.12, dur: 0.3, vol: vol * 0.5, type: 'highpass', freq: 5200, pan });
      } else {
        this.tone({ dur: 0.55, vol, type: 'sawtooth', freq: 95, freqEnd: 165, pan });
        this.tone({ t: 0.12, dur: 0.45, vol: vol * 0.5, type: 'square', freq: 140, freqEnd: 90, pan });
        this.noiseHit({ dur: 0.4, vol: vol * 0.5, type: 'bandpass', freq: 900, freqEnd: 420, q: 1.6, pan });
      }
      return;
    }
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

  // The wind-up cue for a critter: the same "something is about to hit you"
  // job zombieSwipe does for a person, but voiced by jaws or chelicerae.
  critterWindup(type) {
    if (type === 'hound') {
      this.noiseHit({ dur: 0.22, vol: 0.24, type: 'bandpass', freq: 900, freqEnd: 2400, q: 1.8 });
      this.tone({ dur: 0.18, vol: 0.2, type: 'sawtooth', freq: 120, freqEnd: 210 });
    } else {
      for (let i = 0; i < 3; i++) {
        this.noiseHit({ t: i * 0.05, dur: 0.05, vol: 0.16, type: 'bandpass', freq: 2800 + i * 600, q: 1.4 });
      }
    }
  }

  // The sting that plays once when a new species first turns up in a run
  // (see spawnZombie in game.js). Short and dry, so it reads as an announcement
  // rather than as one of the round horns.
  critterArrival(type) {
    if (!this.ctx) return;
    if (type === 'hound') {
      this.tone({ dur: 0.35, vol: 0.16, type: 'sawtooth', freq: 110, freqEnd: 220 });
      this.tone({ t: 0.22, dur: 0.4, vol: 0.12, type: 'square', freq: 146, freqEnd: 92 });
      this.noiseHit({ t: 0.1, dur: 0.3, vol: 0.1, type: 'bandpass', freq: 1200, freqEnd: 500, q: 1.5 });
    } else {
      for (let i = 0; i < 6; i++) {
        this.noiseHit({ t: i * 0.07, dur: 0.05, vol: 0.1, type: 'bandpass',
          freq: 2200 + i * 420, q: 1.6 });
      }
      this.tone({ t: 0.3, dur: 0.5, vol: 0.07, type: 'triangle', freq: 320, freqEnd: 240 });
    }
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
    // A zombie wrenching a board off: nails squeal and the wood strains,
    // it splinters free with a crack, then clatters to the ground.
    const v = vol;
    const j = () => 0.85 + Math.random() * 0.3;
    // strain: resonant wood groan + nail squeal
    this.noiseHit({ dur: 0.28, vol: 0.22 * v, type: 'bandpass', freq: 380 * j(), freqEnd: 520, q: 7 });
    this.tone({ t: 0.02, dur: 0.2, vol: 0.05 * v, type: 'sawtooth', freq: 1100 * j(), freqEnd: 1700, attack: 0.04 });
    this.tone({ t: 0.04, dur: 0.16, vol: 0.035 * v, type: 'square', freq: 1650 * j(), freqEnd: 2300, attack: 0.03 });
    // the rip: a main crack plus a spray of splinters
    const r = 0.2 + Math.random() * 0.05;
    this.noiseHit({ t: r, dur: 0.22, vol: 0.55 * v, type: 'bandpass', freq: 1500 * j(), freqEnd: 420, q: 1.2 });
    this.noiseHit({ t: r, dur: 0.05, vol: 0.4 * v, type: 'highpass', freq: 3200 });
    for (let i = 0; i < 5; i++) {
      this.noiseHit({ t: r + 0.02 + i * (0.018 + Math.random() * 0.02), dur: 0.035, vol: (0.22 - i * 0.03) * v,
        type: 'bandpass', freq: 2200 + Math.random() * 2600, q: 3 });
    }
    this.tone({ t: r, dur: 0.16, vol: 0.2 * v, type: 'triangle', freq: 160 * j(), freqEnd: 85 });
    // clatter: hits the ground and bounces twice, each knock quieter
    const g = r + 0.32 + Math.random() * 0.08;
    [[0, 1], [0.11, 0.55], [0.19, 0.3]].forEach(([dt, k]) => {
      this.tone({ t: g + dt, dur: 0.09, vol: 0.22 * k * v, type: 'triangle', freq: (210 + Math.random() * 60) * (1 + dt), freqEnd: 120 });
      this.noiseHit({ t: g + dt, dur: 0.12, vol: 0.28 * k * v, type: 'lowpass', freq: 900, q: 1 });
    });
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
    // A spider's eight legs land as a scatter of dry clicks on litter, not as
    // a footfall; a hound lands on a pad and scratches with the nails. Both
    // have to read as "small animal moving under you" at a glance.
    if (type === 'spider') {
      const vol = 0.34 / (1 + dist * 0.3);
      for (let i = 0; i < 4; i++) {
        this.noiseHit({ t: i * 0.035 + Math.random() * 0.02, dur: 0.04, vol: vol * (0.5 + Math.random() * 0.5),
          type: 'bandpass', freq: 2400 + Math.random() * 1600, q: 1.2, pan });
      }
      return;
    }
    if (type === 'hound') {
      const vol = 0.52 / (1 + dist * 0.25);
      this.noiseHit({ dur: 0.07, vol, type: 'lowpass', freq: 320 + Math.random() * 170, pan });
      this.noiseHit({ t: 0.05, dur: 0.05, vol: vol * 0.45, type: 'bandpass', freq: 1500, q: 1, pan });
      return;
    }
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
  finalSurge() {
    [0, 0.3, 0.6].forEach((t) => this.drum(t, 0.52));
    this.horn(0.65, 92.5, 1.1, 0.063);
    this.noiseHit({ t: 0.6, dur: 0.8, vol: 0.1, freq: 420, freqEnd: 115, bus: this.musicBus });
  }

  setDanger(level, health) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.droneGain.gain.setTargetAtTime(level * 0.12, t, 0.6);
    if (this.ctx.state !== 'running') return;
    if (health > 0 && health <= 0.38 && t >= this.nextBeat) {
      const urgency = Math.min(1, (0.38 - health) / 0.28);
      this.nextBeat = t + 0.88 - urgency * 0.37;
      this.tone({ dur: 0.14, vol: 0.27 + urgency * 0.24, freq: 78, freqEnd: 43, bus: this.sfxBus });
      this.tone({ t: 0.14, dur: 0.12, vol: 0.22 + urgency * 0.12, freq: 70, freqEnd: 40, bus: this.sfxBus });
      if (health < 0.16) this.noiseHit({ dur: 0.22, vol: 0.095, freq: 460, freqEnd: 210, bus: this.sfxBus });
    } else if (level >= 0.62 && health > 0.38 && t >= (this.nextPressure || 0)) {
      this.nextPressure = t + 2.4 - level;
      this.drum(0, 0.11 + level * 0.14);
    }
  }
}
