// Sound cues for gameplay events. The director (game.js) and co-op emit what
// happened; this table decides what it sounds like. To give a new event a
// sound, add a row here - the code that raises the event does not change.
//
// Not everything is here on purpose: sounds that follow an object around
// (gun reports, zombie groans and steps, grenade bounces, boards breaking)
// are playback with a position and stay direct calls in their modules, and
// setDanger is continuous music state set every frame, not an event.

export const AUDIO_CUES = {
  'loadout:unlocked': (a) => a.powerup?.(),
  'round:start': (a, e) => a.roundStart?.(e.round),
  'round:end': (a) => a.roundEnd?.(),
  'round:surge': (a) => a.finalSurge?.(),
  'critter:arrived': (a, e) => a.critterArrival?.(e.type),
  'enemy:hit': (a, e) => a.hit?.(e.part === 'head', e.killed),
  'melee:landed': (a, e) => a.meleeHit?.(e.weaponId),
  'player:hurt': (a) => a.playerHurt?.(),
  'player:died': (a) => a.death?.(),
  'player:downed': (a) => a.death?.(),
  'player:grabbed': (a) => a.zombieSwipe?.(),
  'purchase:denied': (a) => a.deny?.(),
  'purchase': (a) => a.buy?.(),
  'powerup:spawned': (a) => a.powerupSpawn?.(),
  'powerup:taken': (a, e) => { a.powerup?.(); if (e.type === 'nuke') a.explosion?.(false); },
  'ammo:refilled': (a) => a.pickup?.(),
  'box:opened': (a) => a.boxOpen?.(),
  'box:tick': (a) => a.tick?.(),
  'box:revealed': (a) => a.boxReveal?.(),
  'box:taken': (a) => a.pickup?.(),
  'forge:strike': (a) => a.forgeStrike?.(),
  'forge:done': (a) => a.forgeDone?.(),
  'perk:bought': (a) => a.perk?.(),
  'knife:issued': (a) => a.knifeIssue?.()
};

// Subscribe every cue; returns a function that unsubscribes them all.
export function wireAudioCues(events, audio) {
  const offs = Object.entries(AUDIO_CUES).map(([type, cue]) => events.on(type, (e = {}) => cue(audio, e)));
  return () => offs.forEach((off) => off());
}
