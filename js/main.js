import * as THREE from 'three';
import { EffectComposer } from './three-EffectComposer.js';
import { RenderPass } from './three-RenderPass.js';
import { SSAOPass } from './three-SSAOPass.js';
import { UnrealBloomPass } from './three-UnrealBloomPass.js';
import { OutputPass } from './three-OutputPass.js';
import { World } from './world.js';
import { Player } from './player.js';
import { HUD } from './hud.js';
import { Settings } from './settings.js';
import { AudioEngine } from './audio.js';
import { createGodRaysPass } from './godrays.js';
import { Effects } from './effects.js';
import { WeaponSystem, WEAPONS, rayWorld } from './weapons.js';
import { ZombieManager } from './zombies.js';
import { Game, DIRECTOR_STEPS } from './game.js';
import { Profile, LOADOUTS, dailyInfo } from './progression.js';
import { installHeightFog, createGradePass } from './post.js';
import { Multiplayer, serverInfo } from './multiplayer.js';
import { configureMap, STATIONS } from './layout.js';
import { Engine } from './engine.js';
import { loadContent } from './content.js';
import { wireAudioCues } from './audio_cues.js';
import { Lobby } from './lobby.js';
import { ControllerHandler, controllerLook } from './controller_support.js';
import { TouchControls } from './touch.js';
import { showControllerInput, ControllerMenu, INPUT_NAMES, showControlGuide } from './control_menu.js';
import { KeyBindings, KeyBindingMenu } from './keybinds.js';
import { createActions, PAD_ACTIONS, TOUCH_ACTIONS } from './input_actions.js';
import { devConsole, installDevConsole } from './devconsole.js';

installHeightFog(); // must run before any material compiles

const $ = (id) => document.getElementById(id);
let touchMode = matchMedia('(pointer: coarse)').matches;
// Yield so the loading screen can paint. Falls back to a timer because
// background/hidden tabs don't fire animation frames at all.
const nextFrame = () => new Promise((r) => {
  requestAnimationFrame(() => setTimeout(r, 0));
  setTimeout(r, 120);
});

// --- renderer / scene / camera -------------------------------------------
// MSAA happens in the composer's render targets (see setAA), not the canvas.
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 1200);
scene.add(camera); // camera children (viewmodel, flashlight) must be in the scene

// Let the loading screen paint before the (synchronous) world generation.
await nextFrame();
await nextFrame();

// --- game objects ---------------------------------------------------------
const page = new URL(location.href);
const roomMap = await serverInfo();
const dailyMap = !roomMap && page.searchParams.get('run') === 'daily';
const specifiedSeed = page.searchParams.get('seed');
const soloSeed = specifiedSeed && /^(0|[1-9]\d{0,9})$/.test(specifiedSeed) && Number(specifiedSeed) <= 0xffffffff
  ? Number(specifiedSeed) : crypto.getRandomValues(new Uint32Array(1))[0];
const seed = roomMap?.mapSeed ?? soloSeed;
configureMap(seed);
const world = new World(seed);
world.build(scene, renderer);

const player = new Player(camera, world, renderer.domElement);
player.setRotation(-0.6, 0.02);

const hud = new HUD({
  hintEl: $('hint'),
  minimapCanvas: $('minimap'),
  crosshairEl: $('crosshair'),
  fpsEl: $('fps')
});
hud.bakeMap(world);

// The engine: services, the ordered per-frame systems (registered at the
// bottom of this file) and the event bus. Content is checked before anything
// is built from it, so a broken table fails here with a readable list.
const engine = new Engine();
const content = loadContent(STATIONS);
const audio = new AudioEngine(); // starts on the first click (browser gesture rule)
// Old callback slots become events: features listen instead of editing the raiser.
player.onStep = (surface, ratio) => engine.events.emit('player:step', { surface, ratio });
player.onLand = (inWater) => engine.events.emit('player:land', { inWater });
engine.events.on('player:step', ({ surface, ratio }) => audio.footstep(surface, ratio));
engine.events.on('player:land', ({ inWater }) => audio.land(inWater));

const effects = new Effects(scene, camera);
// First-person viewmodel: separate scene + camera, composited over the world.
const vmScene = new THREE.Scene();
const vmCamera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.01, 5);
const weapons = new WeaponSystem({ camera, world, player, effects, audio, vmScene, vmCamera });
const zombies = new ZombieManager(scene, world, world.tex);
const game = new Game({ scene, camera, world, player, weapons, zombies, effects, audio, hud, tex: world.tex, events: engine.events });
wireAudioCues(engine.events, audio);
const profile = new Profile();
game.profile = profile;
const net = new Multiplayer({ scene, world, player, weapons, effects, audio, hud, game });
engine.events.on('gate:opened', ({ index }) => net.gateOpened(index));
for (const [name, service] of Object.entries({ renderer, scene, camera, world, player, hud, audio, effects,
  vmScene, vmCamera, weapons, zombies, game, profile, net, content })) engine.provide(name, service);

// Initialize controller support
const controllerHandler = new ControllerHandler();

