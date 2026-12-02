// Gun sound bank. Every report is synthesised once, offline, when audio starts:
// a few variations per gun, outdoors and indoors, each with real convolution
// reverb baked in. A shot in the game is then one buffer playing, so a gun can
// afford a far richer sound than live synthesis could build ten times a second.
import { mulberry32 } from './noise.js';

const SR = 32000; // gunshots carry little above 14 kHz; halves the bank's memory
const VARIANTS = 3;

// Layers (levels are relative; every render is normalised, `vol` sets loudness):
//   snap   [highpass Hz, decay s, level]       the first millisecond: crack / pressure
//   blast  [from Hz, to Hz, sweep s, decay s, level]  the boom, lowpassed noise
//   kick   [from Hz, to Hz, pitch s, decay s, level]  the punch, a falling sine
//   body   [[Hz, Q, level, decay s], ...]      receiver / barrel resonances
//   ring   [Hz, decay s, level]                steel ringing (inharmonic modes)
//   sweeps [[wave, from Hz, to Hz, s, level]]  whistles and energy dives
//   drive  saturation on snap+blast+kick: higher is harsher and denser
//   wet    reverb send; out = outdoor reverb [decay s, [[echo s, level], ...]]
//   mech   [[t s, Hz, level, 'click'|'clack'|'tink'], ...] the action, own gun only
export const GUN_SPECS = {
  // 9 mm pistol: tight, mid-bright pop, quick snappy slide, brass tink.
  pistol: { vol: 0.6, snap: [2500, 0.002, 0.9], blast: [9000, 1200, 0.05, 0.035, 0.9],
    kick: [190, 60, 0.05, 0.05, 0.9], body: [[1350, 3, 0.5, 0.04], [3100, 4, 0.3, 0.025]],
    drive: 2.2, wet: 0.35, out: [0.5, [[0.14, 0.25], [0.31, 0.12]]],
    mech: [[0.03, 2600, 0.5, 'click'], [0.055, 1800, 0.45, 'click'], [0.3, 5200, 0.35, 'tink']] },
  // .50 hand cannon: a big, low bark, the steel frame ringing, a heavy slide.
  marshal: { vol: 0.75, snap: [1800, 0.003, 1], blast: [7000, 700, 0.08, 0.06, 1.1],
    kick: [150, 45, 0.08, 0.09, 1.2], body: [[900, 2.5, 0.6, 0.07], [2200, 5, 0.3, 0.05]],
    ring: [2150, 0.12, 0.12], drive: 3, wet: 0.45, out: [0.8, [[0.18, 0.35], [0.4, 0.15]]],
    mech: [[0.05, 2000, 0.6, 'clack'], [0.085, 1300, 0.5, 'clack'], [0.42, 4300, 0.35, 'tink']] },
  // Open-bolt SMG: small bright cracks, the low bolt clack makes bursts chatter.
  smg: { vol: 0.5, snap: [3500, 0.0015, 0.8], blast: [10000, 2200, 0.03, 0.02, 0.8],
    kick: [240, 90, 0.03, 0.03, 0.55], body: [[1800, 3, 0.5, 0.025], [4200, 4, 0.3, 0.015]],
    drive: 2, wet: 0.25, out: [0.4, [[0.12, 0.15]]], mech: [[0.012, 1100, 0.55, 'clack']] },
  // Flechette PDW: the thinnest, brightest crack, and the darts whistle away.
  courier: { vol: 0.45, snap: [5000, 0.001, 0.9], blast: [12000, 3500, 0.02, 0.014, 0.6],
    kick: [280, 120, 0.02, 0.02, 0.35], body: [[3600, 5, 0.4, 0.02]],
    sweeps: [['triangle', 6200, 2600, 0.07, 0.18]], drive: 1.6, wet: 0.22, out: [0.35, [[0.1, 0.1]]],
    mech: [[0.01, 3300, 0.4, 'click']] },
  // 12-gauge pump: the widest, lowest boom, a long roll off the hills, and the
  // pump racked in time with the viewmodel (0.38-0.6 s, see weapons.js).
  shotgun: { vol: 0.85, snap: [1500, 0.004, 1], blast: [5000, 300, 0.12, 0.11, 1.4],
    kick: [120, 38, 0.12, 0.16, 1.6], body: [[520, 1.5, 0.7, 0.12], [1400, 2.5, 0.4, 0.08]],
    drive: 3.5, wet: 0.55, out: [1.1, [[0.26, 0.4], [0.55, 0.2]]],
    mech: [[0.42, 1400, 0.8, 'clack'], [0.55, 2200, 0.9, 'clack']] },
  // Short-barrel breacher: less weight, much more blast - the harshest bang.
  breach: { vol: 0.8, snap: [2200, 0.003, 1.1], blast: [7500, 500, 0.08, 0.08, 1.4],
    kick: [140, 45, 0.09, 0.11, 1.3], body: [[800, 2, 0.7, 0.08], [2500, 3, 0.5, 0.05]],
    drive: 4.5, wet: 0.45, out: [0.8, [[0.22, 0.3]]],
    mech: [[0.41, 1700, 0.8, 'clack'], [0.52, 2600, 0.9, 'clack']] },
  // 5.56 assault rifle: supersonic snap, mid body, bolt carrier clack.
  rifle: { vol: 0.65, snap: [4000, 0.0015, 1.1], blast: [11000, 1500, 0.05, 0.04, 1],
    kick: [170, 55, 0.05, 0.06, 1], body: [[1100, 2.5, 0.5, 0.045], [2800, 4, 0.35, 0.03]],
    drive: 2.6, wet: 0.38, out: [0.7, [[0.2, 0.3], [0.45, 0.12]]], mech: [[0.03, 1800, 0.5, 'clack']] },
  // .30 carbine: rounder and lower than the rifle, with a steel gas-system ping.
  sentinel: { vol: 0.65, snap: [3200, 0.002, 1], blast: [9000, 1100, 0.06, 0.05, 1],
    kick: [155, 50, 0.06, 0.07, 1.05], body: [[950, 2.5, 0.55, 0.05], [2300, 4, 0.3, 0.035]],
    ring: [1650, 0.1, 0.1], drive: 2.6, wet: 0.4, out: [0.75, [[0.22, 0.3], [0.5, 0.12]]],
    mech: [[0.04, 2300, 0.55, 'clack']] },
  // 7.62 marksman: hard crack over a heavy boom, long tail, big bolt.
  dmr: { vol: 0.75, snap: [3800, 0.002, 1.2], blast: [10000, 900, 0.07, 0.065, 1.2],
    kick: [135, 42, 0.08, 0.1, 1.3], body: [[750, 2, 0.6, 0.07], [2000, 3, 0.35, 0.05]],
    drive: 3, wet: 0.5, out: [1, [[0.26, 0.38], [0.6, 0.18]]], mech: [[0.045, 1500, 0.6, 'clack']] },
  // Bolt-action precision rifle: the loudest snap, deep thump, thunder rolling
  // back three times, then the bolt worked by hand.
  surveyor: { vol: 0.85, snap: [4500, 0.0025, 1.4], blast: [12000, 800, 0.09, 0.08, 1.3],
    kick: [115, 36, 0.1, 0.13, 1.5], body: [[620, 1.8, 0.6, 0.09], [1800, 3, 0.35, 0.06]],
    drive: 3.2, wet: 0.6, out: [1.4, [[0.34, 0.45], [0.72, 0.25], [1.1, 0.1]]],
    mech: [[0.5, 1300, 0.7, 'clack'], [0.66, 2000, 0.8, 'clack']] },
  // Belt-fed LMG: chunky low-mid rounds, heavy bolt, belt links rattling.
  lmg: { vol: 0.7, snap: [2800, 0.002, 1], blast: [8000, 900, 0.06, 0.055, 1.2],
    kick: [125, 42, 0.07, 0.09, 1.35], body: [[700, 2, 0.65, 0.06], [1700, 3, 0.4, 0.04]],
    drive: 3.2, wet: 0.4, out: [0.7, [[0.22, 0.3]]],
    mech: [[0.015, 950, 0.6, 'clack'], [0.04, 4200, 0.3, 'click']] },
  // Plasma: no powder at all - an ionised crackle, detuned saws diving
  // together, a discharge thump, all in a big space.
  plasma: { vol: 0.6, snap: [3000, 0.002, 0.5], blast: [6000, 400, 0.2, 0.12, 0.5],
    kick: [170, 45, 0.18, 0.14, 1], body: [[3600, 6, 0.4, 0.12]],
    sweeps: [['sawtooth', 1440, 110, 0.34, 0.5], ['square', 1475, 150, 0.3, 0.25], ['sine', 3800, 900, 0.2, 0.2]],
    drive: 1.8, wet: 0.5, out: [0.9, [[0.25, 0.25]]] },
  // Planted turret: dry machine crack, no shoulder behind it, housing clang.
  sentry: { vol: 0.45, snap: [4200, 0.0012, 0.9], blast: [10000, 2600, 0.03, 0.02, 0.7],
    kick: [210, 80, 0.03, 0.03, 0.4], body: [[2600, 4, 0.4, 0.02]], ring: [880, 0.07, 0.2],
    drive: 2, wet: 0.3, out: [0.45, [[0.12, 0.12]]] }
};

