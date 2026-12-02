# Nightfall Island — Three.js Zombie Survival

A first-person, round-based zombie survival shooter on a procedural island,
built with a bundled copy of Three.js. No build step, no
npm install, and no image, model or sound files: everything is generated in
code at startup.

The hosted game is the main release for PC, Android and iPhone. Open its
HTTPS link to play or choose **Install game** in a supported browser.
The hosted server starts automatically, and players can create their own
rooms from **Multiplayer**. Offline solo play works after the app finishes
downloading its files.

[Set up the game server on Render](https://render.com/deploy?repo=https://github.com/CommitFraud/nightfall-island)

On Windows, open `NightfallIsland.msi` once and use the Nightfall
Island desktop or Start menu shortcut. It starts the local server and opens
the game in a dedicated window. Solo play works offline. The public download
page provides the Windows installer. A native mobile installer is unavailable.

## The game

- **The base** — you start in a walled **Base Camp**. Zombies rise outside
  the palisade, walk to a barricaded window, rip the boards off one by one
  and climb through. Hold **E** at a broken window to nail boards back up
  (+10 points each, up to 400 per round). Gates open new compounds:
  **Orchard** (750), **Quarry** (1000), **Chapel Ruins** (1250, sealed until
  round 5) and **Watchtower** (1500, sealed until round 8). Teams of two,
  three and four can open the Supply Depot, Radio Relay and Field Infirmary,
  respectively. Barricade damage carries through the break. A walker
  needs about 13 s to clear a window; holding E puts a board back every 0.4 s.
  Zombies route through open gates to reach you. Layout: `js/layout.js`.
- **Gore and hit reactions** — shots leave wounds where they land, heads
  snap back, torsos twist, shot legs buckle. Arms and legs take their own
  damage and come off at the elbow/knee (shotguns and plasma blasts do it
  most); a zombie that loses a leg keeps coming as a **crawler**. A critter's
  legs are hit channels too: a spider loses the leg you actually shot and
  both species keep hunting on the rest, slowed rather than crippled.
  Deaths are physical: knees give out on headshots, big hits throw bodies
  backwards, others pitch forward or spin as they fall — and a critter
  collapses, its legs folding under it as the body drops and rolls.
- **Rounds (balanced for one player)** - 4 zombies in round 1, 6, 8, 11,
  14, then +2.5 per round (at most 60), with only 4 to 14 alive at once.
  Runners appear from round 5, **Brutes** (3x health, +150 points) from
  round 7, sprinters from round 11. The roster keeps growing as you survive:
  **giant spiders** start arriving in round 5 (half a zombie's health, +90
  points, and the critter you meet most: up to a fifth of all spawns, because
  a spider can always get in) and **zombie hounds** in round 8 (+120 points,
  usually two at a time). Every kind ramps with the round but is capped at a
  share of the mix, so the dead stay the majority. Tune it in `SOLO` in js/game.js,
  the chances in `Game.enemyChance`, and the species table `VERMIN` in js/vermin.js.
- **Zombie behaviour** — they steer around trees and rocks, detour when
  stuck, and telegraph attacks (a growl and arms raised overhead, then a
  lunge): back off in time and the swing misses. Big hits stagger them.
- **Critter behaviour** — the two new species fight differently from the dead.
  A **spider** ignores barricades: it climbs the outside face of the palisade
  and pours over the crest, skitters in on eight legs, and stabs downward at
  shin height after a slow rear-up. A **hound** rips the boards off with its
  jaws in about half a walker's time, scrambles through the window, and snaps
  with almost no wind-up; the second of a pair runs in on your far side, so
  two jaws close from opposite directions. Both are low, fast and hard to
  finish off: a torn leg comes off at its own joint and they keep coming,
  limping. Boards only protect you from the dead, and a swing has to be thrown
  low to reach them.
- **Movement** — walk, or sprint on a stamina bar (about 4.5 s). Aiming or
  firing cancels a sprint instantly. A red arc shows where hits come from.
- **Thrown items** — the pouch holds 2 frag, 2 molotov, 1 gas, and neither the
  Ammo Cache nor a weapon rack restock
  it: a run spends what it starts with. **1** and **2**
  pick weapons, and **3** picks which of those three the next Throw spends
  (frag → molotov → gas, wrapping, skipping kinds already spent; D-pad ↓ on a
  gamepad, the Pouch button on touch). The kit line brackets the kind a press
  would spend, and the throw guide draws that grenade's arc. A casing you
  throw is drawn in the air and tumbles, a frag's fuse carries a glowing bead
  that shrinks as the fuse burns, and a committed throw — the wind-up after a
  press, from the pouch decrement until the casing leaves the hand — draws a
  dashed arc of the same physics the flight uses, with a ring at the first
  thing it would strike (see `Throwables.drawGuide`, throttled to about eleven
  marches a second, because each march pays for a world ray test). Holding
  **Aim** alone draws nothing: that right-click raises a rifle's sights, and
  an arc across the compound while a gun is shouldered read as a broken
  sight picture. Grenades damage zombies, never the thrower (see js/throwables.js).
- **Gadgets** — the **Gadget Bench** in Base Camp sells one thing: a **Sentry
  Turret** (2000 points). A gadget is bought, not issued, and it is planted
  rather than carried, so it never enters the two-gun inventory. With a
  purchase unspent, **Q** puts the round into placement: a semi-transparent
  turret stands where you are looking, a ring marks the ground it covers, and
  **Left click** nails it down there (the key means Fire while the ghost is
  away and Plant while it is standing — see `handleMouseAction`). The ghost
  steps back along the view when your line ends on a wall, and refuses water,
  steep ground, another pad or your own feet, announcing why. A plant turns
  to face the nearest enemy it has a clear sight line to and works over at
  190 rounds a minute out to 45 m — it carries no magazine, so there is
  nothing to run out and nothing to restock, and it keeps working for the
  whole round — and its kills are credited and scored like any other shot
  (see js/turrets.js). It never fires through a barricade and never at you;
  one purchase pays for one plant.
- **Round timer** starts at one minute and adds 25 seconds every round.
  Enemies arrive throughout the round. The surge lasts up to 30 seconds.
  Repair windows and restock during the 22-second break.
  Staying within four metres of the same spot triggers a fog warning after
  45 seconds and damage after 60 seconds.
- **Points** — 10 per hit, 60 per kill, 100 per headshot kill, 130 per melee
  kill, plus a bonus per kind for the hard kills: +150 for a Brute, +90 for a
  spider, +120 for a hound (one list, `killBonus` in js/zombies.js, used by
  solo and internet play alike). You start with 500.
- **Weapons** — buy weapons from wall racks: Vandal SMG (camp),
  Brute 12 shotgun (Orchard), Warden AR (Quarry), Longbow DMR — a scoped
  semi-auto marksman rifle (Chapel Ruins) — and Hailstorm LMG (Watchtower).
  The P-11 Sidearm is your starter; the Plasma Caster (splash damage) only
  comes from the wall-side **Fortune Crate** (950, random weapon).
  Carry two weapons at a time. Magazine and reserve sizes vary by weapon.
- **Ammo** — revisit a weapon's wall rack for its ammo (half price), or use
  a wall-mounted **Ammo Cache** (500 points, refills all your weapons).
  Planted turrets are not part of that: they hold no magazine.
- **Buildings** — covered shelters break up the courtyards. The camp and
  orchard have upper floors with stairs at both ends. Zombies can follow you
  upstairs. The camp loft has a 325-point ammo locker. The Orchard loft
  has the only Surveyor Precision Rifle rack. From round 5, a second gate
  connects the camp to the Chapel.
- **Night** — torches burn beside every window and on every gate, lighting
  the zombies as they tear at the boards.
- **Perk shrines** — Iron Hide (camp: 250 max health), Quick Hands (Orchard:
  faster reload and swap), Swift Stride (Quarry: move faster, sprint
  longer), Hollow Points (Chapel Ruins: +30% weapon damage).
- **Power-ups** dropped by zombies — Full Resupply, 2× Points, Death Touch
  (one-hit kills) and Shockwave (kills everything nearby).
- **First-person visuals** — detailed procedural guns (bevelled receivers,
  rails, lathed barrels and muzzle devices, working optics with lit
  reticles, worn-metal / stippled-polymer / walnut materials) held in
  gloved hands with sleeved arms and a wristwatch. The viewmodel renders in
  its own pass with lighting matched to the sun, moon and sky, so it never
  clips into zombies. Slides and bolts cycle, the shotgun pumps, brass and
  shells eject, and reloads swap the magazine by hand.
- **Weapon mechanics** — per-gun recoil patterns (learnable horizontal
  kick + drift, first-shot kick, sustained climb you pull down against,
  sprung camera recovery, spring-driven viewmodel kick/flip/roll), first-shot
  accuracy, a round in the chamber (tactical reload = mag + 1, slower empty
  reload with bolt/slide release; open-bolt LMG has no +1), bolt and slide
  hold-open on empty. Arms wear a camo combat shirt with folds, cuffs,
  velcro and elbow pads. Tables are `RECOIL` / `CHAMBERED` in weapons.js.
- **Feel** — recoil, aim-down-sights zoom, sprint pose, hitmarkers, damage
  numbers, headshot decapitations, blood/dirt particles, tracers, muzzle
  flashes, a weapon flashlight at night, low-health vignette and heartbeat,
  spatial zombie groans, and audio cues for round transitions and the final
  surge. The heartbeat speeds up as health falls.
- **Controls** — WASD, Shift sprint, Space jump, left click shoot, right
  click aim, R reload, 1/2 or wheel switch, V melee, E buy / open gate,
  hold E rebuild a window, Esc pause.

## Local tests before pushing

Double-click **Test Nightfall Island.bat**, or run `python tests/run_tests.py`
from the project folder. The suite uses Node.js 24+ and Brave or Chromium.
It checks 128 island seeds, controller mappings, multiplayer room rules,
the release package, and gameplay in the browser. Run `--quick` to skip
the browser, or pass `--browser PATH` to use another Chromium executable.

Solo games, daily runs and new multiplayer lobbies generate fresh layouts.
The generator changes the room graph, gates, loot, stairs and barricades.
Everyone in a lobby uses the same map seed. For testing, add
`?seed=220517` to the local URL to reproduce a solo island.

## The Forge, sound and progression

- **The Forge** (Chapel Ruins, 5000) - upgrades the gun in your hands: 2.2x
  damage, 1.5x magazine, faster reload, a new name and a glowing violet
  finish. Each weapon can be forged once.
- **Sound** - you hear the dead walking (brutes thud, crawlers drag), a snarl
  when one closes in from behind, war drums and horns as rounds start and
  end, hammer blows at the Forge and howls at night. Nights add drifting mist
  outside the walls and a little more fog. Critters have their own voices:
  eight legs skitter as a scatter of dry clicks, a hound lands on a pad and
  scratches with its nails, a spider rasps rather than groans, and each one
  warns you before it strikes (see `zombieStep`, `zombieGroan` and
  `critterWindup` in js/audio.js).
- **Run report** - game over shows accuracy, headshots, limbs severed, boards
  rebuilt, time survived, favourite weapon and any new records.
- **Loadouts** - Survivor to start; Scavenger, Raider, Breacher, Marksman and
  Veteran unlock through play (menu > Loadout).
- **Daily challenge** - the same zombie mix and Fortune Crate results all day,
  Normal difficulty, Survivor loadout, plus one rule twist that changes daily.
- Progress is saved in this browser (`localStorage`, `nightfall.profile.v1`).

## The world

Visual highlights (all procedural): sculpted zombies with knees, elbows and
skull-shaped heads, dressed in layered torn clothing (ragged hems, ripped
or missing sleeves, shredded trouser legs, rips showing skin underneath,
blood soaked into the fabric) and moving with lopsided slumps and dragging
limps; broadleaf trees built from
hundreds of alpha-tested leaf cards and pines from drooping branch sprays;
triplanar-textured rocks; exponential height fog that settles in valleys;
and a cinematic grade (contrast curve, split toning, vignette, grain, lens
fringing — strength under Settings › Display › Cinematic grading).

- **Procedural island** — value-noise hills, lakes, sandy shores, rocky
  slopes and snowy peaks, sinking into an open ocean at the edges.
- **Textured terrain** — four procedurally generated, tileable texture sets
  (grass, sand, rock, snow), each with a normal map. They're blended per
  pixel by height (the taller texel wins in transitions), sampled at two
  scales to hide tiling, and rock is triplanar-mapped so cliffs don't
  stretch. Sand darkens and turns glossy where it's wet.
- **3D models** — instanced broadleaf trees (tapered, curved trunks with
  Y/X forked limbs and lumpy canopies), pines with drooping tiers, bushes,
  chiselled mossy boulders, pebbles, flower patches, a gold coin with an
  embossed star, and a brass-and-glass lantern. About 8% of broadleaf trees
  get autumn colours.
- **Grass field** — up to 200k wind-swept blades in a tile that wraps
  around the camera. Each blade reads terrain height, a density mask and
  dryness from a baked texture, so grass is dense everywhere near you at a
  constant cost.
- **Water** — animated normal-mapped waves, Fresnel sky reflection, sun
  glints, a shallow-to-deep colour gradient from a baked depth map, and
  shoreline foam. Deep water floats you at the surface (you can swim).
- **Sky** — gradient sky dome with sun/moon glow, raymarched volumetric
  clouds, stars, a cratered moon, and screen-space god rays. The sky is also
  rendered into an environment map, which gives image-based lighting and
  reflections on every PBR material.
- **Day/night cycle** — sun colour warms toward the horizon, and sky, fog,
  lights and the environment map follow. At night you raise a lantern
  (flickering light plus a soft volumetric beam).
- **Weather** — every map is seeded into a clear, storm or amber world, and
  scheduled rain squalls roll through on top of that. Rain falls in bursts,
  darkens and slickens every surface (the ground keeps a wet tail for about
  100 seconds after it stops), thins out under a roof, and comes with a rain
  sheet plus individual drips in the soundscape.
- **Post-processing** — MSAA, SSAO, bloom, god rays, ACES/AgX tone mapping.
- **Minimap** shows walls, gates and remaining window boards.
- **Procedural audio** — wind, birds by day, crickets by night, footsteps
  by surface (grass / sand / rock / snow / water), and splashes.

## Menu and settings

Press **Esc** while playing to pause. The menu has **Play/Resume**,
**Settings** and **Controls**. Settings apply live while the scene stays
visible behind the panel, and they're saved in `localStorage`.

| Tab | Options |
| --- | --- |
| Gameplay | Difficulty, aiming sensitivity, auto-reload, weapon flashlight, damage numbers, hitmarkers |
| Graphics | Quality preset (Low / Medium / High / Ultra / Custom), render resolution, MSAA, shadow quality, SSAO, bloom, god rays, cloud quality, rain & wet ground, grass density, grass draw distance, texture filtering, normal-map detail |
| Display | Field of view, brightness, tone mapping, fog intensity, minimap zoom, show minimap / coin counter / crosshair / FPS |
| Controls | Mouse sensitivity, invert Y, head bob, always run |
| Audio | Master, ambience and effects volume, mute |
| World | Time of day, day length, freeze time, cloud cover, wind strength |

`-` / `=` still nudge fog intensity during play.

## Run it

**Double-click `start.bat`.** The game opens in your browser; keep the black
window open while you play. With Python installed it runs `server.py`
(needed for hosting). Without Python it falls back to `serve.ps1`, where solo
play and joining still work. Sharing the game: send `NightfallIsland.zip`
(see `HOW TO PLAY.txt`).

> Requires internet access on first load (Three.js is fetched from jsDelivr).

## Multiplayer

The online site lets a phone or PC host by choosing **Multiplayer**, entering
a name and clicking **Host game**. Players can use **Install game** to add the
game to their device. Share the short room link or send the seven-character
code, which players can enter in **Multiplayer → Join with code**. The player
who creates the room controls the start. Online
rooms are temporary and close after ten minutes with no connected players.
See `PUBLISHING.txt` for the one-time website setup.

For LAN play, run `start.bat`, choose **Multiplayer**, and then **Host game**
or **Join with code**. Up to four players can join before the host starts.
A run ends if the team is overrun or the host leaves. The next game starts
in a fresh lobby. Chat with T or Enter.

- After hosting, use **Copy invite link** to share the host's LAN address,
  port, and short world key. Friends open the link in a browser and enter their name.
  The invite is available again in the Esc menu. If the host has multiple
  network adapters, select the address on the network everyone shares.
- Players join the waiting room and select **Ready up** to load into the map.
  **Start game** becomes available to the host once all connected guests are
  ready. The opening round follows a short countdown. Friends can also join
  while a game is underway.
- Friends can also use **Join with code** in their own game menu. The code
  contains the host's address, the actual world port (normally 8080), and a
  per-world secret. Code-based navigation supports home networks and private
  VPNs such as Tailscale.
- Keep the host's launcher running and allow Python through Windows Firewall
  on Private networks when prompted. Guest Wi-Fi may isolate devices.
- LAN uses HTTP. The online site uses HTTPS and secure WebSockets when
  deployed behind its hosting provider's TLS proxy.
- **Co-op:** one player's game (the host's) runs the zombies, rounds,
  barricades and drops (`js/coop.js`); others report hits and repairs.
  Zombie numbers scale with players. Downed players can be revived; when
  all are down the world starts a new game (gates, points and guns reset).
  If the host leaves, another player takes over and the round restarts.