// --- post-processing: SSAO + bloom + god rays ------------------------------
const composer = new EffectComposer(
  renderer,
  new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
);
composer.addPass(new RenderPass(scene, camera));
const ssaoPass = new SSAOPass(scene, camera, window.innerWidth, window.innerHeight);
ssaoPass.kernelRadius = 8;
ssaoPass.minDistance = 0.005;
ssaoPass.maxDistance = 0.03;
composer.addPass(ssaoPass);
// Camera-mounted parts, effects and the sky don't belong in the AO pass, and
// neither does the grass/flower field: re-drawing 200k wind-blown blades into
// the normal+depth buffer costs 1.2M triangles per frame and only ever adds
// speckle. The terrain under them still occludes normally.
{
  const hide = [player.lanternGroup, player.lanternBeam, world.skyDome, world.cloudPlane, world.stars,
    effects.group, world.grass, world.flowerStems, world.flowerHeads,
    // Casings in flight and their fuse ember are small hot objects: re-drawing
    // them into the AO buffers costs a pass for nothing and lets the bead
    // stamp a dark patch over whatever it is in front of.
    game.throwables?.group,
    // The placement ghost and its rings are an overlay, not an object: let
    // them into the normal+depth buffer and a translucent turret would
    // carve a hard AO outline into the wall it is standing against.
    game.turrets?.ghostGroup];
  const ssaoRender = ssaoPass.render.bind(ssaoPass);
  ssaoPass.render = (...args) => {
    const states = hide.map((p) => p.visible);
    for (const p of hide) p.visible = false;
    const result = ssaoRender(...args);
    hide.forEach((p, i) => { p.visible = states[i]; });
    return result;
  };
}
// Viewmodel drawn on top of the (ambient-occluded) world with fresh depth.
const vmPass = new RenderPass(vmScene, vmCamera);
vmPass.clear = false;
vmPass.clearDepth = true;
composer.addPass(vmPass);
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.5, 0.45, 0.92);
composer.addPass(bloomPass);
const godRaysPass = createGodRaysPass();
composer.addPass(godRaysPass);
composer.addPass(new OutputPass());
const gradePass = createGradePass(); // runs last, in display space
composer.addPass(gradePass);

let renderScale = 1;
function applyResolution() {
  // Capped at 2x: beyond that the cost explodes for little visible gain.
  const pr = Math.min(window.devicePixelRatio * renderScale, touchMode ? 1.25 : 2);
  renderer.setPixelRatio(pr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setPixelRatio(pr);
  composer.setSize(window.innerWidth, window.innerHeight);
}
function setAA(samples) {
  const max = renderer.capabilities.maxSamples || 4;
  const s = Math.min(samples, max);
  for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
    if (rt.samples === s) continue;
    rt.samples = s;
    rt.dispose(); // recreated with the new sample count on next use
  }
}
applyResolution();

// --- settings -------------------------------------------------------------
let godRaysOn = true;
let adsSensitivity = 0.75;
const toneMaps = {
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping ?? THREE.ACESFilmicToneMapping,
  none: THREE.NoToneMapping
};
const detailMats = [world.trunkMat, world.leafMat, world.pineMat, world.bushMat, world.rockMat];
const detailScales = detailMats.map((m) => m.normalScale.clone());

const settings = new Settings({
  defaultPreset: touchMode ? 'low' : 'high',
  tabsEl: $('settingsTabs'),
  bodyEl: $('settingsBody'),
  readLive: (key) => (key === 'timeOfDay' ? ((world.timeOfDay * 24 + 6) % 24) : undefined),
  onChange: (key, v) => {
    switch (key) {
      case 'difficulty': game.difficulty = v; break;
      case 'adsSensitivity': adsSensitivity = v / 100; break;
      case 'autoReload': weapons.autoReload = v; break;
      case 'flashlight': weapons.flashlightMode = v; break;
      case 'damageNumbers': game.damageNumbers = v; break;
      case 'hitmarkers': hud.showHitmarkers = v; break;
      case 'renderScale': renderScale = v / 100; applyResolution(); break;
      case 'aa': setAA(v); break;
      case 'shadows': world.setShadowQuality(v); break;
      case 'ssao': ssaoPass.enabled = v; break;
      case 'bloom': bloomPass.enabled = v; break;
      case 'godrays': godRaysOn = v; break;
      case 'clouds': world.setCloudQuality([0, 14, 28, 48][v]); break;
      case 'rain': world.rainSetting = v ? 1 : 0; break;
      case 'grass': world.setGrass(v / 100, undefined); break;
      case 'grassDist': world.setGrass(undefined, v); break;
      case 'aniso': world.tex.setAnisotropy(v); break;
      case 'detail':
        world.terrainMat.userData.uniforms.uNormalStrength.value = v ? 1 : 0;
        detailMats.forEach((m, i) => m.normalScale.copy(detailScales[i]).multiplyScalar(v ? 1 : 0));
        break;
      case 'fov': weapons.baseFov = v; break;
      case 'brightness': renderer.toneMappingExposure = v / 100; break;
      case 'cinematic': gradePass.uniforms.uStrength.value = v / 100; gradePass.enabled = v > 0; break;
      case 'toneMapping': renderer.toneMapping = toneMaps[v]; break;
      case 'fog': world.fogStrength = v / 100; break;
      case 'minimapZoom': hud.zoom = v / 100; break;
      case 'showMinimap': hud.setVisible('minimap', v); break;
      case 'showCrosshair': hud.setVisible('crosshair', v); break;
      case 'showFps': hud.setVisible('fps', v); break;
      case 'sensitivity': player.sensitivity = v / 100; break;
      case 'invertY': player.invertY = v; break;
      case 'headBob': player.headBob = v; break;
      case 'alwaysRun': player.alwaysRun = v; break;
      case 'volMaster': audio.setVolume('master', v / 100); break;
      case 'volAmbience': audio.setVolume('ambience', v / 100); break;
      case 'volEffects': audio.setVolume('effects', v / 100); break;
      case 'volMusic': audio.setVolume('music', v / 100); break;
      case 'muted': audio.setVolume('muted', v); break;
      case 'timeOfDay': world.timeOfDay = (((v - 6) / 24) % 1 + 1) % 1; break;
      case 'dayLength': world.dayLength = v * 60; break;
      case 'freezeTime': world.freezeTime = v; break;
      case 'cloudCover': world.cloudUniforms.uCoverage.value = 0.78 - (v / 100) * 0.5; break;
      case 'wind': world.shared.wind.value = v / 100; break;
      default: break;
    }
  }
});
settings.applyAll();

