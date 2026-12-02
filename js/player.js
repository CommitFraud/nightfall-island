import * as THREE from 'three';
import { WATER_LEVEL } from './world.js';

const UP = new THREE.Vector3(0, 1, 0);
const EYE = 1.7;           // camera height above the feet
const WALK = 4.6;          // m/s
const RUN = 7.2;
const CROUCH_EYE = 1.13;
const SPRINT_TIME = 4.5;   // seconds of sprint on a full stamina bar
const STAMINA_REGEN = 3.2; // seconds to refill from empty
const SWIM = 3.2;
const GRAVITY = 23;
const JUMP_IMPULSE = 7.0;
const WORLD_LIMIT = 195;   // keep the player inside the terrain mesh
const FLOAT_Y = WATER_LEVEL - 1.35; // feet height when swimming (head above water)

export class Player {
  grabTime = 0;
  grabX = 0;
  grabZ = 0;

  grabbed(from) {
    if (this.grabTime > 0) return;
    this.grabTime = 0.58;
    this.grabX = from.x;
    this.grabZ = from.z;
    this.shake = Math.max(this.shake, 0.2);
  }

  constructor(camera, world, dom) {
    this.camera = camera;
    this.world = world;
    this.pos = new THREE.Vector3(0, world.getHeight(0, 0), 0); // feet position
    this.vel = new THREE.Vector3();
    this.velY = 0;
    this.grounded = true;
    this.swimming = false;
    this.bobPhase = 0;
    this.stepDist = 0;
    this.airTime = 0;
    this.onStep = null;  // (surface, speedRatio) => void
    this.onLand = null;  // () => void
    this._dir = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this.lanternTime = 0;

    // Combat state (driven by the Game director / weapon system).
    this.alive = true;
    this.speedMult = 1;     // perks
    this.moveScale = 1;     // e.g. slower while aiming
    this.lookScale = 1;     // ADS sensitivity
    this.shake = 0;         // camera shake when hit
    this.recoilPitch = 0;   // sprung recoil offset added on top of the aim
    this.recoilYaw = 0;
    this.deathT = 0;        // 0..1 death camera fall
    this.planarSpeed = 0;
    this.running = false;
    this.aiming = false;      // aiming (or trying to) cancels sprint
    this.crouched = false;
    this.stanceEye = EYE;
    this.sprintBlock = 0;     // seconds sprint is suppressed (e.g. after firing)
    this.stamina = 1;         // 0..1
    this.staminaDelay = 0;
    this.exhausted = false;   // emptied the bar: must recover a bit first
    this.sprintMult = 1;      // perks: longer sprint
    this.lanternEnabled = false; // replaced by the weapon flashlight

    // Settings-driven options.
    this.sensitivity = 1;
    this.invertY = false;
    this.headBob = true;
    this.alwaysRun = false;

    // --- mouse look (yaw/pitch, pointer-locked)
    this.yaw = 0;
    this.pitch = 0;
    camera.rotation.order = 'YXZ';
    this.swayX = 0;
    this.swayY = 0;
    dom.ownerDocument.addEventListener('mousemove', (e) => {
      if (!this.mouseLookEnabled?.() || (dom.ownerDocument.pointerLockElement !== dom && e.target !== dom)) return;
      // Some browsers emit a huge spike right after locking; ignore it.
      this.look(Math.max(-250, Math.min(250, e.movementX)), Math.max(-250, Math.min(250, e.movementY)));
    });

    this.buildLantern(camera);
  }

  look(dx, dy, sensitivity = this.sensitivity, invertY = this.invertY, lookScale = this.lookScale) {
    const scale = 0.0022 * sensitivity * lookScale;
    this.turn(dx * scale, dy * scale, invertY, dx * 0.00025, dy * 0.00025);
  }