const INDOOR = [0.16, [[0.006, 0.5], [0.013, 0.35], [0.021, 0.25]]];

// Stereo reverb impulse: diffuse decaying noise, discrete slap-back echoes,
// and air absorption (the later the sound, the darker it gets).
function impulse(rand, [decay, echoes], pre) {
  const last = Math.max(0, ...echoes.map((e) => e[0]));
  const len = Math.ceil((pre + decay * 3 + last + 0.1) * SR);
  const ir = new AudioBuffer({ numberOfChannels: 2, length: len, sampleRate: SR });
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let y = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      let x = 0;
      if (t >= pre) x = (rand() * 2 - 1) * Math.exp(-(t - pre) / decay) * Math.min(1, (t - pre) / 0.008);
      for (const [et, el] of echoes) {
        const e = t - et * (c ? 1.04 : 0.97); // each ear hears the hill a touch apart
        if (e >= 0 && e < 0.06) x += (rand() * 2 - 1) * el * Math.exp(-e / 0.012);
      }
      y += (0.04 + 0.6 * Math.exp(-t / (decay * 1.2))) * (x - y);
      d[i] = y;
    }
  }
  return ir;
}

function envGain(oc, t, peak, attack, decay) {
  const g = oc.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.setTargetAtTime(0, t + attack, decay);
  return g;
}