// --- progression menus -------------------------------------------------------
function refreshMain() {
  const running = started && game.state === 'playing';
  $('btnPlay').textContent = running ? 'Resume' : 'Play';
  $('btnRestart').hidden = !running;
  $('btnQuit').hidden = !running || net.connected;
  $('btnDaily').hidden = running;
  $('dailyInfo').hidden = running;
  const d = dailyInfo();
  const best = profile.data.daily.date === d.date ? `Best today: round ${profile.data.daily.round}` : 'Not played today';
  $('dailyInfo').innerHTML = `Today: <b>${d.mod.name}</b> — ${d.mod.desc}<br>${best}`;
  $('btnLoadout').textContent = `Loadout: ${LOADOUTS[profile.data.loadout].name}${running ? ' (next run)' : ''}`;
}

function renderLoadouts() {
  const list = $('loadoutList');
  list.textContent = '';
  for (const [id, L] of Object.entries(LOADOUTS)) {
    const open = profile.unlocked(id);
    const b = document.createElement('button');
    b.className = `loadout${profile.data.loadout === id ? ' selected' : ''}`;
    b.disabled = !open;
    const have = L.need ? Math.min(profile.value(L.stat), L.goal) : 0;
    b.innerHTML = `<b>${L.name}</b><small>${L.desc}</small>${open ? '' : `<i>Locked: ${L.need} (${have}/${L.goal})</i>`}`;
    b.addEventListener('click', () => { if (profile.select(id)) renderLoadouts(); });
    list.appendChild(b);
  }
  const p = profile.data;
  $('recordsLine').innerHTML = `Runs ${p.games} · Best round ${profile.value('bestRound')} · Most points ${p.bestPoints.toLocaleString()} · ` +
    `Most kills ${p.bestKills}<br>Best accuracy ${p.bestAccuracy}% · Total kills ${profile.value('kills')} · Headshots ${profile.value('headshots')} · Boards rebuilt ${profile.value('boards')}`;
}

// --- multiplayer menu ----------------------------------------------------------
const lobby = new Lobby(net, {
  showPage: (name) => showPage(name),
  openMenu: () => openMenu(),
  isRunning: () => started && game.state === 'playing',
  canInstallUpdate: () => paused && !started && !net.connected,
  returnToLobby: () => returnToLobby(),
  onSession: (session, previous) => {
    if (previous && !session.started && session.host === net.id && previous.host !== net.id && !paused) returnToLobby();
    refreshInput();
  },
  onEnter: () => { audio.start(); started = false; },
  onLeft: () => {
    started = false;
    game.reset();
    game.mode = 'normal';
    closeChat();
    if (document.pointerLockElement) document.exitPointerLock();
  }
});

const chatInput = $('chatInput');
const chatForm = $('chatForm');
function openChat() {
  if (!net.connected) return;
  chatForm.hidden = false;
  chatInput.value = '';
  keys.clear();
  touch.clear();
  weapons.trigger = weapons.triggerPressed = weapons.ads = false;
  chatInput.focus();
}
function closeChat() {
  chatForm.hidden = true;
  chatInput.blur();
}
chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  net.chat(chatInput.value);
  closeChat();
});
$('btnCloseChat').addEventListener('click', closeChat);
chatForm.addEventListener('keydown', (e) => {
  e.stopPropagation(); // typing must not move or shoot
  if (e.key === 'Escape') closeChat();
});

// --- menu / pause ------------------------------------------------------------
const menu = $('menu');
const pages = {
  main: $('menuMain'), settings: $('menuSettings'), controls: $('menuControls'), gameover: $('menuGameOver'),
  loadout: $('menuLoadout'), multi: $('menuMulti')
};
let paused = true;
let started = false;
let backPage = 'main';

function showPage(name) {
  for (const [k, el] of Object.entries(pages)) el.hidden = k !== name;
  menu.classList.toggle('settings-open', name === 'settings');
  if (name === 'settings') settings.refreshLive();
  if (name === 'controls') {
    guideMode = inputMode;
    refreshControlGuide();
  }
  if (name === 'main') { refreshMain(); lobby.refreshMain(); }
  if (name === 'loadout') renderLoadouts();
  if (name === 'main' || name === 'gameover') backPage = name;
}

function openMenu() {
  if (!paused && staging() && net.session?.host !== net.id) net.send({ t: 'ready', ready: false });
  game.trackProgress();
  $('scope').classList.remove('on');
  paused = true;
  weapons.trigger = weapons.triggerPressed = weapons.ads = false;
  // A paused round is not asking for a plant: the ghost goes with the menu.
  game.turrets.cancel();
  closeChat();
  touch.clear();
  menu.classList.remove('hidden');
  showPage(game.state === 'gameover' ? 'gameover' : 'main');
  audio.setPaused(true);
  hud.setLocked(false);
  refreshInput();
}

function returnToLobby() {
  if (document.pointerLockElement) document.exitPointerLock();
  else openMenu();
}

function closeMenu() {
  if (lobby.host && !net.connected) return; // join first
  paused = false;
  started = true;
  game.start();
  menu.classList.add('hidden');
  $('lockMsg').textContent = '';
  audio.setPaused(false);
  hud.setLocked(true);
  if (staging()) {
    if (net.session?.host === net.id) net.send({ t: 'start' });
    else net.send({ t: 'ready', ready: true });
  }
  refreshInput();
}

function requestPlay(event) {
  audio.start();
  if (event?.pointerType === 'mouse' || event?.pointerType === 'touch' || event?.pointerType === 'pen') {
    recordInput(event.pointerType === 'mouse' ? 'mouse' : 'touch');
  }
  closeMenu();
  if (inputMode === 'mouse') captureMouse();
}

function captureMouse() {
  const dom = renderer.domElement;
  if (document.pointerLockElement === dom || !dom.requestPointerLock) return;
  try {
    const p = dom.requestPointerLock();
    p?.catch?.(() => {}); // Canvas mouse look remains available without pointer lock.
  } catch { /* Pointer lock is optional. */ }
}