## Touch controls

Use the left stick to move and drag the right side of the screen to look.
The on-screen buttons cover sprint, jump, aiming, fire, reload, weapon swap,
melee, interaction, chat and the menu. Hold **Use** to repair or revive.
Swipe on Fire to steer while shooting. Tap Aim to toggle sights, and
optionally enable **Auto-fire while aiming** in Settings → Controls.

Xbox and PS5 controllers use the browser's standard gamepad mapping.
Press a controller button to switch to it automatically, or select the
input device in Settings. The Controls menu shows the detected controller
and bindings. Use the D-pad and bottom face button to navigate menus.
Mobile players can open the host's invite directly in a browser with WebGL 2.

## Updates

`updater.py` checks the GitHub Pages release feed at startup. It verifies
the package checksum, installs a newer release, and opens the updated game.
The launcher menu also checks when the browser reconnects.
Saved worlds stay in place and previous game files go to `backup/`.
Build and publish releases as described in `PUBLISHING.txt`.
- Settings are stored per web address, so multiplayer has its own copy.

## Tweak it

- `js/main.js` — `new World(seed)`: a different seed makes a different island.
- `js/world.js` — `SIZE`, `WATER_LEVEL`, `GRASS_MAX`, tree/rock/coin counts.
- `js/player.js` — walk/run/swim speeds, gravity, jump impulse, eye height.
- `js/settings.js` — the settings schema and quality presets.
- `window.game` in the browser console exposes the scene, world, player and
  settings for experimenting.