function noiseSrc(oc, buf, rand, t = 0) {
  const s = oc.createBufferSource();
  s.buffer = buf;
  s.start(t, rand() * buf.duration * 0.5);
  return s;
}

function filter(oc, type, freq, q = 0.7) {
  const f = oc.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function osc(oc, type, f0, f1, t, dur) {
  const o = oc.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  o.start(t);
  o.stop(t + dur * 4 + 0.05);
  return o;
}

function normalise(buf) {
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    for (const v of buf.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
  }
  if (peak > 0) for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] /= peak;
  }
  return buf;
}

// One shot: everything but the action, through saturation and reverb.
async function renderShot(s, room, rand) {
  const ir = impulse(rand, room, room === INDOOR ? 0.002 : 0.018);
  const len = ir.duration + 0.35;
  const oc = new OfflineAudioContext(2, Math.ceil(len * SR), SR);
  const noise = oc.createBuffer(1, Math.ceil(len * SR), SR);
  noise.getChannelData(0).forEach((_, i, d) => { d[i] = rand() * 2 - 1; });
  const v = 1 + (rand() - 0.5) * 0.06; // this variant's pitch

  const hot = oc.createWaveShaper();
  const k = s.drive;
  hot.curve = Float32Array.from({ length: 1024 }, (_, i) => Math.tanh(k * (i / 511.5 - 1)) / Math.tanh(k));
  hot.oversample = '2x';
  const dry = oc.createGain();
  hot.connect(dry);
  const verb = oc.createConvolver();
  verb.buffer = ir;
  const wet = oc.createGain();
  wet.gain.value = s.wet * (room === INDOOR ? 0.4 : 0.28); // the shot leads, the space follows
  dry.connect(oc.destination);
  dry.connect(verb).connect(wet).connect(oc.destination);

  const [hp, sd, sl] = s.snap;
  noiseSrc(oc, noise, rand).connect(filter(oc, 'highpass', hp)).connect(envGain(oc, 0, sl, 0.0002, sd)).connect(hot);
  const [b0, b1, bs, bd, bl] = s.blast;
  const lp = filter(oc, 'lowpass', b0, 0.9);
  lp.frequency.setValueAtTime(b0, 0);
  lp.frequency.exponentialRampToValueAtTime(b1, bs);
  noiseSrc(oc, noise, rand).connect(lp).connect(envGain(oc, 0, bl, 0.001, bd)).connect(hot);
  const [k0, k1, kp, kd, kl] = s.kick;
  osc(oc, 'sine', k0 * v, k1 * v, 0, kp).connect(envGain(oc, 0, kl, 0.002, kd)).connect(hot);
  for (const [f, q, l, d] of s.body) {
    noiseSrc(oc, noise, rand).connect(filter(oc, 'bandpass', f * v, q)).connect(envGain(oc, 0.001, l, 0.001, d)).connect(dry);
  }
  if (s.ring) {
    const [f, d, l] = s.ring;
    [1, 2.32, 4.25, 6.63].forEach((r, i) => {
      osc(oc, 'sine', f * r, f * r * 0.995, 0, d).connect(envGain(oc, 0.002, l / (i + 1), 0.001, d / (1 + i * 0.6))).connect(dry);
    });
  }
  for (const [type, f0, f1, d, l] of s.sweeps || []) {
    osc(oc, type, f0 * v, f1 * v, 0, d).connect(envGain(oc, 0, l, 0.002, d * 0.5)).connect(dry);
  }
  return normalise(await oc.startRendering());
}