engine.events.on('game:over', (stats) => {
  const R = stats.records;
  $('goRounds').textContent = `${stats.mode === 'daily' ? `Daily · ${stats.daily.mod.name} — ` : ''}Reached round ${stats.round}`;
  const mins = Math.floor(stats.time / 60);
  const cells = [
    ['points earned', stats.earned.toLocaleString(), R.bestPoints],
    ['kills', stats.kills, R.bestKills],
    ['headshots', stats.headshots],
    ['accuracy', `${stats.accuracy}%`, R.bestAccuracy],
    ['limbs severed', stats.limbs],
    ['crawlers made', stats.crawlers],
    ['melee kills', stats.melee],
    ['boards rebuilt', stats.boards],
    ['gates opened', stats.gates],
    ['weapons forged', stats.forged],
    ['turrets planted', stats.turrets],
    ['time survived', `${mins}:${String(Math.floor(stats.time % 60)).padStart(2, '0')}`],
    ['favourite', stats.favourite]
  ];
  $('goStats').innerHTML = cells.map(([name, value, record]) =>
    `<div class="${record ? 'record' : ''}"><span class="${name === 'favourite' ? 'text' : ''}">${value}</span>${name}${record ? ' <em>NEW BEST</em>' : ''}</div>`).join('');
  $('goBest').textContent = R.bestRound ? 'New personal best round!' : `Best: round ${profile.data.bestRound}`;
  if (R.daily) $('goBest').textContent += ' · Best daily run today';
  $('goUnlock').textContent = stats.unlocked.length ? `Loadout unlocked: ${stats.unlocked.join(', ')}` : '';
  if (document.pointerLockElement) document.exitPointerLock();
  else openMenu();
});

document.addEventListener('pointerlockchange', () => {
  if (inputMode !== 'mouse') return;
  if (document.pointerLockElement === renderer.domElement) {
    if (paused) closeMenu();
  }
  else if (!paused) openMenu();
});
document.addEventListener('pointerlockerror', () => {
  $('lockMsg').textContent = 'Couldn’t capture the mouse (browsers block it briefly after Esc) — click again.';
});

function newRun(mode = 'normal') {
  game.reset();
  const target = new URL(location.href);
  target.searchParams.delete('seed');
  target.searchParams.set('run', mode);
  location.replace(target);
}

$('btnPlay').addEventListener('click', (event) => {
  if (game.state !== 'playing' && game.state !== 'dying') game.mode = 'normal';
  requestPlay(event);
});
$('btnDaily').addEventListener('click', () => {
  newRun('daily');
});
$('btnLoadout').addEventListener('click', () => showPage('loadout'));
$('btnBack3').addEventListener('click', () => showPage('main'));
function quitRun() {
  game.reset();
  const target = new URL(location.href);
  target.searchParams.delete('seed');
  target.searchParams.delete('run');
  location.replace(target);
}
$('btnMain').addEventListener('click', quitRun);
$('btnQuit').addEventListener('click', quitRun);
$('btnRestart').addEventListener('click', () => newRun(game.mode));
$('btnAgain').addEventListener('click', () => newRun(game.mode));
$('btnSettings').addEventListener('click', () => showPage('settings'));
$('btnGoSettings').addEventListener('click', () => showPage('settings'));
$('btnControls').addEventListener('click', () => showPage('controls'));
$('btnBack').addEventListener('click', () => showPage(backPage));
$('btnBack2').addEventListener('click', () => showPage('main'));
$('btnReset').addEventListener('click', () => settings.reset());

// Everything that can get wet now exists (world, base, buildings, zombies),
// so capture the dry material values once before rain can tint them.
world.collectWetMaterials(scene);

// Handy for tinkering from the browser console.
engine.provide('composer', composer);
engine.provide('settings', settings);
window.game = { THREE, scene, camera, renderer, composer, world, player, settings, hud, audio, weapons, zombies, director: game, effects, net, engine };
window.game.unpause = () => closeMenu(); // play without pointer lock (debugging)

// --- input ---------------------------------------------------------------
const keys = new Set();
const noKeys = new Set();
let recentInput = touchMode ? 'touch' : 'mouse';
let inputMode = recentInput;
let guideMode = recentInput;
let lastControllerSignature = '';
const staging = () => net.connected && !net.session?.started;
const playing = () => !paused && !staging() && game.state === 'playing';
const canAct = () => playing() && chatForm.hidden && !devConsole.open && !game.downed;
player.mouseLookEnabled = () => inputMode === 'mouse' && canAct();
const bindings = new KeyBindings();
const heldInputs = new Map();
function updateBindingHints() {
  keys.clear();
  heldInputs.clear();
  weapons.trigger = weapons.triggerPressed = weapons.ads = false;
  hud.useBinding = bindings.label('interact', true);
  // The Gadget Bench names the key that spends a purchase (see Game.promptFor
  // and Game.interact), so the prompt cannot drift from the layout a player
  // has rebound. It stays empty off the mouse: the bench keeps its wares
  // off controls that cannot point a plant (see refreshInput).
  hud.turretBinding = inputMode === 'mouse' ? bindings.label('placeTurret', true) : '';
  const move = ['moveForward', 'moveLeft', 'moveBack', 'moveRight'].map((id) => bindings.label(id, true)).join(' / ');
  $('hint').textContent = `${move} move · ${bindings.label('fire', true)} fire · ${bindings.label('ads', true)} aim · ` +
    `${bindings.label('reload', true)} reload · ${hud.useBinding} use · ${hud.turretBinding} turret · Esc pause`;
}
const keybindMenu = new KeyBindingMenu(bindings, $('keyBindingList'), $('keyBindingStatus'), updateBindingHints);
updateBindingHints();
const controllerMenu = new ControllerMenu($('gamepadKeyboard'));
let smoothedPadLook = [0, 0];
let padSprint = false;
let padCrouch = false;
// Every device's one-shot presses go through one map (input_actions.js).
const act = createActions(engine.events, { game, weapons });
const touch = new TouchControls($('touchControls'), {
  pause: openMenu,
  chat: openChat,
  look: (x, y) => {
    if (canAct()) player.look(x * 2, y * 2, settings.get('touchSensitivity') / 100, settings.get('touchInvertY'));
  },
  fire: (held) => {
    weapons.trigger = held && canAct();
    if (weapons.trigger) weapons.triggerPressed = true;
  },
  aim: (held) => { weapons.ads = held && canAct(); },
  ...Object.fromEntries(Object.entries(TOUCH_ACTIONS).map(([button, action]) =>
    [button, (held) => { if (held && canAct()) act(action, 'touch'); }]))
});