## File layout

```
index.html         page, HUD, menu markup, three.js import map
css/style.css      HUD + menu styling
js/main.js         renderer, post-processing, menu/pause, input, game loop
js/post.js         height fog (valley mist) + cinematic colour-grade pass
js/rain.js         rain curtain (camera-locked streak points)
js/zombiebody.js   sculpted zombie parts: lofted torso/limbs, skull head, hands
js/game.js         rounds, points, health, buy stations, perks, power-ups
js/layout.js       compound/gate/window/station layout + wall geometry helpers
js/base.js         palisade, barricaded windows, gates, zombie routing
js/sprites.js      floating text labels and glow sprites
js/progression.js  saved profile, loadouts, daily challenge
js/weapons.js      weapon stats, firing/recoil/ADS/reload, viewmodel animation
js/gunmodels.js    detailed gun models, gloved hands/arms, weapon materials
js/throwables.js   the grenade pouch: flight, blast, burn and the throw guide
js/turrets.js      the plant kit: bought Sentry Turret, its aim ghost, tracking and rounds
js/zombies.js      zombie models, animation, AI, hit volumes (shared with critters)
js/vermin.js       giant spider and zombie hound: models, gaits, wall climb, collapse
js/effects.js      particles, tracers, explosion flashes
js/world.js        terrain, water, vegetation, rocks, sky, day/night
js/textures.js     procedural tileable textures + normal maps
js/models.js       procedural trees, rocks, grass, flowers, coin
js/materials.js    terrain splat shader, water, sky dome, wind/grass shaders
js/player.js       mouse look, movement, collisions, swimming, lantern
js/settings.js     settings schema, presets, menu UI, persistence
js/hud.js          score, FPS, minimap
js/audio.js        Web Audio synthesis: wind, birds/crickets, footsteps
js/godrays.js      screen-space god rays shader
js/noise.js        deterministic value noise + PRNG
server.py          local server + multiplayer host (Python standard library)
js/multiplayer.js  network client, other players, chat, world sync
js/lobby.js        Host / Join menus
js/joincode.js     join code decoding
js/coop.js         shared zombies and rounds, revive
js/update.js       update prompt
updater.py         checks and installs updates
make_release.py    builds a release
serve.ps1          fallback file server when Python is missing
```
