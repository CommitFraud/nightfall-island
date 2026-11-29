// Progression and replay: a saved profile (lifetime stats and records),
// starting loadouts unlocked by playing, and a seeded daily challenge.
// Everything is stored in this browser's localStorage.
import { mulberry32 } from './noise.js';

const KEY = 'nightfall.profile.v1';

export const LOADOUTS = {
  survivor: { name: 'Survivor', desc: 'Sidearm · 500 points', weapons: [], points: 500 },
  scavenger: {
    name: 'Scavenger', desc: 'Sidearm · 1500 points', weapons: [], points: 1500,
    need: 'Reach round 5', stat: 'bestRound', goal: 5
  },
  raider: {
    name: 'Raider', desc: 'Sidearm + Vandal SMG · 500 points', weapons: ['smg'], points: 500,
    need: '150 total kills', stat: 'kills', goal: 150
  },
  breacher: {
    name: 'Breacher', desc: 'Sidearm + Brute 12 · 500 points', weapons: ['shotgun'], points: 500,
    need: 'Rebuild 50 boards', stat: 'boards', goal: 50
  },
  marksman: {
    name: 'Marksman', desc: 'Sidearm + Longbow DMR · 500 points', weapons: ['dmr'], points: 500,
    need: '100 headshot kills', stat: 'headshots', goal: 100
  },
  veteran: {
    name: 'Veteran', desc: 'Warden AR + Iron Hide · 500 points', weapons: ['rifle'], points: 500, perk: 'ironhide',
    need: 'Reach round 10', stat: 'bestRound', goal: 10
  }
};

export const DAILY_MODS = [
  { id: 'night', name: 'Long Night', desc: 'It stays midnight. Points ×1.25.' },
  { id: 'sprint', name: 'Restless Dead', desc: 'Zombies run from round 1.' },
  { id: 'head', name: 'Headhunter', desc: 'Body shots do half damage. Headshot kills +50.' },
  { id: 'horde', name: 'Iron Horde', desc: 'Zombies have 40% more health. Points ×2.' },
  { id: 'walls', name: 'Thin Walls', desc: 'Every window starts with only 2 boards.' }
];

const blank = () => ({
  games: 0, kills: 0, headshots: 0, boards: 0, limbs: 0,
  bestRound: 0, bestPoints: 0, bestKills: 0, bestAccuracy: 0,
  live: null, // the run in progress, so unlocks count the moment you earn them
  loadout: 'survivor', daily: { date: '', round: 0, points: 0, tries: 0 }
});

function load() {
  let p = blank();
  try {
    p = { ...p, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    // credit the best round saved by earlier versions
    p.bestRound = Math.max(p.bestRound, Number(localStorage.getItem('nightfall.best') || 0));
  } catch { /* storage unavailable or corrupt: start fresh */ }
  // a run cut short (tab closed or reloaded) still counts toward unlocks
  if (p.live) {
    p.bestRound = Math.max(p.bestRound, p.live.round);
    p.kills += p.live.kills;
    p.headshots += p.live.headshots;
    p.boards += p.live.boards;
    p.live = null;
  }
  return p;
}

export class Profile {
  constructor() {
    this.data = load();
    this.fresh = []; // loadouts unlocked during the current run
    this.save();
    if (!this.unlocked(this.data.loadout)) this.data.loadout = 'survivor';
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* ignore */ }
  }

  // Saved total plus whatever the current run has added so far.
  value(stat) {
    const live = this.data.live;
    if (!live) return this.data[stat];
    return stat === 'bestRound' ? Math.max(this.data.bestRound, live.round) : this.data[stat] + (live[stat] || 0);
  }

  unlocked(id) {
    const L = LOADOUTS[id];
    return !!L && (!L.need || this.value(L.stat) >= L.goal);
  }

  unlockedIds() {
    return Object.keys(LOADOUTS).filter((id) => this.unlocked(id));
  }

  // Called during play. Returns names of loadouts that just unlocked.
  track(run) {
    const live = { round: run.round, kills: run.kills, headshots: run.headshots, boards: run.boards };
    if (JSON.stringify(live) === JSON.stringify(this.data.live)) return [];
    const before = this.unlockedIds();
    this.data.live = live;
    this.save();
    const names = this.unlockedIds().filter((id) => !before.includes(id)).map((id) => LOADOUTS[id].name);
    this.fresh.push(...names);
    return names;
  }

  select(id) {
    if (!this.unlocked(id)) return false;
    this.data.loadout = id;
    this.save();
    return true;
  }

  // Fold a finished run into the profile. Returns which records were beaten
  // and which loadouts this run unlocked.
  record(run) {
    const d = this.data;
    const before = this.unlockedIds();
    d.live = null; // folded into the totals below
    const records = {};
    d.games++;
    d.kills += run.kills;
    d.headshots += run.headshots;
    d.boards += run.boards;
    d.limbs += run.limbs;
    const beat = (key, value) => {
      if (value > d[key]) { d[key] = value; records[key] = true; }
    };
    beat('bestRound', run.round);
    beat('bestPoints', run.earned);
    beat('bestKills', run.kills);
    if (run.shots >= 50) beat('bestAccuracy', run.accuracy);
    if (run.mode === 'daily') {
      const today = dailyInfo().date;
      if (d.daily.date !== today) d.daily = { date: today, round: 0, points: 0, tries: 0 };
      d.daily.tries++;
      if (run.round > d.daily.round || (run.round === d.daily.round && run.earned > d.daily.points)) {
        d.daily.round = run.round;
        d.daily.points = run.earned;
        records.daily = true;
      }
    }
    const now = this.unlockedIds().filter((id) => !before.includes(id)).map((id) => LOADOUTS[id].name);
    const unlocked = [...new Set([...this.fresh, ...now])];
    this.fresh = [];
    this.save();
    return { records, unlocked };
  }
}

// Today's challenge: date string, numeric seed and modifier.
export function dailyInfo(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  let h = 2166136261;
  for (const ch of date) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const seed = h >>> 0;
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 864e5);
  return { date, seed, mod: DAILY_MODS[day % DAILY_MODS.length] };
}

// Independent random stream for one purpose (so, e.g., opening the Fortune
// Crate doesn't change which zombies come next).
export function stream(seed, salt) {
  return mulberry32((seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0);
}