function refreshControlGuide() {
  $('btnKeyBindings').hidden = guideMode !== 'mouse';
  if (guideMode !== 'mouse') showKeyBindings(false);
  $('btnUseController').hidden = guideMode !== 'controller';
  $('btnFastController').hidden = guideMode !== 'controller';
  $('btnUseController').textContent = settings.get('inputMode') === 'controller' ? 'Use automatic input' : 'Use controller';
  for (const button of pages.controls.querySelectorAll('[data-guide]')) {
    button.setAttribute('aria-pressed', String(button.dataset.guide === guideMode));
  }
  showControlGuide(guideMode, controllerHandler, bindings);
}

function showKeyBindings(open) {
  $('keyBindingPanel').hidden = !open;
  $('controlGuideTable').hidden = open;
  $('btnKeyBindings').setAttribute('aria-expanded', String(open));
  $('btnKeyBindings').textContent = open ? 'Control guide' : 'Key bindings';
  if (!open) keybindMenu.cancel();
}

$('btnKeyBindings').onclick = () => showKeyBindings($('keyBindingPanel').hidden);
$('btnResetBindings').onclick = () => keybindMenu.reset();
$('btnBack2').addEventListener('click', () => showKeyBindings(false));

$('btnUseController').addEventListener('click', () => {
  settings.set('inputMode', settings.get('inputMode') === 'controller' ? 'auto' : 'controller');
  syncInputMode();
  refreshControlGuide();
});
$('btnFastController').addEventListener('click', () => {
  settings.resetControllerTuning();
  $('btnFastController').textContent = 'Fast tuning applied';
});

for (const button of pages.controls.querySelectorAll('[data-guide]')) {
  button.addEventListener('click', () => {
    guideMode = button.dataset.guide;
    refreshControlGuide();
  });
}

function recordInput(mode, takeOver = false) {
  recentInput = mode;
  if (takeOver && settings.get('inputMode') !== mode && settings.get('inputMode') !== 'auto') {
    settings.set('inputMode', 'auto');
  }
  syncInputMode();
}

function syncInputMode() {
  const selection = settings.get('inputMode');
  const mode = INPUT_NAMES[selection] ? selection : recentInput;
  if (mode === inputMode) return;
  inputMode = mode;
  touchMode = mode === 'touch';
  keys.clear();
  heldInputs.clear();
  touch.clear();
  padSprint = false;
  padCrouch = false;
  weapons.trigger = weapons.triggerPressed = weapons.ads = false;
  if (mode !== 'mouse' && document.pointerLockElement === renderer.domElement) document.exitPointerLock();
  guideMode = mode;
  refreshControlGuide();
  applyResolution();
  refreshInput();
}

function refreshInput() {
  document.body.classList.toggle('touch-mode', touchMode);
  document.body.classList.toggle('controller-mode', inputMode === 'controller');
  // The plant kit is aimed by pointing the view, which only a mouse does
  // here: an empty label is how the Gadget Bench learns to keep its wares
  // off a gamepad or a touchscreen, rather than selling 2000 points of
  // kit that cannot be planted (see Game.promptFor).
  hud.turretBinding = inputMode === 'mouse' ? bindings.label('placeTurret', true) : '';
  settings.showInput(inputMode);
  touch.root.hidden = !touchMode || paused;
  touch.root.classList.toggle('waiting', staging());
  $('waitingForHost').hidden = !staging() || paused;
  touch.root.querySelector('[data-touch="chat"]').hidden = !net.connected;
}
function handleMouseAction(action, held, repeat = false) {
  if (held) keys.add(action);
  else keys.delete(action);
  // With a turret ghost standing, Left click belongs to the plant: the same
  // key means the shot while the ghost is away and the plant while it is
  // there (see Turrets.placeKey). Holding the trigger back reads better than
  // doing both at once, which is why the mode is a mode.
  const planting = game.planting;
  if (action === 'fire') {
    weapons.trigger = held && canAct() && !planting;
    if (weapons.trigger && !repeat) weapons.triggerPressed = true;
  }
  if (action === 'ads') weapons.ads = held && canAct();
  if (!held || repeat || !canAct()) return;
  if (action === 'fire' && planting) {
    game.plantTurret();
    return;
  }
  act(action, 'mouse');
}

function pressBoundInput(code, action, repeat) {
  const alreadyHeld = [...heldInputs.values()].includes(action);
  heldInputs.set(code, action);
  handleMouseAction(action, true, repeat || alreadyHeld);
}

function releaseBoundInput(code) {
  const action = heldInputs.get(code);
  if (!action) return;
  heldInputs.delete(code);
  if (inputMode === 'mouse' && ![...heldInputs.values()].includes(action)) handleMouseAction(action, false);
}

