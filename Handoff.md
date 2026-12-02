# Nightfall Island — Handoff

Branch: `graphics-refresh` (v1.13.0) → engine work on `engine-core`.
Written 2026-12-02 from a full read of the code plus scripted play in the
browser (screenshots in `docs/handoff/`).

---

## 1. What the game is

A first-person, round-based zombie survival shooter on a procedurally
generated island. Pure browser: Three.js (bundled in `js/three-module.js`), no
build step, no asset files. Every texture, model and sound is generated in code
at startup. Runs solo offline, LAN co-op through `server.py`, and online rooms
on Render. Also packaged as a Windows MSI, MSIX and an Android wrapper.

| | |
|---|---|
| ![menu](docs/handoff/01-main-menu.jpg) Main menu over the live scene. Today's daily twist is shown. | ![start](docs/handoff/02-round-start.jpg) Round 1: Base Camp, palisade, gate to the next compound, minimap, 60 s round timer. |
| ![roster](docs/handoff/03-enemy-roster.jpg) The roster: walker, hound, spider and brute (spawned for the shot). | ![ads](docs/handoff/04-ads-combat.jpg) Aim-down-sights, hitmarker, kill pop (+100 +10). |
| ![night](docs/handoff/05-night-barricade.jpg) Night: a torch-lit window, zombie tearing the boards (2 left on the Thin Walls daily). | ![ghost](docs/handoff/06-turret-ghost.jpg) Sentry Turret bought (2000) and Q pressed: green placement ghost. |
| ![turret](docs/handoff/07-turret-firing.jpg) Planted turret working, damage numbers, FINAL SURGE timer. | ![frag](docs/handoff/08-frag-throw.jpg) Frag in flight; pouch drops to `[1 frag]`. |
| ![over](docs/handoff/09-game-over.jpg) Run report on death. | |

### Core loop

1. Spawn in **Base Camp** with the P-11 sidearm and 500 points (or a loadout).
2. Each **round** lasts 60 s + 25 s per round. Enemies rise outside the
   palisade, walk to a barricaded window, tear off 5 boards and climb in.
   The last ≤30 s is the **Final Surge** (spawns speed up).
3. A **22 s break** follows: hold *Use* at windows to rebuild boards (+10 each,
   400 cap per round), buy ammo, open gates.
4. Points buy guns (wall racks), ammo, perks, gates to new compounds, the
   Fortune Crate (random gun), the Forge (upgrade), and the Sentry Turret.
5. Standing in one 4 m spot for 45 s brings a fog warning, and from 60 s it hurts.
6. Death shows a run report and folds stats into the saved profile (unlocks).

### Content at a glance (all data tables, see §4)

- **Guns (12)**: pistol, smg, shotgun, rifle, dmr, lmg, plasma (crate only) +
  variants marshal, courier, breach, sentinel, surveyor. **Melee (3)**: knife
  (auto-issued when all ammo is gone), machete, crowbar.
- **Grenades**: 2 frag, 2 molotov, 1 gas per run, never restocked. Key 3 cycles.
- **Gadget**: Sentry Turret (2000). Q places it, left click plants. Mouse only.
- **Enemies**: walker, runner (r5+), brute (r7+), sprinter (r11+), spider
  (r5+, climbs walls), hound (r8+, packs of two, flanks). All six are rows of
  `ENEMIES` in `enemies.js`.
- **Perks**: Iron Hide, Quick Hands, Swift Stride, Hollow Points.
- **Power-ups**: Full Resupply, 2× Points, Death Touch, Shockwave.
- **Compounds**: Camp → Orchard 750, Quarry 1000, Chapel 1250 (r5), Watchtower
  1500 (r8), and 2/3/4-player team doors. The layout is randomised per seed.
- **Meta**: 6 loadouts unlocked by lifetime stats; a daily challenge (seeded mix
  + 1 of 5 rule twists); records in `localStorage` (`nightfall.profile.v1`).

---

## 2. How the code is built (before the engine)