  turn(yaw, pitch, invertY, swayX = yaw * 0.114, swayY = pitch * 0.114) {
    if (!this.alive) return;
    this.yaw -= yaw;
    this.pitch -= pitch * (invertY ? -1 : 1);
    this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch));
    this.swayX += swayX;
    this.swayY += swayY;
  }

  buildLantern(camera) {
    const g = new THREE.Group();
    // Unlit materials: the lantern's own point light sits a few centimetres
    // away and would blow lit materials out to pure white.
    const metal = new THREE.MeshBasicMaterial({ color: 0x1e1a16 });
    const brass = new THREE.MeshBasicMaterial({ color: 0x6e4f22 });
    this.glassMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.0, 0.62, 0.25), transparent: true, opacity: 0.35, depthWrite: false
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.064, 0.022, 16), metal);
    base.position.y = -0.065;
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.047, 0.11, 16, 1, true), this.glassMat);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.014, 16), brass);
    ring.position.y = 0.06;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.062, 0.05, 16), metal);
    cap.position.y = 0.09;
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.03, 10), metal);
    chimney.position.y = 0.125;
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.004, 6, 20, Math.PI), brass);
    handle.position.y = 0.13;
    g.add(base, glass, ring, cap, chimney, handle);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.12, 0.007), metal);
      bar.position.set(Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05);
      g.add(bar);
    }
    // Flame: bright core (blooms) + wick.
    this.flame = new THREE.Mesh(
      new THREE.SphereGeometry(0.018, 10, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 1.7, 0.6) })
    );
    this.flame.scale.set(1, 1.8, 1);
    this.flame.position.y = -0.01;
    g.add(this.flame);

    this.lanternRest = new THREE.Vector3(0.28, -0.26, -0.7);
    g.position.copy(this.lanternRest);
    g.rotation.y = -0.35;
    this.lanternGroup = g;
    this.lanternBody = g; // back-compat name

    this.lanternLight = new THREE.PointLight(0xffa458, 0, 22, 1.8);
    this.lanternLight.position.set(0.3, -0.28, -0.72);

    // Fake volumetric beam: open additive cone, apex at the lantern.
    const beamGeo = new THREE.ConeGeometry(0.85, 4.5, 20, 1, true);
    beamGeo.translate(0, -2.25, 0);
    beamGeo.rotateX(Math.PI / 2);
    // Soft beam: fades toward its silhouette edges and along its length.
    this.lanternBeam = new THREE.Mesh(
      beamGeo,
      new THREE.ShaderMaterial({
        uniforms: { uOpacity: { value: 0 }, uColor: { value: new THREE.Color(0xffb066) } },
        vertexShader: `
          varying vec2 vUv; varying vec3 vN; varying vec3 vV;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vN = normalize(normalMatrix * normal);
            vV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform float uOpacity; uniform vec3 uColor;
          varying vec2 vUv; varying vec3 vN; varying vec3 vV;
          void main() {
            // Clamp: with MSAA, varyings can extrapolate slightly outside the
            // triangle, and pow() of a negative number is NaN (which bloom
            // then smears into a black square).
            vec3 n = vN / max(length(vN), 1e-4);
            float edge = pow(clamp(abs(dot(n, normalize(vV))), 0.0, 1.0), 2.0);
            float a = uOpacity * edge * pow(clamp(vUv.y, 0.0, 1.0), 1.6);
            gl_FragColor = vec4(uColor * a, 1.0);
          }`,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    this.lanternBeam.position.copy(this.lanternLight.position);
    camera.add(g, this.lanternLight, this.lanternBeam);
  }

  setRotation(yaw, pitch) {
    this.yaw = yaw;
    this.pitch = pitch;
  }

  update(dt, keys, day = 1, motion = null) {
    const cam = this.camera;
    if (!this.alive) keys = new Set();
    this.shake = Math.max(0, this.shake - dt * 1.5);
    const sh = this.shake * this.shake * 0.12;
    // Aim + the weapon's sprung recoil offset (set by the weapon system).
    cam.rotation.set(
      this.pitch + this.recoilPitch + (Math.random() - 0.5) * sh + this.deathT * 0.5,
      this.yaw + this.recoilYaw + (Math.random() - 0.5) * sh,
      this.deathT * 1.2
    );

    cam.getWorldDirection(this._dir);
    this._dir.y = 0;
    if (this._dir.lengthSq() > 1e-6) this._dir.normalize();
    this._right.crossVectors(this._dir, UP);

    // `keys` holds bound action ids (see keybinds.js DEFAULT_BINDINGS), not
    // key codes: the aliasing from arrows or Right Shift already happened in
    // the bindings layer.
    const f = (keys.has('moveForward') ? 1 : 0) - (keys.has('moveBack') ? 1 : 0) - (motion?.y || 0);
    const s = (keys.has('moveRight') ? 1 : 0) - (keys.has('moveLeft') ? 1 : 0) + (motion?.x || 0);
    const shift = keys.has('sprint');
    const crouchInput = !!(motion?.crouch || keys.has('crouch'));
    const lowCeiling = this.crouched && this.world.buildings.ceilingAt(this.pos.x, this.pos.z,
      this.pos.y + CROUCH_EYE) < this.pos.y + EYE + 0.04;
    this.crouched = !this.swimming && (crouchInput || lowCeiling);
    const eye = this.crouched ? CROUCH_EYE : EYE;
    this.stanceEye = THREE.MathUtils.damp(this.stanceEye, eye, 14, dt);
    // Sprint: forward only, not while aiming, limited by stamina.
    this.sprintBlock = Math.max(0, this.sprintBlock - dt);
    const wantsRun = (motion ? motion.sprint : this.alwaysRun ? !shift : shift) && f > 0;
    const running = wantsRun && f > 0.48 && !this.crouched && !this.aiming && this.sprintBlock <= 0 && !this.exhausted && !this.swimming;
    this.running = running;
    if (running && this.planarSpeed > 1) {
      this.stamina = Math.max(0, this.stamina - dt / (SPRINT_TIME * this.sprintMult));
      this.staminaDelay = 0.7;
      if (this.stamina <= 0) this.exhausted = true;
    } else {
      this.staminaDelay -= dt;
      if (this.staminaDelay <= 0) this.stamina = Math.min(1, this.stamina + dt / STAMINA_REGEN);
      if (this.exhausted && this.stamina > 0.35) this.exhausted = false;
    }
    let speed = (running ? RUN : WALK * (motion?.walkScale ?? 1)) * this.speedMult * this.moveScale;
    if (this.crouched) speed *= 0.55;
    if (this.swimming) speed = SWIM;

    let tx = (this._dir.x * f + this._right.x * s) * speed;
    let tz = (this._dir.z * f + this._right.z * s) * speed;
    const len = Math.hypot(tx, tz);
    if (len > speed) {
      tx = (tx / len) * speed;
      tz = (tz / len) * speed;
    }

    const acceleration = this.swimming ? 4 : !this.grounded ? 3.2 : running ? 7 : len < 0.01 ? 14 : 10;
    const k = 1 - Math.exp(-acceleration * dt);
    this.vel.x += (tx - this.vel.x) * k;
    this.vel.z += (tz - this.vel.z) * k;

    if (this.grabTime > 0 && this.alive) {
      this.grabTime -= dt;
      const dx = this.grabX - this.pos.x, dz = this.grabZ - this.pos.z;
      const distance = Math.hypot(dx, dz);
      const pull = Math.min(3.2, Math.max(0, distance - 0.45) * 5) / Math.max(0.01, distance);
      this.vel.x = this.vel.x * 0.28 + dx * pull;
      this.vel.z = this.vel.z * 0.28 + dz * pull;
    }
    const oldX = this.pos.x, oldZ = this.pos.z;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.pos.x = Math.min(WORLD_LIMIT, Math.max(-WORLD_LIMIT, this.pos.x));
    this.pos.z = Math.min(WORLD_LIMIT, Math.max(-WORLD_LIMIT, this.pos.z));

    // Push out of trunks and boulders.
    for (const t of this.world.colliders) {
      if (t.y !== undefined && (this.pos.y >= t.y + t.top - 0.01 || this.pos.y + eye <= t.y)) continue;
      const dx = this.pos.x - t.x;
      const dz = this.pos.z - t.z;
      const min = t.r + 0.4;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        this.pos.x = t.x + (dx / d) * min;
        this.pos.z = t.z + (dz / d) * min;
      }
    }
    // Compound walls, windows and closed gates.
    this.world.pushOutWalls?.(this.pos, 0.4);
    this.world.buildings.blockStairSides(this.pos, oldX, oldZ, 0.35);

    // Walk on the heightmap; float in deep water.
    const terrainY = this.world.getHeight(this.pos.x, this.pos.z);
    const groundY = Math.max(this.world.floorAt(this.pos), FLOAT_Y);
    this.swimming = terrainY < FLOAT_Y;
    const onStairs = this.world.buildings.onStairs(this.pos, groundY);
    const pressedJump = keys.has('jump') || !!motion?.jump;
    const jump = pressedJump && (!this.jumpHeld || this.swimming) && this.grounded && !this.crouched;
    this.jumpHeld = pressedJump;
    const stepDown = onStairs && this.grounded && !jump && this.pos.y - groundY <= 0.34;
    if (jump) this.velY = this.swimming ? 4 : JUMP_IMPULSE;
    this.velY -= GRAVITY * dt;
    const previousY = this.pos.y;
    this.pos.y += this.velY * dt;
    if (this.velY > 0) {
      const ceiling = this.world.buildings.ceilingAt(this.pos.x, this.pos.z, previousY + eye);
      if (this.pos.y + eye > ceiling) {
        this.pos.y = ceiling - eye;
        this.velY = 0;
      }
    }
    if (this.pos.y <= groundY || stepDown) {
      if (!this.grounded && this.airTime > 0.12 && this.onLand) this.onLand(this.swimming);
      this.pos.y = groundY;
      this.velY = 0;
      this.grounded = true;
      this.airTime = 0;
    } else {
      this.grounded = false;
      this.airTime += dt;
    }

    const planar = Math.hypot(this.vel.x, this.vel.z);
    this.planarSpeed = planar;
    if (this.grounded && planar > 0.5) {
      this.stepDist += planar * dt;
      const stride = this.swimming ? 2.4 : planar > WALK + 1 ? 3.0 : 2.1;
      while (this.stepDist > stride) {
        this.stepDist -= stride;
        if (this.onStep) {
          this.onStep(this.swimming ? 'water' : this.world.surfaceAt(this.pos.x, this.pos.z), Math.min(1, planar / RUN));
        }
      }
    }

    if (this.grounded && planar > 0.5) this.bobPhase += planar * dt * 1.9;
    const bobAmt = this.headBob ? 1 : 0;
    const bob = this.grounded ? Math.sin(this.bobPhase) * (onStairs || this.crouched ? 0.014 : 0.045) * Math.min(1, planar / WALK) * bobAmt : 0;
    const swimBob = this.swimming ? Math.sin(this.lanternTime * 1.6) * 0.06 : 0;
    const eyeFloor = this.eyeFloor ?? this.pos.y;
    const smoothStairs = (onStairs || this.wasOnStairs) && this.grounded && !jump && Math.abs(this.pos.y - eyeFloor) < 0.9;
    this.eyeFloor = smoothStairs ? THREE.MathUtils.damp(eyeFloor, this.pos.y, 13, dt) : this.pos.y;
    this.wasOnStairs = onStairs || (smoothStairs && Math.abs(this.pos.y - this.eyeFloor) > 0.018);
    cam.position.set(this.pos.x, this.eyeFloor + this.stanceEye * (1 - this.deathT * 0.8) + bob + swimBob, this.pos.z);

    // --- lantern: raised into view as night falls, sways with movement
    const night = 1 - day;
    const lanternOn = this.lanternEnabled && night > 0.02;
    this.lanternTime += dt;
    const flicker = 1 + Math.sin(this.lanternTime * 11.3) * 0.12 + Math.sin(this.lanternTime * 29.7 + 1.7) * 0.07;
    // Damped: the old instant jump from 0 to full made the lantern pop on the
    // frame dusk crossed the threshold.
    this.lanternLight.intensity = THREE.MathUtils.damp(this.lanternLight.intensity,
      lanternOn ? night * 7 * flicker : 0, 9, dt);
    this.lanternGroup.visible = lanternOn;
    this.lanternBeam.visible = lanternOn;
    this.swayX *= Math.exp(-6 * dt);
    this.swayY *= Math.exp(-6 * dt);
    const raise = Math.min(1, night * 1.6);
    const lg = this.lanternGroup;
    lg.position.set(
      this.lanternRest.x + this.swayX * 0.6 + Math.cos(this.bobPhase * 0.5) * 0.008 * bobAmt,
      this.lanternRest.y - (1 - raise) * 0.4 + Math.abs(Math.sin(this.bobPhase * 0.5)) * 0.012 * bobAmt + this.swayY * 0.4,
      this.lanternRest.z
    );
    lg.rotation.z = -this.swayX * 2.5 + Math.sin(this.bobPhase * 0.5) * 0.04 * bobAmt;
    lg.rotation.x = this.swayY * 2;
    this.flame.scale.set(flicker, 1.8 * flicker, flicker);
    this.glassMat.opacity = 0.25 + 0.2 * night * flicker;
    this.lanternLight.position.set(lg.position.x, lg.position.y + 0.02, lg.position.z);
    this.lanternBeam.position.copy(this.lanternLight.position);
    this.lanternBeam.material.uniforms.uOpacity.value = night * 0.12 * flicker;
  }
}