window.addEventListener('keydown', (e) => {
  if (!pages.controls.hidden && !e.repeat && keybindMenu.capture(e.code)) {
    e.preventDefault();
    return;
  }
  const action = bindings.action(e.code);
  if (paused && !['Escape', 'Tab', 'Enter', 'Space'].includes(e.code) && !e.target.matches?.('input, select, textarea')) recordInput('mouse');
  if (paused) {
    if (e.code === 'Escape' && (pages.settings.hidden === false || pages.controls.hidden === false)) showPage(backPage);
    return;
  }
  if (net.connected && chatForm.hidden && action === 'chat') {
    e.preventDefault();
    openChat();
    return;
  }
  if (!chatForm.hidden) return;
  if (e.code === 'Escape' && !document.pointerLockElement) { openMenu(); return; }
  if (inputMode !== 'mouse' && action) recordInput('mouse', true);
  if (inputMode !== 'mouse') {
    if (e.code === 'Escape') openMenu();
    return;
  }
  if (action) e.preventDefault();
  if (e.code === 'Minus') { settings.bump('fog', -10); e.preventDefault(); }
  if (e.code === 'Equal') { settings.bump('fog', 10); e.preventDefault(); }
  if (action) pressBoundInput(e.code, action, e.repeat);
});
window.addEventListener('keyup', (e) => releaseBoundInput(e.code));
window.addEventListener('blur', () => {
  keys.clear();
  heldInputs.clear();
  touch.clear();
  weapons.trigger = weapons.triggerPressed = weapons.ads = false;
});

document.addEventListener('pointerdown', (e) => {
  if (!paused && e.target === renderer.domElement && e.pointerType === 'mouse') {
    if (inputMode !== 'mouse') recordInput('mouse', true);
    captureMouse();
    return;
  }
  if (!paused && e.pointerType !== 'mouse') recordInput('touch');
}, { capture: true });
document.addEventListener('mousedown', (e) => {
  if (!pages.controls.hidden && !e.target.closest?.('button') && keybindMenu.capture(`Mouse${e.button}`)) {
    e.preventDefault();
    return;
  }
  if (inputMode !== 'mouse' || !canAct()) return;
  const action = bindings.action(`Mouse${e.button}`);
  if (!action) return;
  pressBoundInput(`Mouse${e.button}`, action);
});
document.addEventListener('mouseup', (e) => releaseBoundInput(`Mouse${e.button}`));
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('wheel', (e) => {
  if (inputMode === 'mouse' && canAct()) act(e.deltaY > 0 ? 'nextWeapon' : 'prevWeapon', 'wheel');
}, { passive: true });

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  applyResolution();
});

// --- main loop ------------------------------------------------------------
const clock = new THREE.Clock();
const camDir = new THREE.Vector3();
const vmGround = new THREE.Color();
const sunNDC = new THREE.Vector3();
const sightOrigin = new THREE.Vector3();

// --- shader warm-up -------------------------------------------------------
// Building a shader program is synchronous and expensive: the old load path
// paid for it the first time a zombie loped into view, the player raised a
// weapon, or a squall started, which reads as a hitch mid-round. Everything
// the round can show is compiled once here, while the loading screen is up.
async function warmShaders() {
  // compileAsync only walks *visible* objects, and the rain curtain, mist
  // banks and torch flames all start invisible (day, clear sky), so borrow
  // them for the compile and then hand them back.
  const dormant = [world.rainFx.points, game.base?.mist?.[0]?.s, game.base?.torches?.[0]?.flame,
    game.base?.torches?.[0]?.halo,
    // ...as do the sidearms and the grenade pouch, which only appear once
    // a round is already running: warming them here is what keeps the first
    // knife draw or throw of a run from hitching.
    // ...and the turret the Gadget Bench sells, whose clone is planted
    // mid-round: the probe it is copied from stays hidden, so it has to be
    // borrowed for the compile or the first click of a plant hitches.
    game.turrets?.probe,
    ...(game.weapons?.sidearmModels ?? []),
    ...(game.throwables?.probes ?? []).map((p) => p.mesh)];
  const was = dormant.map((o) => o?.visible);
  const restore = () => dormant.forEach((o, i) => { if (o) o.visible = was[i]; });
  dormant.forEach((o) => { if (o) o.visible = true; });
  // No zombie exists yet, but their skins, garments, teeth and eye glows are
  // shared material instances: hang one detached body in the scene purely so
  // its programs get compiled now instead of on the first spawn.
  let probe = null, critterProbes = [];
  try {
    probe = zombies.build(Math.random);
    // ...and the two critter kinds: their chitin, hide, shell and eye-glow
    // programs have to be compiled here too, or the first spider to crest
    // a wall pays for it mid-round (see vermin.js).
    critterProbes = ['spider', 'hound'].map((t) => zombies.vermin.build(t, Math.random));
    scene.add(probe.root, ...critterProbes.map((p) => p.root));
    await renderer.compileAsync(scene, camera);
    scene.remove(probe.root);
    for (const p of critterProbes) scene.remove(p.root);
    probe = null;
    await renderer.compileAsync(vmScene, vmCamera, scene); // the held weapon models
    await renderer.compileAsync(effects.group, camera, scene);
    restore();
    // Post passes belong to no scene, so one real composite warms SSAO and its
    // blur, bloom, god rays, output and the grade pass.
    composer.render();
  } catch (e) {
    console.warn('Shader warm-up skipped:', e);
    if (probe) scene.remove(probe.root);
    for (const p of critterProbes) scene.remove(p.root);
  } finally {
    restore();
  }
}
await warmShaders();
await nextFrame(); // let the loading screen repaint before the menu opens

openMenu();
$('loading').classList.add('done');
lobby.start();
if (!roomMap && page.searchParams.has('run')) {
  page.searchParams.delete('run');
  history.replaceState(null, '', page);
  game.mode = dailyMap ? 'daily' : 'normal';
  audio.start();
  closeMenu();
  window.addEventListener('keydown', () => audio.start(), { once: true });
  renderer.domElement.addEventListener('pointerdown', (event) => {
    audio.start();
    if (event.pointerType === 'mouse' && inputMode === 'mouse') captureMouse();
  }, { once: true });
}