```
index.html ─ launch.js ─ main.js  (bootstrap, input, menus, THE FRAME LOOP)
                           │
   ┌───────────┬───────────┼────────────┬─────────────┬──────────────┐
 World      Player       Game (director)   WeaponSystem   Multiplayer ─ Coop
 terrain,   move, look,  rounds, points,   fire, recoil,  ws client     host-authoritative
 sky, rain, swim,        stations, perks,  ADS, reload,   other players zombies/rounds,
 colliders  lantern      powerups, health  viewmodel                    revive
              │            ├─ Base (palisade, windows, gates, routing, torches)
              │            ├─ Throwables (grenade flight/blast/burn/guide)
              │            ├─ Turrets (buy/ghost/plant/track/shoot)
              │            └─ ZombieManager ── Vermin (spider/hound)
 HUD (DOM + minimap)  AudioEngine (all synthesized)  Effects (particles/tracers)
 Settings (schema → menu)  Profile (unlocks, daily)  layout.js (seeded map graph)
```

- **Frame**: `main.js` used to run one 105-line `frame()` that called every
  manager in a fixed order (input → player → world → game → weapons → net →
  effects → HUD → post → render).
- **Coupling**: managers hold references to each other (`weapons.game`,
  `zombies.base`, `game.coop`, `game.turrets`), and they talk through ad-hoc
  callback slots (`game.onGameOver`, `player.onStep`, `zombies.onSever`) and
  optional calls (`audio.foo?.()`).
- **Map**: `layout.js` `configureMap(seed)` fills module-level arrays
  (`ZONES`, `GATES`, `WINDOWS`, `STATIONS`). It must run before `World` is built.
- **Multiplayer**: `server.py` (stdlib asyncio, its own WebSocket) relays.
  One client is the authority: it runs zombies and rounds and sends a `sim`
  snapshot at 12 Hz. Guests send `hit`/`repair`/`pickup` and get `award` back.
  `PROTOCOL = 11` in `multiplayer.js`.
- **Debug/test hooks**: `window.game` (scene, world, player, director, engine…),
  `game.unpause()`, `game.manual = true` + `game.step(seconds, render)`.
  Add `?seed=N` to the URL for a reproducible island.
- **Tests**: `python tests/run_tests.py` covers 128 seeds of layout and
  gameplay (`game_test.mjs`), critters, controllers, the server, the release
  zip, and a headless-Brave smoke test (`browser_smoke.js`).

### Where things break today (the fragile spots)

1. **Adding a gun** needs entries in 4 places: `WEAPONS`, `RECOIL`,
   `FORGED_NAMES`, `BUILDERS` in gunmodels.js (and optionally `GUN_REPORTS`).
   If you forget `BUILDERS`, buying it crashes. If you forget `FORGED_NAMES`,
   the Forge shows "undefined".
2. **Adding an enemy**: `ENEMY_TYPES` order *is the co-op wire format*.
   Inserting a kind mid-list silently swaps enemy types between players
   on different versions.
3. **One exception in the frame froze the game for good**, because
   `setAnimationLoop` stops when its callback throws.
4. **New features had to edit `main.js`'s frame** and the module that raises
   a callback, so every feature touched the hottest, longest file.

---

## 3. The engine (`js/engine.js`, `events.js`, `registry.js`, `content.js`)

The engine is a thin core that the existing game now runs on. It changes how
modules are wired together, not what they do. Gameplay is unchanged: the
same scripted fight gives the same damage numbers before and after
(357 → 214 → 71 → kill), and every existing test still passes.

| File | What it is |
|---|---|
| `engine.js` | `Engine`: **services** (`provide`/`get`), **systems** run each frame in phase order (`input → simulate → late → present`, then `order`, then registration order), and **fault isolation**: a system that throws is reported once and the rest of the frame still runs. |
| `events.js` | `Events` bus (`on`/`once`/`off`/`emit`). A throwing listener never stops the others. `strict` mode rethrows (tests). |
| `registry.js` | `Registry`: a schema-validated content table. It **adopts the existing table by reference**, so `WEAPONS.smg === content.weapons.get('smg')`, and anything registered later is visible to every old lookup too. |
| `content.js` | Builds registries for weapons, grenades, gadgets, perks, powerups, critters, enemies, loadouts and daily mods. `crossCheck()` enforces the cross-table rules from §2 (model, recoil and forged name per gun; append-only `ENEMY_TYPES`; stations and loadouts naming real content). `loadContent()` runs at boot and throws one readable list. |

