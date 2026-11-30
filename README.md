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
  round 5) and **Watchtower** (1500, sealed until round 8). Each holds a gun
  crate, an ammo cache, three hidden coins and (most) a perk, and adds more
  windows for the dead to use (3 in the camp, 2 in each compound). A walker
  needs about 13 s to clear a window; holding E puts a board back every 0.4 s.
  Zombies route through open gates to reach you. Layout: `js/layout.js`.
- **Gore and hit reactions** — shots leave wounds where they land, heads
  snap back, torsos twist, shot legs buckle. Arms and legs take their own
  damage and come off at the elbow/knee (shotguns and plasma blasts do it
  most); a zombie that loses a leg keeps coming as a **crawler**. Deaths
  are physical: knees give out on headshots, big hits throw bodies
  backwards, others pitch forward or spin as they fall.
- **Rounds (balanced for one player)** - 4 zombies in round 1, 6, 8, 11,
  14, then +2.5 per round (at most 60), with only 4 to 14 alive at once.
  Runners appear from round 5, **Brutes** (3x health, +150 points) from
  round 7, sprinters from round 11. You get 22 seconds between rounds and
  the barricades are restored for you. Tune it in `SOLO` in js/game.js.
- **Zombie behaviour** — they steer around trees and rocks, detour when
  stuck, and telegraph attacks (a growl and arms raised overhead, then a
  lunge): back off in time and the swing misses. Big hits stagger them.
- **Movement** — walk, or sprint on a stamina bar (about 4.5 s). Aiming or
  firing cancels a sprint instantly. A red arc shows where hits come from.
- **Points** — 10 per hit, 60 per kill, 100 per headshot kill, 130 per melee
  kill; coins on the island are worth 250. You start with 500.
- **Weapons** — every compound has its own gun crate: Vandal SMG (camp),
  Brute 12 shotgun (Orchard), Warden AR (Quarry), Longbow DMR — a scoped
  semi-auto marksman rifle (Chapel Ruins) — and Hailstorm LMG (Watchtower).
  The P-11 Sidearm is your starter; the Plasma Caster (splash damage) only
  comes from the **Fortune Crate** (950, random weapon; find it by its light
  beam). Carry two at a time. You carry up to 500 spare rounds for every gun;
  the SMG and AR hold 85 per magazine, the LMG 100.
- **Ammo** — buy a gun's crate again for its ammo (half price), or use the
  **Ammo Cache** in every compound (500 points, refills all your weapons).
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
  spatial zombie groans, and round start/end stingers.
- **Controls** — WASD, Shift sprint, Space jump, left click shoot, right
  click aim, R reload, 1/2 or wheel switch, V melee, E buy / open gate,
  hold E rebuild a window, Esc pause.

## The Forge, sound and progression

- **The Forge** (Chapel Ruins, 5000) - upgrades the gun in your hands: 2.2x
  damage, 1.5x magazine, faster reload, a new name and a glowing violet
  finish. Each weapon can be forged once.
- **Sound** - you hear the dead walking (brutes thud, crawlers drag), a snarl
  when one closes in from behind, war drums and horns as rounds start and
  end, hammer blows at the Forge and howls at night. Nights add drifting mist
  outside the walls and a little more fog.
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
- **Post-processing** — MSAA, SSAO, bloom, god rays, ACES/AgX tone mapping.
- **Coins** — 12 coins (250 points each) are hidden in the locked
  compounds. The minimap shows the island, the walls, gates (amber =
  buyable, grey = sealed) and windows (green to red as boards come off).
- **Procedural audio** — wind, birds by day, crickets by night, footsteps
  by surface (grass / sand / rock / snow / water), splashes, coin chime.

## Menu and settings

Press **Esc** while playing to pause. The menu has **Play/Resume**,
**Settings** and **Controls**. Settings apply live while the scene stays
visible behind the panel, and they're saved in `localStorage`.

| Tab | Options |
| --- | --- |
| Gameplay | Difficulty, aiming sensitivity, auto-reload, weapon flashlight, damage numbers, hitmarkers |
| Graphics | Quality preset (Low / Medium / High / Ultra / Custom), render resolution, MSAA, shadow quality, SSAO, bloom, god rays, cloud quality, grass density, grass draw distance, texture filtering, normal-map detail |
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
or **Join with code**. Like a self-hosted Minecraft world, the LAN host keeps all
the data in `worlds/<name>/world.json`: opened gates, collected coins and
each player's points, guns, perks and position, matched by name (so anyone
with the code can play as an offline player by typing their name). Up to 4
players; chat with T or Enter.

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
js/zombiebody.js   sculpted zombie parts: lofted torso/limbs, skull head, hands
js/game.js         rounds, points, health, buy stations, perks, power-ups
js/layout.js       compound/gate/window/station layout + wall geometry helpers
js/base.js         palisade, barricaded windows, gates, zombie routing
js/sprites.js      floating text labels and glow sprites
js/progression.js  saved profile, loadouts, daily challenge
js/weapons.js      weapon stats, firing/recoil/ADS/reload, viewmodel animation
js/gunmodels.js    detailed gun models, gloved hands/arms, weapon materials
js/zombies.js      zombie models, animation, AI, hit volumes
js/effects.js      particles, tracers, explosion flashes
js/world.js        terrain, water, vegetation, rocks, coins, sky, day/night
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