renderer.setAnimationLoop(() => {
  const elapsed = clock.getDelta();
  const now = performance.now();
  const roundDt = net.connected ? (now - Math.max(lastDrawn, lastBackgroundFrame)) / 1000 : elapsed;
  lastDrawn = now;
  if (!window.game.manual) frame(Math.min(elapsed, 0.05), true, roundDt); // manual = driven by game.step() (testing)
});
// Browsers stop animation frames in hidden tabs, which would freeze the world
// for everyone if the host switched windows. A worker timer keeps it ticking.
const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 50)'], { type: 'text/javascript' })));
let lastBackgroundFrame = 0;
let lastDrawn = performance.now();
ticker.onmessage = () => {
  const now = performance.now();
  // No animation frame lately (minimised, covered or throttled window).
  if (net.connected && !window.game.manual && now - lastDrawn > 200) {
    const elapsed = (now - Math.max(lastDrawn, lastBackgroundFrame)) / 1000;
    lastBackgroundFrame = now;
    frame(Math.min(elapsed, 0.1), false, elapsed);
  }
};
// Advance the simulation by hand (testing): game.step(seconds, render?)
window.game.step = (seconds, render = false) => {
  for (let t = 0; t < seconds; t += 1 / 30) frame(1 / 30, render);
};

// One frame = one engine.step. The body that used to live here is split into
// named systems below, registered in the exact order it ran, so behaviour is
// unchanged while new features slot in as systems of their own:
//   engine.addSystem({ name: 'myFeature', phase: 'simulate', update(f) { ... } })
// f carries { realDt, render, elapsed } plus what earlier systems put on it
// (dt, waiting, padMotion).
function frame(realDt, render = true, elapsed = realDt) {
  engine.step({ realDt, render, elapsed });
}

engine.addSystem({ name: 'inputDevices', phase: 'input', update(f) {
  // Loaded while the window had no size (minimised / hidden): fix the
  // projection as soon as there is one, or the view stays blank.
  if (!Number.isFinite(camera.aspect) && window.innerHeight > 0) window.dispatchEvent(new Event('resize'));
  // Visible browser app windows can report no document focus while still
  // delivering controller input. Let the browser gate access to the device.
  const controllerUsable = document.visibilityState !== 'hidden';
  controllerHandler.update(settings.get('padDeadZone') / 100, controllerUsable ? undefined : [], undefined,
    settings.get('padLayout'), settings.get('padMoveDeadZone') / 100);
  if (controllerHandler.intent && controllerUsable && !touch.releases.size) recordInput('controller');
  if (!controllerHandler.pad && recentInput === 'controller') recentInput = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
  syncInputMode();
  const controllerSignature = `${controllerHandler.access}|${controllerHandler.seen?.id}|${controllerHandler.mapping}|${controllerHandler.receivedInput}`;
  if (!pages.controls.hidden && guideMode === 'controller' && controllerSignature !== lastControllerSignature) refreshControlGuide();
  lastControllerSignature = controllerSignature;
  if (!pages.controls.hidden && guideMode === 'controller') showControllerInput(controllerHandler);
  player.lookScale = THREE.MathUtils.lerp(1, adsSensitivity, weapons.adsT);
  f.padMotion = inputMode === 'controller' && controllerUsable ? handleControllerInput(Math.min(f.elapsed, 0.1)) : null;
} });

engine.addSystem({ name: 'clock', phase: 'input', update(f) {
  // a shared world can't be paused: only your own controls stop
  f.waiting = staging();
  f.dt = f.waiting || (paused && !net.connected) ? 0 : f.realDt;
  if (paused || f.waiting || game.downed) keys.clear();
  // Title screen: slow pan until the first Play.
  if (!started) player.yaw += f.realDt * 0.04;
  // Aiming slows you down and lowers mouse speed.
  player.moveScale = 1 - weapons.adsT * 0.35;
  if (game.downed) player.moveScale = 0;
} });

engine.addSystem({ name: 'player', update(f) {
  const motion = canAct() ? (touchMode ? touch : f.padMotion) : null;
  player.update(f.dt, inputMode === 'mouse' && canAct() ? keys : noKeys, world.day, motion);
  touch.jumpQueued = false;
} });

engine.addSystem({ name: 'world', update(f) { world.update(f.dt, player.pos, camera); } });

engine.addSystem({ name: 'directorInput', update(f) {
  game.useHeld = canAct() && (inputMode === 'mouse' ? keys.has('interact')
    : touchMode ? touch.held.has('use') : !!f.padMotion?.use);
  f.roundDt = paused && !net.connected ? 0 : f.elapsed;
} });
// The director's frame, one system per step (see DIRECTOR_STEPS in game.js).
// None of them run while a co-op lobby is still waiting for the host.
for (const [name, step] of DIRECTOR_STEPS) {
  engine.addSystem({ name: `director.${name}`, enabled: (f) => !f.waiting,
    update: (f) => step.call(game, f.dt, f.roundDt) });
}
engine.addSystem({ name: 'shadowCasters', update() {
  // Zombies are the only casters that can move between frames; tell the world
  // so it knows whether the shadow maps have to be re-rendered this frame.
  world.noteMovingCasters(zombies.list.length > 0);
} });

engine.addSystem({ name: 'viewmodelLighting', update() {
  weapons.setLighting({
    sunDir: world.sun.position.clone().sub(world.sunTarget.position).normalize(),
    sunColor: world.sun.color,
    sunI: world.sun.intensity,
    moonDir: world.moonLight.position.clone().sub(world.sunTarget.position).normalize(),
    moonI: world.moonLight.intensity,
    sky: world.zenith.clone().lerp(world.horizon, 0.5),
    ground: vmGround.setRGB(0.22, 0.2, 0.15).multiplyScalar(0.15 + world.day * 0.85),
    env: scene.environment,
    night: 1 - world.day
  });
} });

engine.addSystem({ name: 'touchTrigger', enabled: () => touchMode, update() {
  weapons.ads = canAct() && touch.held.has('aim');
  const range = weapons.def?.range;
  let autoShot = false;
  if (weapons.ads && settings.get('touchAutoFire') && weapons.adsT >= 0.65 &&
      range && weapons.state === 'idle' && weapons.current?.mag > 0) {
    camera.getWorldPosition(sightOrigin);
    camera.getWorldDirection(camDir);
    const obstacle = rayWorld(world, sightOrigin, camDir, range);
    autoShot = !!zombies.raycast(sightOrigin, camDir, obstacle);
  }
  weapons.trigger = canAct() && (touch.held.has('fire') || autoShot);
  if (autoShot) weapons.triggerPressed = true;
} });