### How `main.js` uses it

- `const engine = new Engine()` and `loadContent(STATIONS)` run at boot. All
  managers are provided as services (`engine.get('weapons')`), and
  `window.game.engine` exposes it.
- The old `frame()` is now 27 named systems, in the exact old order:
  - input: `inputDevices, clock`
  - simulate: `player, world, directorInput`, then the 13 director steps
    `director.death, .rounds, .enemies, .bodyPush, .powerups, .knifeIssue,
    .stations, .throwables, .turrets, .base, .repair, .discovery, .hud`, then
    `shadowCasters, viewmodelLighting, touchTrigger, weapons, network, scope,
    effects`
  - present: `hud`, then `render` (`order: 100`, so it is always last)
- The director's steps are methods on `Game` (`stepRounds`, `stepEnemies`, …),
  listed in order in `DIRECTOR_STEPS` (game.js). `main.js` registers each one
  as a system, so a feature can run between two of them, e.g. after
  `director.enemies` and before `director.bodyPush`. `Game.update()` still
  exists and runs the same list, for anything that drives the director alone.
  The order matters: enemies move before the player is pushed out of them,
  the station prompt is picked before a held Use repairs, and the HUD reads last.
- `Game` receives the engine's bus (`new Game({ ..., events })`) and emits
  gameplay facts on it. The old callback slots `game.onGameOver` and
  `game.onGateOpened` are gone; `player.onStep`/`onLand` and `zombies.onSever`
  are thin bridges that emit events.

### Event catalogue