// The action: slide, bolt, pump, belt and brass, as metal clicks with modes.
async function renderMech(mech, rand) {
  const len = Math.max(...mech.map((m) => m[0])) + 0.35;
  const oc = new OfflineAudioContext(1, Math.ceil(len * SR), SR);
  const noise = oc.createBuffer(1, Math.ceil(len * SR), SR);
  noise.getChannelData(0).forEach((_, i, d) => { d[i] = rand() * 2 - 1; });
  const hit = (t, f, l, kind) => {
    const tink = kind === 'tink';
    noiseSrc(oc, noise, rand, t).connect(filter(oc, 'bandpass', f, 5))
      .connect(envGain(oc, t, l, 0.0005, tink ? 0.01 : 0.012)).connect(oc.destination);
    const modes = tink ? [1, 2.76, 5.4] : [1, 1.47, 2.09, 2.56];
    const md = tink ? 0.08 : kind === 'clack' ? 0.03 : 0.018;
    modes.forEach((r, i) => osc(oc, 'sine', f * r, f * r, t, md)
      .connect(envGain(oc, t, (l * 0.3) / (i + 1), 0.0008, md / (1 + i * 0.5))).connect(oc.destination));
    if (kind === 'clack') osc(oc, 'sine', 320, 160, t, 0.03).connect(envGain(oc, t, l * 0.5, 0.001, 0.02)).connect(oc.destination);
  };
  for (const [t, f, l, kind] of mech) {
    hit(t, f, l, kind);
    if (kind === 'tink') hit(t + 0.09, f * 1.03, l * 0.45, kind); // the case bounces
  }
  const buf = await oc.startRendering();
  normalise(buf);
  buf.getChannelData(0).forEach((x, i, d) => { d[i] = x * 0.5; });
  return buf;
}

// Renders the whole bank, handing each gun over as soon as it is ready.
export async function renderGunBank(onReady) {
  const rand = mulberry32(0x9a11e7);
  for (const [kind, spec] of Object.entries(GUN_SPECS)) {
    const outdoor = [], indoor = [];
    for (let i = 0; i < VARIANTS; i++) {
      outdoor.push(await renderShot(spec, spec.out, rand));
      indoor.push(await renderShot(spec, INDOOR, rand));
    }
    const mech = spec.mech ? await renderMech(spec.mech, rand) : null;
    onReady(kind, { outdoor, indoor, mech, vol: spec.vol, next: 0 });
  }
}