engine.addSystem({ name: 'weapons', update(f) { weapons.update(f.dt, { enabled: canAct() }, 1 - world.day); } });
engine.addSystem({ name: 'network', update(f) { net.update(f.realDt); } });
engine.addSystem({ name: 'scope', update() {
  $('scope').classList.toggle('on', !!weapons.scoped && !paused && game.state === 'playing');
} });
engine.addSystem({ name: 'effects', update(f) { effects.update(f.dt); } });

engine.addSystem({ name: 'hud', phase: 'present', update(f) {
  hud.update(f.realDt, camera);
  audio.setDay(world.day);
  audio.setRain(world.rain, world.shelter);
  audio.ambience(f.dt);
  hud.tickFps(f.realDt);
  // Dynamic crosshair: the gap reflects current weapon spread.
  const d = weapons.def;
  if (d) {
    const spread = weapons.currentSpread();
    const px = (spread / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * (window.innerHeight / 2);
    hud.setCrosshair(4 + px, weapons.adsT < 0.6 && weapons.sprintT < 0.5 && game.state === 'playing');
  }
  camera.getWorldDirection(camDir);
  hud.drawMinimap(player.pos.x, player.pos.z, camDir.x, camDir.z, world, {
    zombies: zombies.list, stations: game.stations, base: game.base, players: net.markers(),
    turrets: game.turrets.list
  });
} });

// Last on purpose (order 100): a feature's present-phase system still runs before the frame is drawn.
engine.addSystem({ name: 'render', phase: 'present', order: 100, update(f) {
  // God rays: aim the radial blur at the sun's screen position.
  sunNDC.copy(world.sunDisc.position).project(camera);
  const onScreen = sunNDC.z < 1 && Math.abs(sunNDC.x) < 1.6 && Math.abs(sunNDC.y) < 1.6;
  if (godRaysOn && onScreen && world.sunDisc.visible && world.day > 0.05) {
    godRaysPass.enabled = true;
    godRaysPass.uniforms.uSunPos.value.set((sunNDC.x + 1) * 0.5, (sunNDC.y + 1) * 0.5);
    godRaysPass.uniforms.uIntensity.value = world.day * 0.2;
  } else {
    godRaysPass.enabled = false;
  }
  gradePass.uniforms.uTime.value += f.realDt;
  gradePass.uniforms.uNight.value = 1 - world.day;
  renderer.getDrawingBufferSize(gradePass.uniforms.uRes.value);
  if (f.render) composer.render();
} });

installDevConsole({ engine, game, weapons, zombies, hud, renderer, player, onOpen() {
  keys.clear();
  heldInputs.clear();
  touch.clear();
  weapons.trigger = weapons.triggerPressed = weapons.ads = false;
} });

function handleControllerInput(dt) {
  const pad = controllerHandler;
  const repeat = settings.get('padMenuRepeat');
  if (!canAct()) {
    smoothedPadLook = [0, 0];
    padSprint = false;
    padCrouch = false;
  }
  if (!pad.pad) {
    weapons.trigger = weapons.ads = false;
    return null;
  }
  if ($('browserUpdate').open) {
    controllerMenu.update(pad, $('browserUpdate'), () => $('browserUpdateLater').click(), repeat);
    return null;
  }
  if (pad.pressed('menu') && !controllerMenu.dialog.open) {
    if (!paused) openMenu();
    else if (!pages.main.hidden && !$('btnPlay').hidden && !$('btnPlay').disabled) $('btnPlay').click();
    else if (!pages.gameover.hidden) $('btnAgain').click();
    return null;
  }
  if (paused || !chatForm.hidden || controllerMenu.dialog.open) {
    const scope = chatForm.hidden ? menu.querySelector('.menu-card:not([hidden])') : chatForm;
    controllerMenu.update(pad, scope, () => {
      if (!chatForm.hidden) closeChat();
      else if (!pages.main.hidden) return;
      else if (!pages.settings.hidden) showPage(backPage);
      else showPage('main');
    }, repeat);
    return null;
  }
  if (pad.pressed('up') && net.connected) { openChat(); return null; }
  weapons.trigger = canAct() && pad.held('fire');
  weapons.ads = canAct() && pad.held('aim');
  if (!canAct()) return null;
  if (pad.pressed('sprint')) {
    padSprint = !padSprint;
    if (padSprint) padCrouch = false;
  }
  if (pad.pressed('east')) {
    padCrouch = !padCrouch;
    if (padCrouch) padSprint = false;
  }
  if (pad.pressed('fire')) weapons.triggerPressed = true;
  // One-shot buttons (PAD_ACTIONS); the free d-pad direction picks which
  // grenade the shoulder button throws.
  const pressed = new Set();
  for (const button in PAD_ACTIONS) if (pad.pressed(button)) pressed.add(PAD_ACTIONS[button]);
  for (const action of pressed) act(action, 'pad');
  smoothedPadLook = controllerLook(pad.look, smoothedPadLook, dt, settings.get('padCurve'),
    settings.get('padSmoothing') * 0.0015, settings.get('padOuter') / 100);
  const ads = THREE.MathUtils.lerp(1, settings.get('padADS') / 100, weapons.adsT);
  const lookSpeed = THREE.MathUtils.degToRad(settings.get('padTurnRate')) * dt * ads;
  player.turn(smoothedPadLook[0] * lookSpeed, smoothedPadLook[1] * lookSpeed * settings.get('padPitch') / 100,
    settings.get('padInvertY'));
  return { x: pad.move[0], y: pad.move[1], jump: pad.pressed('south'), walkScale: settings.get('padMoveScale') / 100,
    sprint: padSprint, crouch: padCrouch, use: pad.held('use') };
}

export { WEAPONS };