| Event | Payload | Raised by | Listeners today |
|---|---|---|---|
| `round:start` / `round:end` / `round:surge` | `{ round }` | game.js, coop.js (guests) | sound cues |
| `enemy:hit` | `{ enemy, part, killed, damage, weaponId }` | game.js, coop.js (guest's local hit) | sound cues |
| `enemy:killed` | `{ enemy, part, weaponId }` | game.js (solo / co-op authority) | none yet: hook kill feeds, achievements, etc. here |
| `enemy:severed` | `{ enemy, part }` | zombies.js via `onSever` | game.js (limb and crawler stats) |
| `critter:arrived` | `{ type }` | game.js, first spider/hound of a run | sound cues |
| `melee:landed` | `{ weaponId }` | game.js | sound cues |
| `shot:fired` / `shot:hit` | none | game.js (`onShotFired`/`onShotHit`, called by weapons and turrets) | none yet |
| `input:action` | `{ action, source }` (source: `mouse`, `pad`, `touch`, `wheel`) | main.js via `act()` (input_actions.js), after the action ran | none yet: tutorials, input telemetry, replays |
| `player:hurt` | `{ amount, from }` | game.js | sound cues |
| `player:died` / `player:downed` | none | game.js / coop.js | sound cues |
| `player:grabbed` | `{ from }` | game.js | sound cues |
| `player:step` / `player:land` | `{ surface, ratio }` / `{ inWater }` | player.js via main.js | footstep audio |
| `purchase` / `purchase:denied` | `{ cost }` | game.js | sound cues |
| `perk:bought` | `{ id }` | game.js | sound cues |
| `ammo:refilled` | none | game.js (Ammo Cache) | sound cues |
| `box:opened` / `box:tick` / `box:revealed` / `box:taken` | `{ weapon }` on the last two | game.js (Fortune Crate) | sound cues |
| `forge:strike` / `forge:done` | `{ weapon }` on done | game.js | sound cues |
| `powerup:spawned` / `powerup:taken` | `{ type, x, z }` / `{ type }` | game.js | sound cues (Shockwave also plays the blast) |
| `knife:issued` | none | game.js | sound cues |
| `loadout:unlocked` | `{ names }` | game.js | sound cues |
| `gate:opened` | `{ index }` | game.js | main.js → `net.gateOpened` |
| `game:over` | run summary + `{ records, unlocked }` | game.js | main.js → run report screen |
| `engine:systemError` | `{ system, error }` | engine.js | none (console report) |

**Sound cues** live in one table, `AUDIO_CUES` in `js/audio_cues.js`
(event → `AudioEngine` call), wired by `wireAudioCues(events, audio)` in
main.js. To give a new event a sound, add a row there. Sounds tied to a
position or an animation (gun reports, zombie groans and steps, grenade
bounces, boards breaking) are playback, not gameplay facts, so they stay as
direct calls in their own modules. `setDanger` (music intensity) is set every
frame from state, so it stays direct as well.

Listeners run synchronously, at the point of `emit`, so an event raised
where an audio call used to be plays at exactly the same moment.
- The RAF loop, the hidden-tab worker ticker and `game.step()` are untouched
  and now call `engine.step(frame)`.

### Adding a feature (the intended workflow)

```js
// 1. Content: add data, and the boot check tells you what else it needs.
WEAPONS.harpoon = { name: 'Harpoon', damage: 300, mag: 1, reserve: 12, rpm: 40, price: 1800, sound: 'dmr', ... };
//    → "gun "harpoon" has no model builder / no RECOIL row / no FORGED_NAMES entry"

// 2. Behaviour: a system, not an edit to the frame.
engine.addSystem({ name: 'bleedOut', phase: 'simulate', update(f) {
  const game = engine.get('game'); /* ... uses f.dt ... */
} });

// 3. Reactions: listen, don't patch the raiser.
engine.events.on('game:over', (stats) => analytics.send(stats));
```

### Adding an enemy kind

Every kind is one row of `ENEMIES` in `js/enemies.js` (critters are their
`VERMIN` rows, which also carry their body plan). A row holds:

- **Arrival**: `roll`, `first`, `base`, `ramp`, `cap`. From round `first` the
  chance is `min(cap, base + (round - first) * ramp)`. `roll: 'own'` takes a
  fresh draw (brute, spider, hound); `'share'` splits one draw with the other
  shared kinds (sprinter, then runner); `null` is the default kind (walker).
  **The table's key order is part of the daily challenge's seeded mix**, so add
  new rows without reordering existing ones.
- **Stats**: `health` (x the round's zombie health), `speed: [min, max]`
  (`speedSpread` gives max - min exactly when floats would round),
  `damage`, `points` (the kill bonus), and walkers' `speedRamp`.
- **AI**: `reach`, `breachReach`, `hitAt`, `range`, `lunge`, `stagger`,
  `tearEvery`, `climbDur`, `climbHop`, `crawlSpeed`, `grabs`/`grabHitAt`,
  `armoured`. A spawned enemy carries its row as `z.hit`, and zombies.js reads
  these fields instead of checking `z.type`. Crawling overrides (a legless
  zombie's reach, range and climb) stay in zombies.js because they apply to
  every humanoid.
- **Hit volumes**: `head`, `headR`, `bodyA`, `bodyB`, `bodyR`.

Then append the id to the **end** of `ENEMY_TYPES` and give it a body (the
humanoid builder in zombies.js, or a `Vermin` builder). The boot check names
anything missing (no row, no `ENEMY_TYPES` slot, no `tearEvery` for a kind
that uses windows, two default kinds, a grabber with no `grabHitAt`). Gait
animation and sounds still key off the kind's id: that is presentation, not
rules. Bump `PROTOCOL` in `multiplayer.js` whenever the snapshot shape changes.

### Adding a perk or a power-up

Both are rows in game.js, next to their prices and colours.

- **Perk** (`PERKS`): `name`, `price`, `color`, `desc`, and `apply(game)`, which
  runs once when the perk is bought or a loadout grants it. Anything `apply`
  changes must also be put back in `Game.reset()` (today: `maxHealth`,
  `dmgMult`, `player.speedMult`, `player.sprintMult`, `weapons.reloadMult`).
  Optional `reviveMult` speeds up co-op revives. To sell it, add its id to the
  perk list in `layout.js` (changing that list changes every seeded map).
- **Power-up** (`POWERUPS`): `label`, `color`, `weight` (share of drops), and
  either `dur` (a timed effect: `game.timers[id]` counts down and the HUD
  shows a pill, styled by `hudClass`) or `apply(game)` (an instant effect), or
  both. A timed effect's actual rule reads the timer where it applies, e.g.
  `timers.double` in `addPoints`, `timers.insta` in the damage path. Adding a
  row changes the drop mix, so seeded dailies roll different drops.

The boot check refuses a perk without `apply` and a power-up with neither
`dur` nor `apply`.

### Adding an input action

Every one-shot press on any device goes through `ACTIONS` in
`js/input_actions.js` (reload, interact, melee, sidearm, throw, placeTurret,
slot1-3, nextWeapon, prevWeapon). To add one:

1. Add `myAction: ({ game, weapons }) => ...` to `ACTIONS`.
2. Keyboard/mouse: add `myAction: ['Label', 'KeyX']` to `DEFAULT_BINDINGS` in
   keybinds.js (it then shows up in the rebinding menu too).
3. Controller / touch (optional): map a button to it in `PAD_ACTIONS` or
   `TOUCH_ACTIONS` (a touch button also needs its `data-touch` element).

main.js does not change: the keyboard, mouse, wheel, controller and touch
handlers all call `act(action, source)`, which runs the action and emits
`input:action`. Held controls (fire, aim, movement, sprint, crouch, chat) stay
per device in main.js because "held" means something different on each. The
engine test refuses a key binding that is neither an action nor a known held
control, and a controller or touch mapping that names a button or action that
does not exist.

### Adding a station kind

Every kind of thing you press use on is one entry of `STATION_KINDS` in
`js/stations.js`: `gate`, `window`, `weapon`, `perk`, `forge`, `ammo`,
`gadget`, `box`. An entry has:

- `prompt(s)`: the `{ text, cost }` the HUD shows (`cost: null` = no price).
- `interact(s)`: what a press does. Spend with `this.spend(cost)`, which
  emits `purchase` or `purchase:denied`; emit an event for any sound.
- `build(st, g, { shadow, wood, iron, stone })`, `radius`, `mapColor`: the
  model added to the station's group, its collider radius and its radar pip.
  Gates and windows have none because base.js builds them.
- `update(s, dt)` (optional): per-frame animation (the Forge's hammer, the
  crate's lid and gun cycle).

Every function runs with `this` = the Game, as the old methods did, so an
entry can use `this.weapons`, `this.hud`, `this.events` and so on. Then place
it in `layout.js`. The boot check refuses a placed station whose kind has no
entry, and an entry without prompt/interact or without radius/mapColor.
Prices (`BOX_PRICE`, `AMMO_PRICE`, `FORGE_PRICE`) and the crate's `BOX_POOL`
live in stations.js too.

### Guarantees and how they are checked

| Guarantee | Check |
|---|---|
| Frame order and behaviour unchanged | Same damage trace before and after; browser smoke test passes |
| Content tables are consistent | `crossCheck` on 32 seeds, plus negative tests showing it catches a missing model/recoil and a mid-list enemy insert |
| A broken system can't freeze the game | `engine_test.mjs`: the frame continues and the error is reported once |
| Duplicate names and unknown services fail loudly | `engine_test.mjs` |
| Director steps keep their order and run once each | `engine_test.mjs`: the step list, `update()` order, and body-push / knife-issue behaviour |
| No silent event typos | `engine_test.mjs`: every sound cue listens for an event some module emits, and calls a method that exists on `AudioEngine` |
| The enemy table spawns exactly what the old code did | `engine_test.mjs` keeps the old roll and stats code as a reference and compares kind, numbers and random draws on 32,800 rolls (rounds 0-40, with and without the Sprint daily) |
| Perks and power-ups do what they did | `engine_test.mjs`: each perk sets the values the old `if` chain set, every perk is sold somewhere on 32 seeds, each power-up's timer or effect (including a co-op guest's Shockwave), and the HUD pills' exact HTML |
| Every input reaches a real action | `engine_test.mjs`: every key binding is an action or a known held control, every controller and touch mapping names a real button and action, and each action calls the handler it replaced |
| Stations route through the table | `engine_test.mjs`: every kind layout.js places has an entry on 32 seeds, an unknown kind is refused, and prompt / interact / close reach the crate and window entries |

`tests/engine_test.mjs` (184 assertions) runs as part of
`python tests/run_tests.py`.

---

## 4. Next steps: moving the rest onto the engine

The core is in and running. Moving the remaining modules is a set of small,
independently shippable steps, each one guarded by the existing tests:

1. ~~**Systems inside the director.**~~ Done: `Game.update` is 13 steps,
   each an engine system (see §3). Verified with the parity check below.
2. ~~**More events.**~~ Done: the director and co-op emit 30 gameplay events
   (see the catalogue in §3), and their sound cues are listeners in
   `audio_cues.js`. Verified with the parity check, which compared the
   sound-call sequence as well as the game state.
3. ~~**Data-driven enemies.**~~ Done: every kind is one row of `ENEMIES`
   (see "Adding an enemy kind" in §3). `enemyChance`, `enemyStats`, the spawn
   roll, `killBonus` and the AI's per-kind numbers all read it. Verified with
   the parity check at round 17 (all kinds, 60 steps of 2.5 s) and with brutes
   placed by hand (grabs, armoured swings, crawlers).
4. ~~**Stations as content.**~~ Done: each kind is one `STATION_KINDS` entry
   (see "Adding a station kind" in §3), and `buildStations`, `promptFor`,
   `interact`, `updateStations` and the radar look it up. The code moved
   unchanged. Verified with the parity check on a scripted shopping trip
   (every kind refused while poor, then bought: three guns, three perks, ammo
   refills, two forges, a crate cycled and taken, a turret, every gate), which
   matched in state, random draws, sound calls and each station's model.
5. ~~**Input actions.**~~ Done: one `ACTIONS` map for keyboard, mouse,
   wheel, controller and touch (see "Adding an input action" in §3). Verified
   with the parity check, which pressed real keys, the wheel and fake
   controller buttons through the real handlers (buy, slots, reload, sidearm,
   melee, grenade select and throw, turret buy and place) and matched state,
   random draws and sound calls. The browser smoke test also drives the
   controller through it.

6. ~~**Perks and power-ups as data.**~~ Done: each perk's effect is its
   `PERKS` row's `apply`, each power-up's is its `POWERUPS` row's `dur` and/or
   `apply`, and the HUD's timer pills are drawn from the table (see "Adding a
   perk or a power-up" in §3). Verified with the parity check: all four perks
   bought, every power-up taken mid-round, Death Touch kills, a Shockwave,
   200 drop rolls and the reset after game over matched.

A good next candidate in the same style is a listener on `enemy:killed` for
a kill feed. Do changes one at a time, and run `python tests/run_tests.py`
after each.

### Parity check (how to prove a refactor changed nothing)

Serve the old build (`git worktree add ../baseline <old-commit>`) and the new
build on two ports. Then run the same console script on both and compare the
output line by line. The script must:

1. Wait for `window.game.step`, then **wait a fixed 1.5 s** before setting
   `game.manual = true`. Menu frames run in real time until then, and they
   advance particles and sway by however long the page took to load.
2. Replace `Math.random` with a seeded generator **and** reassign
   `game.director.rng = { spawn, box, drop }`. `Game.reset()` keeps its own
   reference to the real `Math.random`, so seeding the global alone leaves
   spawn rolls unseeded.
3. Drive play only through `game.step(seconds)`, and log state plus one
   `Math.random()` draw after each block. Matching draws mean both builds
   used the random stream identically.
4. To check sound too, wrap every method on `game.audio` to log its name
   (skip the per-frame ones: `setDay`, `setRain`, `ambience`, `setDanger`)
   and compare the logged sequences. Audio never starts without a user
   click, so the calls still happen but make no sound and draw no randoms.

For the director migration, both builds produced the same trace over a
scripted fight, 40 s of round 1, the zombies that killed the player, and the
game over. For the enemy table, set `game.director.round = 16` after
`unpause()` and stub `director.damagePlayer` so the run lasts long enough for
every kind to spawn. For the stations, the ammo cans' slight random tilt
differs between any two page loads (it uses `Math.random` while the page
boots, before the script can seed it), so leave the cans out of the model
comparison.

---

## 5. Running and testing

```powershell
python -m http.server 8765        # then open http://localhost:8765/?seed=220517
python tests/run_tests.py         # full suite (needs Node 24+, Brave/Chromium)
python tests/run_tests.py --quick # skip the browser
node tests/engine_test.mjs        # engine only
```

`tests/release_test.py` (which checked the checkout against the hashes in
`NightfallIsland.zip`) has been removed: release packaging will be checked by
a GitHub CI/CD workflow instead. `make_release.py` stays for now because the
Android and Windows workflows and the Render build (`render.yaml`) still call
it; retire it when the new workflow replaces those steps. The checked-in
`NightfallIsland.zip` and `release/` are now out of date with this branch
until the next release build.

Keep game files directly in `js/` (no subfolders): the online server
(`server.py`), the release build (`make_release.py`) and the in-app updater
already shipped to players (`updater.py`) only accept `js/<name>.js`. A file
in a subfolder 404s on the hosted site, and installed copies refuse an update
that contains one.

### Files changed by the engine work

- **New**: `js/{engine,events,registry,content}.js`,
  `tests/engine_test.mjs`, `Handoff.md`, `docs/handoff/*.jpg`.
- `js/main.js`: the engine, services, event bridges, and `frame()` split into systems.
- `js/game.js`: `POWERUPS` and `BOX_POOL` are exported. `update()` is split
  into `step*` methods plus `DIRECTOR_STEPS`, with the same logic in the same order.
- `js/game.js`, `js/coop.js`: sound calls and the `onGameOver`/`onGateOpened`
  slots replaced by `events.emit(...)` at the same points.
- **New** `js/audio_cues.js`: the event → sound table.
- `tests/game_test.mjs`: the fake buyer gets an event bus, plus one purchase-event assertion.
- `js/gunmodels.js`: `BUILDERS` is exported (no logic change).
- `tests/run_tests.py`: runs `engine_test.mjs`.
- **New** `js/enemies.js`: the `ENEMIES` table, `arrivalChance` and `killBonus`.
- `js/game.js`: `enemyChance`, `enemyStats` and the new `rollEnemyType` read
  `ENEMIES`. `js/zombies.js`: `z.hit` is the kind's row, and the AI reads its
  numbers from it. `killBonus` is re-exported from enemies.js.
- `js/vermin.js`: spider and hound get `roll: 'own'`.
- `js/content.js`: an `enemies` registry and the enemy-table rules.
- **New** `js/stations.js`: `STATION_KINDS`, the station prices and `BOX_POOL`
  (still re-exported by game.js). `js/game.js`: the station methods look the
  kind up there; `REPAIR_POINTS` and `REPAIR_CAP` are exported. `js/hud.js`:
  radar pips use `mapColor`. `js/content.js`: the station-kind rules.
- **New** `js/input_actions.js`: `ACTIONS`, `PAD_ACTIONS`, `TOUCH_ACTIONS`,
  `createActions`. `js/main.js`: the keyboard, mouse, wheel, controller and
  touch handlers call `act()`. `js/controller_support.js`: `BUTTONS` is
  exported (for the test).
- `js/game.js`: `PERKS` rows carry `apply` (and Quick Hands `reviveMult`);
  `POWERUPS` rows carry `apply` / `hudClass`; `applyPerk`, `applyPowerup` and
  the timers read them. `js/hud.js`: `setPowerups(timers, defs)` draws one
  pill per running timer. `js/coop.js`: revive speed reads `reviveMult`.
