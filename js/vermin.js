// Vermin: the non-humanoid enemies that come in as you survive more rounds.
// A giant spider takes the wall (it climbs over the palisade on eight legs),
// a zombie hound takes the window (it rips the boards off with its jaws and
// bites at knee height). Like the zombies, every body is generated in code:
// loft() in zombiebody.js stacks elliptical rings into an organic tube.
// This file owns the models, gaits and poses. ZombieManager owns the AI,
// damage, severing and death, and drives the joints through the same
// channel maps it uses for humanoid arms and legs (z.upper / z.lower there),
// so both body plans share one code path.
import * as THREE from 'three';
import { loft } from './zombiebody.js';
import { mergeGeometries } from './three-BufferGeometryUtils.js';
import { glowSprite } from './sprites.js';

// The legs each kind exposes as a hit / sever / kick channel. A hound has
// four; a spider's eight are tracked one by one so a shot at any of them
// lands somewhere and a torn leg can be any leg. The names are per-kind, so
// a critter never collides with the humanoid armL / legR channels.
const HOUND_LEGS = ['l0', 'l1', 'l2', 'l3'];              // FL, FR, RL, RR
const SPIDER_LEGS = ['l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7'];

// Everything the director and the manager need about a species in one place:
// when it starts arriving and how fast that chance grows with the round
// (roll / first / base / ramp / cap, see enemies.js), how big and how
// dangerous it is, and how its body gets into the compound. Health and damage
// are multipliers on the same-round zombie numbers, so the difficulty slider
// and the Iron Horde daily keep working on critters.
export const VERMIN = {
  spider: {
    name: 'GIANT SPIDER',
    // Shown once per run when the species first arrives (see spawnZombie).
    intro: 'SPIDERS ARE COMING OVER THE WALL',
    // The critter you meet most: spiders start early and climb to a fifth of
    // all spawns, because they can always get in (they take the wall, not
    // the window). first / base / ramp / cap are read by Game.enemyChance.
    roll: 'own', first: 5, base: 0.09, ramp: 0.016, cap: 0.22,
    health: 0.5, speed: [3.0, 3.8], damage: 24,
    // Attack geometry: a slow rear-up, then a short downward stab.
    reach: 1.1, range: 1.55, hitAt: 0.62, lunge: 1.6,
    // over: true means it never touches the boards: it climbs the outside face
    // of the wall and pours over the crest (see WALL_H in layout.js).
    rise: 0.55, over: true, climbDur: 2.3, climbHop: 3.1,
    stature: 0.75, coreY: 0.32, pushR: 0.42, speedCut: 1.5,
    // A light animal takes a shot as a hard knock-back: stagger scales the
    // stagger a hit produces (a brute is 0.4 because it is built like a wall).
    stagger: 1.5,
    points: 90, legs: SPIDER_LEGS,
    // Hit anchors, in each group's own frame (see updateHitVolumes).
    head: [0, 0, 0.06], headR: 0.19,
    bodyA: [0, 0, -0.42], bodyB: [0, 0.02, -0.02], bodyR: 0.24
  },
  hound: {
    name: 'ZOMBIE HOUND',
    intro: 'HOUNDS ARE IN THE COMPOUND',
    roll: 'own', first: 8, base: 0.06, ramp: 0.013, cap: 0.16,
    health: 0.8, speed: [3.9, 4.7], damage: 34,
    // A hound snaps without winding up, and it usually arrives with a
    // pack-mate (pack is the odds a second one follows), so two jaws close
    // on you from opposite sides.
    reach: 1.3, range: 1.75, hitAt: 0.42, pack: 0.55, tearEvery: 1.15, lunge: 2.7,
    rise: 0.9, over: false, climbDur: 0.85, climbHop: 0.62,
    stature: 0.95, coreY: 0.55, pushR: 0.52, speedCut: 2.4,
    stagger: 1.15,
    points: 120, legs: HOUND_LEGS,
    head: [0, 0.02, 0.14], headR: 0.17,
    bodyA: [0, 0.02, -0.3], bodyB: [0, 0.04, 0.3], bodyR: 0.22
  }
};

export class Vermin {
  constructor(tex, world) {
    // Chitin: hard, dry-slick carapace. The clearcoat only catches on the
    // up-facing plates, which is what makes a spider's back glint in a torch.
    const chitin = new THREE.MeshPhysicalMaterial({
      color: 0x241e19, roughness: 0.42, metalness: 0.06, clearcoat: 0.8, clearcoatRoughness: 0.35
    });
    // The abdomen carries a dusting of hairs: matte, with a low sheen so the
    // flank takes a little light without ever looking wet.
    const velvet = new THREE.MeshPhysicalMaterial({
      color: 0x3a2f26, roughness: 0.95, metalness: 0, sheen: 0.65,
      sheenRoughness: 0.85, sheenColor: new THREE.Color(0x6a5a48)
    });
    // A hound's hide is rotted and matted: the skin map's pores read as
    // mange at this scale, and the wet pass the world installs makes the
    // flanks slick, so a hound that loped out of the treeline is soaked.
    const hide = new THREE.MeshPhysicalMaterial({
      color: 0x4d4237, map: tex.skin.map, normalMap: tex.skin.normalMap,
      normalScale: new THREE.Vector2(1.2, 1.2), roughnessMap: tex.skin.roughnessMap,
      aoMap: tex.skin.aoMap, aoMapIntensity: 0.7, roughness: 0.8, metalness: 0,
      clearcoat: 0.3, clearcoatRoughness: 0.55
    });
    // Bone, claw and fang share one dry material; a torn chitin or hide rim
    // is shown where a head or a leg came off.
    const bone = new THREE.MeshPhysicalMaterial({ color: 0x9a8f78, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3 });
    const shell = new THREE.MeshPhysicalMaterial({ color: 0x1b1714, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.2 });
    this.mats = { chitin, velvet, hide, bone, shell };
    // Burning eyes, as with the zombies: emissive lenses in the sockets plus
    // additive billboards that carry the HDR value the bloom pass keys on.
    // Amber rather than the zombies' red, so a critter's stare reads as a
    // different kind of threat across the compound.
    this.eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.72, 0.12) });
    this.eyeGlowMat = glowSprite([0.8, 0.38, 0.05], 0.04).material;
    // Built lazily, like the zombie bodies: wet the shared instances here so
    // World.collectWetMaterials never has to see them in the scene graph.
    for (const m of [chitin, velvet, hide, bone, shell]) world.wetify(m);
    this.buildKit();
  }

  // Shared part geometries, built once. Lofts stack along y, then get rotated
  // onto the axis the body needs: +PI/2 maps a loft's increasing y along +z
  // (forward), -PI/2 along -z (rearward).
  buildKit() {
    const G = this.geo = {};
    // --- spider ------------------------------------------------------------
    // Abdomen: the rear tankard, widest two thirds back. Its loft runs forward
    // along -z from the group origin, so it hangs behind the leg arch, high
    // enough never to clip the ground.
    G.abdomen = loft([
      { y: 0, rx: 0.13, rz: 0.13 }, { y: 0.14, rx: 0.2, rz: 0.2 },
      { y: 0.34, rx: 0.24, rz: 0.23 }, { y: 0.5, rx: 0.17, rz: 0.17 },
      { y: 0.58, rx: 0.08, rz: 0.08 }
    ], 22, { noise: 0.006, seed: 21, uvV: 2 });
    G.abdomen.rotateX(-Math.PI / 2);
    // Cephalothorax: the low plate the eight legs and the jaws hang off.
    G.ceph = loft([
      { y: 0, rx: 0.16, rz: 0.15 }, { y: 0.12, rx: 0.2, rz: 0.19 },
      { y: 0.24, rx: 0.15, rz: 0.14 }, { y: 0.3, rx: 0.08, rz: 0.08 }
    ], 20, { noise: 0.005, seed: 31, uvV: 2 });
    G.ceph.rotateX(Math.PI / 2);
    G.ceph.translate(0, 0, -0.1);
    // A leg is a coxa up-and-out then a tibia down-and-out: the raised "knee"
    // every spider has. The claw is merged into the tibia tip so a leg costs
    // two draws, not three.
    G.coxa = loft([
      { y: 0, rx: 0.045, rz: 0.045 }, { y: -0.14, rx: 0.04, rz: 0.04 }, { y: -0.3, rx: 0.03, rz: 0.03 }
    ], 12, { noise: 0.004, seed: 41 });
    const claw = new THREE.ConeGeometry(0.014, 0.07, 8);
    claw.rotateX(Math.PI);
    claw.translate(0, -0.44, 0);
    G.tibia = mergeGeometries([
      loft([{ y: 0, rx: 0.03, rz: 0.03 }, { y: -0.2, rx: 0.022, rz: 0.022 }, { y: -0.42, rx: 0.011, rz: 0.011 }],
        12, { noise: 0.003, seed: 47 }),
      uvless(claw)
    ]);
    // Pedipalps: the two short arm-like feelers at the front, always drawn.
    G.palp = loft([
      { y: 0, rx: 0.02, rz: 0.02 }, { y: -0.09, rx: 0.014, rz: 0.014 }, { y: -0.15, rx: 0.008, rz: 0.008 }
    ], 8, { noise: 0.002, seed: 53 });
    // Fangs hang from the front of the plate, angled in toward each other.
    G.fang = new THREE.ConeGeometry(0.022, 0.13, 10);
    G.fang.rotateX(Math.PI);
    // Six lenses, merged into one mesh: the two big front eyes and four glints
    // on the crown. Placed proud of the plate, or they would be buried in it.
    const lenses = [];
    for (const [x, y, z, r] of [[-0.05, 0, 0.14, 0.026], [0.05, 0, 0.14, 0.026],
      [-0.085, 0.02, 0.1, 0.015], [0.085, 0.02, 0.1, 0.015],
      [-0.04, 0.06, 0.08, 0.012], [0.04, 0.06, 0.08, 0.012]]) {
      const s = new THREE.SphereGeometry(r, 10, 8);
      s.translate(x, y, z);
      lenses.push(s);
    }
    G.spiderEyes = mergeGeometries(lenses);
    // The stump left on the carapace after a head shot: a torn chitin rim.
    G.spiderStump = loft([
      { y: 0, rx: 0.12, rz: 0.12 }, { y: 0.05, rx: 0.1, rz: 0.1 }, { y: 0.08, rx: 0.05, rz: 0.05 }
    ], 14, { noise: 0.02, seed: 61 });

    // --- hound -------------------------------------------------------------
    // The spine: a great ribcage under a rotted hide, narrow at the hips and
    // deep-chested at the shoulders. sculptRibs pushes the flanks out in
    // bands, so the carcase reads as starving from the front.
    G.spine = loft([
      { y: -0.36, rx: 0.12, rz: 0.13 }, { y: -0.2, rx: 0.15, rz: 0.16 },
      { y: -0.02, rx: 0.18, rz: 0.2 }, { y: 0.16, rx: 0.2, rz: 0.22 },
      { y: 0.3, rx: 0.15, rz: 0.15 }, { y: 0.36, rx: 0.09, rz: 0.1 }
    ], 22, { noise: 0.006, seed: 71, uvV: 2 });
    G.spine.rotateX(Math.PI / 2);
    sculptRibs(G.spine, 4, 0.011);
    G.neckG = loft([
      { y: 0, rx: 0.1, rz: 0.1 }, { y: 0.12, rx: 0.085, rz: 0.08 }, { y: 0.2, rx: 0.075, rz: 0.07 }
    ], 14, { noise: 0.004, seed: 77 });
    G.neckG.rotateX(Math.PI / 2);
    // Skull with two pointed ears merged in: the ear triangles are what make
    // a hound's silhouette read at all in the dark.
    G.skull = loft([
      { y: 0, rx: 0.11, rz: 0.11 }, { y: 0.12, rx: 0.13, rz: 0.13 },
      { y: 0.22, rx: 0.1, rz: 0.11 }, { y: 0.27, rx: 0.05, rz: 0.06 }
    ], 18, { noise: 0.005, seed: 83 });
    G.skull.rotateX(Math.PI / 2);
    const ears = [];
    for (const x of [-0.08, 0.08]) {
      const ear = new THREE.ConeGeometry(0.05, 0.14, 8);
      ear.rotateZ(x < 0 ? 0.35 : -0.35);
      ear.translate(x, 0.16, -0.02);
      ears.push(uvless(ear));
    }
    G.skull = mergeGeometries([uvless(G.skull), ...ears]);
    G.snout = loft([
      { y: 0, rx: 0.085, rz: 0.075 }, { y: 0.12, rx: 0.062, rz: 0.055 }, { y: 0.24, rx: 0.045, rz: 0.042 }
    ], 14, { noise: 0.004, seed: 89 });
    G.snout.rotateX(Math.PI / 2);
    G.nose = new THREE.SphereGeometry(0.03, 12, 10);
    // The dropped jaw carries its own tooth row, so the snap is visible.
    G.jaw = loft([
      { y: 0, rx: 0.07, rz: 0.06 }, { y: 0.12, rx: 0.055, rz: 0.05 }, { y: 0.22, rx: 0.04, rz: 0.038 }
    ], 12, { noise: 0.004, seed: 97 });
    G.jaw.rotateX(Math.PI / 2);
    const teethUp = [], teethDown = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 6 - 0.5) * 1.5;
      const len = 0.02 + (i === 0 || i === 6 ? 0.014 : 0);
      for (const [row, z] of [[teethUp, 0.14], [teethDown, 0.12]]) {
        const t = new THREE.ConeGeometry(0.008, len, 6);
        t.rotateX(Math.PI);
        t.translate(Math.sin(a) * 0.05, -0.006, z);
        row.push(uvless(t));
      }
    }
    G.teethUp = mergeGeometries(teethUp);
    G.teethDown = mergeGeometries(teethDown);
    // Fore-legs hang nearly straight with the carpal knee bent back; hind legs
    // angle back with the stifle bent forward, the way a dog's do. The paw is
    // merged into the lower segment.
    G.legUpper = loft([
      { y: 0, rx: 0.058, rz: 0.06 }, { y: -0.15, rx: 0.05, rz: 0.052 }, { y: -0.3, rx: 0.04, rz: 0.042 }
    ], 14, { noise: 0.004, seed: 103 });
    const paw = new THREE.SphereGeometry(0.045, 10, 8);
    paw.scale(1, 0.6, 1.4);
    paw.translate(0, -0.28, 0.01);
    G.legLower = mergeGeometries([
      loft([{ y: 0, rx: 0.042, rz: 0.044 }, { y: -0.14, rx: 0.034, rz: 0.036 }, { y: -0.28, rx: 0.03, rz: 0.032 }],
        12, { noise: 0.003, seed: 109 }),
      uvless(paw)
    ]);
    G.tailA = loft([{ y: 0, rx: 0.04, rz: 0.04 }, { y: -0.22, rx: 0.028, rz: 0.028 }], 10, { noise: 0.003, seed: 113 });
    G.tailB = loft([{ y: 0, rx: 0.028, rz: 0.028 }, { y: -0.2, rx: 0.014, rz: 0.014 }], 10, { noise: 0.003, seed: 117 });
    // Two lenses under the brow, set proud of the skull (r 0.13 at that z).
    const dogEyes = [];
    for (const x of [-0.075, 0.075]) {
      const s = new THREE.SphereGeometry(0.02, 10, 8);
      s.translate(x, 0.05, 0.2);
      dogEyes.push(s);
    }
    G.houndEyes = mergeGeometries(dogEyes);
    G.houndStump = loft([
      { y: 0, rx: 0.08, rz: 0.08 }, { y: 0.06, rx: 0.06, rz: 0.06 }, { y: 0.09, rx: 0.03, rz: 0.03 }
    ], 12, { noise: 0.02, seed: 127 });
  }

  // --- models --------------------------------------------------------------
  build(type, rand) {
    return type === 'spider' ? this.buildSpider(rand) : this.buildHound(rand);
  }

  buildSpider(rand) {
    const G = this.geo, M = this.mats;
    const group = (parent, x = 0, y = 0, z = 0) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      return g;
    };
    const mesh = (geo, mat, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      return m;
    };
    // Thin, self-shadowing clutter is dropped from the shadow pass: the carapace
    // and abdomen carry the silhouette, the legs and feelers are noise.
    const flat = (geo, mat, x, y, z) => {
      const m = mesh(geo, mat, x, y, z);
      m.castShadow = false;
      return m;
    };

    const root = new THREE.Group();
    // The carapace plate sits at 0.36 m: high enough that the abdomen clears
    // the ground under the leg arch, low enough that the whole animal is a
    // knee-height threat.
    const body = group(root, 0, 0.36, 0);
    const torso = group(body, 0, 0.02, -0.16);
    torso.add(mesh(G.abdomen, M.velvet, 0, 0.04, -0.04));

    const neck = group(body, 0, 0.03, 0.16);
    const head = group(neck, 0, 0, 0.08);
    head.add(mesh(G.ceph, M.chitin));
    // Fangs are the face detail: a handful of pixels past 16 m, hidden by the
    // same LOD that hides a zombie's mouth (z.faceParts).
    const fangL = group(head, -0.05, -0.04, 0.16);
    fangL.rotation.z = 0.25;
    const fangR = group(head, 0.05, -0.04, 0.16);
    fangR.rotation.z = -0.25;
    fangL.add(flat(G.fang, M.shell));
    fangR.add(flat(G.fang, M.shell));
    head.add(flat(G.palp, M.chitin, -0.09, -0.05, 0.14));
    head.add(flat(G.palp, M.chitin, 0.09, -0.05, 0.14));
    const eyes = group(head, 0, 0.12, 0.14);
    eyes.add(flat(G.spiderEyes, this.eyeMat));
    head.add(eyes);
    const glow = new THREE.Group();
    for (const x of [-0.05, 0.05]) {
      const s = new THREE.Sprite(this.eyeGlowMat);
      s.position.set(x, 0.14, 0.31);
      s.scale.setScalar(0.08);
      s.raycast = () => {}; // glows are never a weapon hit target
      glow.add(s);
    }
    head.add(glow);
    const stump = mesh(G.spiderStump, M.shell, 0, 0.02, 0.06);
    stump.visible = false;
    neck.add(stump);

    // Four pairs of legs off the carapace. A negative yaw about y turns a
    // +x leg toward +z, so the front pairs splay forward under the head plate
    // and the rear pairs splay back. The coxa is raised 2.35 rad out-and-up
    // (the spider's bent knee), the tibia comes back down 2.0 rad later.
    const legs = [], upper = {}, lower = {}, limbLen = {}, limbR = {}, stumpK = {};
    const pairZ = [0.2, 0.1, -0.08, -0.22];
    for (let p = 0; p < 4; p++) {
      for (const sx of [1, -1]) {
        const ch = 'l' + (p * 2 + (sx > 0 ? 0 : 1));
        const yaw = (pairZ[p] > 0 ? -0.5 : 0.45) * sx;
        const splay = group(body, sx * 0.14, 0.04, pairZ[p]);
        splay.rotation.y = yaw;
        const hip = group(splay);
        hip.rotation.z = 2.35 * sx;
        hip.add(flat(G.coxa, M.chitin));
        const knee = group(hip, 0, -0.3, 0);
        knee.rotation.z = -2.0 * sx;
        knee.add(flat(G.tibia, M.chitin));
        // Legs of the same side alternate half a stride, which is what gives
        // the ripple that runs down a spider's flank.
        legs.push({ ch, splay, hip, knee, sx, pair: p, beat: (p + (sx > 0 ? 0 : 1)) % 2 ? Math.PI : 0,
          yaw, raise: 2.35 * sx, bend: -2.0 * sx, swing: 0.36, lift: 0.24 });
        upper[ch] = hip;
        lower[ch] = knee;
        limbLen[ch] = 0.38;
        limbR[ch] = 0.035;
        stumpK[ch] = 0.9;
      }
    }
    const s = 0.85 + rand() * 0.4;
    return {
      root, body, torso, neck, head, jaw: null, stump, eyes, glow,
      faceParts: [fangL, fangR], legs, upper, lower, limbLen, limbR, stumpK,
      channels: VERMIN.spider.legs, bodyBase: 0.36, scale: s,
      hit: VERMIN.spider
    };
  }

  buildHound(rand) {
    const G = this.geo, M = this.mats;
    const group = (parent, x = 0, y = 0, z = 0) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      return g;
    };
    const mesh = (geo, mat, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      return m;
    };
    const flat = (geo, mat, x, y, z) => {
      const m = mesh(geo, mat, x, y, z);
      m.castShadow = false;
      return m;
    };

    const root = new THREE.Group();
    // Shoulders at 0.62 m: a big dog, low enough that you have to aim down
    // at it, and close enough that it runs under your aim rather than across
    // it.
    const body = group(root, 0, 0.62, 0);
    const torso = group(body, 0, 0, 0);
    torso.add(mesh(G.spine, M.hide));
    const tail = group(torso, 0, 0.12, -0.36);
    tail.rotation.x = -0.7;
    tail.add(flat(G.tailA, M.hide));
    const tailTip = group(tail, 0, -0.22, 0);
    tailTip.add(flat(G.tailB, M.hide));

    const neck = group(torso, 0, 0.18, 0.3);
    neck.add(mesh(G.neckG, M.hide));
    const head = group(neck, 0, 0.12, 0.16);
    head.add(mesh(G.skull, M.hide));
    head.add(mesh(G.snout, M.hide, 0, -0.02, 0.06));
    head.add(flat(G.nose, M.shell, 0, -0.01, 0.28));
    const jaw = group(head, 0, -0.075, 0.04);
    jaw.rotation.x = 0.35 + rand() * 0.3; // hanging open, waste-wasted
    jaw.add(mesh(G.jaw, M.hide));
    jaw.add(flat(G.teethDown, M.bone));
    head.add(flat(G.teethUp, M.bone));
    const eyes = group(head, 0, 0, 0);
    eyes.add(flat(G.houndEyes, this.eyeMat));
    head.add(eyes);
    const glow = new THREE.Group();
    for (const x of [-0.075, 0.075]) {
      const s = new THREE.Sprite(this.eyeGlowMat);
      s.position.set(x, 0.06, 0.24);
      s.scale.setScalar(0.07);
      s.raycast = () => {};
      glow.add(s);
    }
    head.add(glow);
    const stump = mesh(G.houndStump, M.shell, 0, -0.02, 0.02);
    stump.visible = false;
    neck.add(stump);

    // Four legs. A hinged quadruped leg swings in the fore-aft plane, which
    // is the group's own x axis (unlike a spider's lateral hinge): the fore
    // legs hang with the carpal knee bent back, the hind legs angle back with
    // the stifle bent forward.
    const legs = [], upper = {}, lower = {}, limbLen = {}, limbR = {}, stumpK = {};
    for (let p = 0; p < 2; p++) {
      const front = p === 0;
      const yaw = (front ? -0.12 : 0.14);
      const hipX = front ? -0.18 : 0.34;
      const kneeX = front ? 0.3 : -0.5;
      for (const sx of [1, -1]) {
        const ch = 'l' + (p * 2 + (sx > 0 ? 0 : 1));
        const splay = group(torso, sx * (front ? 0.17 : 0.13), -0.04, front ? 0.3 : -0.32);
        splay.rotation.y = yaw * sx;
        const hip = group(splay);
        hip.rotation.z = 0.12 * sx; // a little outward splay
        hip.rotation.x = hipX;
        hip.add(mesh(G.legUpper, M.hide));
        const knee = group(hip, 0, -0.3, 0);
        knee.rotation.x = kneeX;
        knee.add(mesh(G.legLower, M.hide));
        // The fore and hind pairs drive in antiphase: that is the gallop.
        legs.push({ ch, splay, hip, knee, sx, pair: p, beat: front ? 0 : Math.PI,
          yaw: yaw * sx, hipX, kneeX, swing: 0.3, drive: 0.5, lift: 0.28,
          raise: 0.12 * sx, bend: 0 });
        upper[ch] = hip;
        lower[ch] = knee;
        limbLen[ch] = 0.26;
        limbR[ch] = 0.05;
        stumpK[ch] = 1.15;
      }
    }
    const s = 0.9 + rand() * 0.22;
    return {
      root, body, torso, neck, head, jaw, stump, eyes, glow, tail, tailTip,
      faceParts: [jaw], legs, upper, lower, limbLen, limbR, stumpK,
      channels: VERMIN.hound.legs, bodyBase: 0.62, scale: s,
      hit: VERMIN.hound
    };
  }

  // --- gaits ---------------------------------------------------------------
  // The cadence the audio layer needs is z.phase crossing a half-turn (see
  // ZombieManager.sounds), so the stride rate lives here: a hound beats once
  // a gallop cycle, a spider's eight legs cross the beat several times a
  // cycle, which is what makes its footfalls skitter.
  gait(z, dt, speed) {
    const spider = z.type === 'spider';
    const ph = (z.phase += dt * (spider ? speed * 2.2 + 2.2 : speed * 1.4 + 0.6));
    // A torn leg stops stepping and the animal shifts weight to the good
    // side; a three-legged hound still lopes and a seven-legged spider still
    // runs, which is the whole point of them being hard to finish off.
    const lame = z.cripple ? 0.5 : 0;
    for (const L of z.legs) {
      if (z.lost[L.ch]) continue;
      const a = ph + L.beat;
      const s = Math.sin(a), c = Math.cos(a);
      const swing = 1 - lame * 0.35;
      L.splay.rotation.y = L.yaw + s * L.swing * (spider ? 1.15 : 0.85) * swing;
      if (spider) {
        // The swing half of the cycle lifts the coxa higher and tucks the
        // tibia under, so the foot comes clear of the litter it is skimming.
        // L.raise / L.bend are already signed for the side, so the added
        // amounts carry L.sx: raising the near-side knee is a negative
        // rotation for a left leg and a positive one for a right leg.
        const k = L.sx;
        L.hip.rotation.z = L.raise + Math.max(0, s) * L.lift * k;
        L.knee.rotation.z = L.bend - Math.max(0, s) * 0.45 * k;
      } else {
        // Gallop: each pair reaches forward as it comes under the body and
        // pushes off behind it.
        L.hip.rotation.x = L.hipX - c * L.drive * (1 - lame * 0.3);
        L.knee.rotation.x = L.kneeX + Math.max(0, s) * 0.55;
      }
    }
    if (spider) {
      z.body.position.y = z.bodyBase + Math.abs(Math.sin(ph * 0.5)) * 0.012;
      z.torso.rotation.y = Math.sin(ph * 0.5 + z.seed) * 0.05;
      z.torso.rotation.x = -0.04 + Math.sin(ph) * 0.02;
      z.neck.rotation.x = -0.06 + Math.sin(ph * 0.5) * 0.03;
      z.neck.position.z = 0.16;
      // Assignments, not accumulations: a strike pose left behind has to be
      // levelled out again the moment the swing ends.
      z.head.rotation.x = Math.sin(ph * 0.5 + z.seed) * 0.03;
    } else {
      // Spine flex and suspension: the carcase rises as the fore legs come
      // under it, which is what sells a gallop from the side.
      z.torso.rotation.x = Math.sin(ph) * 0.1;
      z.body.position.y = z.bodyBase + Math.max(0, Math.sin(ph)) * 0.05;
      z.neck.rotation.x = -0.12 - Math.sin(ph) * 0.1;
      z.neck.rotation.z = Math.sin(z.t * 1.1 + z.seed) * 0.12;
      z.neck.position.z = 0.3;
      z.head.rotation.x = Math.sin(ph + z.seed) * 0.04;
      z.tail.rotation.z = Math.sin(ph * 0.7 + z.seed) * 0.3;
      z.tail.rotation.x = -0.7 + Math.sin(ph * 0.5) * 0.15;
      z.tailTip.rotation.z = Math.sin(ph * 0.7 + 0.7 + z.seed) * 0.35;
      if (z.jaw) z.jaw.rotation.x = 0.35 + Math.sin(z.t * 3.1 + z.seed) * 0.12;
    }
    // Stagger: a big hit rocks the whole animal. z.flinch and z.twist are the
    // same signals animate() reads for a humanoid (see zombies.js); both are
    // assigned here, because the body pose is rebuilt every frame.
    const flinch = Math.min(1, z.flinch);
    z.body.rotation.x = -(spider ? 0.04 : 0.02) - flinch * (spider ? 0.25 : 0.35);
    z.body.rotation.z = z.twist * 0.4;
    if (z.state === 'attack') this.strike(z, spider);
  }

  // The telegraphed strike, timed by the same hitAt the manager uses to land
  // the damage, so the wind-up you can see is the wind-up that can hit you.
  strike(z, spider) {
    const hitAt = z.hitAt ?? VERMIN[z.type].hitAt;
    const k = Math.min(1, z.attackT / hitAt);
    if (spider) {
      // Rears the front plate off the ground, spreads the fangs and braces:
      // the front pairs come under the body as the stab drives down.
      z.neck.rotation.x = -0.06 - k * 0.45;
      z.head.rotation.x = k * 0.5;
      z.torso.rotation.x = 0.12 * k;
      for (const L of z.legs) if (!z.lost[L.ch] && L.pair < 2) L.hip.rotation.z = L.raise + 0.3 * L.sx;
    } else {
      // Crack the jaw wide and stretch the neck out level. The manager drives
      // the lunge over the same window, so backing off even half a step takes
      // the whole bite.
      z.neck.rotation.x = -0.12 + k * 0.3;
      z.neck.position.z = 0.3 + k * 0.12;
      z.head.rotation.x = 0.1 - k * 0.25;
      if (z.jaw) z.jaw.rotation.x = 0.35 + Math.sin(k * Math.PI) * 0.85;
    }
  }

  // Rising out of the ground at a spawn (state 'rising'): legs still tucked
  // under the body, then braced, scrabbling while the dirt falls.
  rise(z, k) {
    const spider = z.type === 'spider';
    const f = 1 - k;
    for (const L of z.legs) {
      if (z.lost[L.ch]) continue;
      const scrabble = Math.sin(z.phase * 3 + L.beat) * f * 0.3;
      L.splay.rotation.y = L.yaw + scrabble;
      if (spider) {
        L.hip.rotation.z = L.raise + f * 0.75 * L.sx;
        L.knee.rotation.z = L.bend - f * 0.7 * L.sx;
      } else {
        L.hip.rotation.x = L.hipX - f * 0.85 + scrabble;
        L.knee.rotation.x = L.kneeX + f * 1.1;
      }
    }
    z.body.position.y = z.bodyBase;
    z.body.rotation.x = (spider ? -0.1 : -0.25) * f;
    if (spider) z.neck.rotation.x = -0.3 * f;
  }

  // The climb state. A spider takes the wall: up the outside face, over the
  // crest and down inside, so its body stands on end against the palisade
  // halfway. A hound scrabbles through a cleared window like a dog over a
  // fence.
  crest(z, k) {
    const spider = z.type === 'spider';
    const over = Math.sin(k * Math.PI); // 0 at both ends, 1 at the crest
    for (const L of z.legs) {
      if (z.lost[L.ch]) continue;
      const reach = Math.sin(z.phase * 2 + L.beat) * 0.18;
      L.splay.rotation.y = L.yaw + reach;
      if (spider) {
        const up = L.pair < 2 ? -0.5 : 0.35; // front pairs reach the wall
        L.hip.rotation.z = L.raise + up * over * L.sx;
        L.knee.rotation.z = L.bend - 0.3 * over * L.sx + reach;
      } else {
        L.hip.rotation.x = L.hipX - 0.5 * over + reach;
        L.knee.rotation.x = L.kneeX + 0.7 * over;
      }
    }
    z.body.rotation.x = (spider ? -1.1 : -0.6) * over;
    z.body.position.y = z.bodyBase + (spider ? 0.05 : 0.1) * over;
    if (spider) z.torso.rotation.x = 0.5 * over; // the abdomen trails last
  }

  // --- death ---------------------------------------------------------------
  // A critter has no spine to topple over, so its death is a collapse: the
  // legs fold under it, the body drops onto them and rolls a little as it
  // lands, then an after-twitch of the tibia tips or the tail. The manager
  // owns the timing (see updateCritterDeath), this owns the pose.
  startDeath(z, dir, frac) {
    const spider = z.type === 'spider';
    const R = (a, b) => a + Math.random() * (b - a);
    const legs = [];
    for (const L of z.legs) {
      legs.push([
        L.yaw + R(-0.4, 0.4),
        // [1] is the hinge this species folds on, [2] the knee
        spider ? L.raise + R(-1.4, 0.6) * L.sx : L.hipX + R(-0.5, 0.5),
        spider ? L.bend + R(-0.6, 0.9) * L.sx : L.kneeX + R(-0.6, 0.9)
      ]);
    }
    z.death = {
      spider,
      legs,
      drop: -(z.bodyBase - (spider ? 0.14 : 0.16)),
      roll: R(-0.7, 0.7),
      slide: new THREE.Vector3(dir ? dir.x : 0, 0, dir ? dir.z : 0)
        .multiplyScalar(frac * (spider ? 0.8 : 1.6)),
      twitch: R(0.4, 0.9)
    };
  }

  collapse(z, dt) {
    const D = z.death;
    const lerp = (a, b, k) => a + (b - a) * Math.min(1, k);
    const e = Math.min(1, z.t / 0.55);
    for (let i = 0; i < z.legs.length; i++) {
      const L = z.legs[i], tgt = D.legs[i];
      if (z.lost[L.ch]) continue;
      const tw = Math.sin(z.t * 9 + i) * Math.exp(-z.t / D.twitch) * 0.12;
      L.splay.rotation.y = lerp(L.splay.rotation.y, tgt[0] + tw, dt * 5);
      if (D.spider) {
        L.hip.rotation.z = lerp(L.hip.rotation.z, tgt[1], dt * 5);
        L.knee.rotation.z = lerp(L.knee.rotation.z, tgt[2] + tw, dt * 5);
      } else {
        L.hip.rotation.x = lerp(L.hip.rotation.x, tgt[1] + tw, dt * 5);
        L.knee.rotation.x = lerp(L.knee.rotation.x, tgt[2] + tw, dt * 5);
      }
    }
    z.body.position.y = z.bodyBase + D.drop * e * e;
    z.body.rotation.z = D.roll * e;
    z.body.rotation.x = (D.spider ? -0.1 : -0.3) * e;
    if (D.spider) {
      z.torso.rotation.x = lerp(z.torso.rotation.x, -0.2, dt * 3);
      z.neck.rotation.x = lerp(z.neck.rotation.x, 0.4, dt * 3);
    } else {
      z.torso.rotation.x = lerp(z.torso.rotation.x, 0.15, dt * 3);
      z.neck.rotation.x = lerp(z.neck.rotation.x, 0.5, dt * 3);
      if (z.jaw) z.jaw.rotation.x = lerp(z.jaw.rotation.x, 1.1, dt * 3);
      z.tail.rotation.x = lerp(z.tail.rotation.x, -0.2, dt * 2);
    }
    if (D.slide.lengthSq() > 1e-4) {
      z.pos.addScaledVector(D.slide, dt);
      D.slide.multiplyScalar(Math.exp(-4 * dt));
    }
  }
}

// THREE primitives built for merging need a uv attribute to match their
// neighbours in the merged geometry, even when nothing samples it.
function uvless(g) {
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  }
  return g;
}

// Push the flanks of a long loft out in bands, so a starved animal shows ribs
// through its hide. Reads from a metre away, and costs one pass at build time
// instead of another mesh per carcase.
function sculptRibs(g, bands, amount) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const along = y / 0.66 + 0.5; // the spine runs -0.36..0.36: 0 at the hips
    if (along < 0.15 || along > 0.85) continue;
    const rib = Math.cos(along * bands * Math.PI * 2) * amount * Math.abs(x) * 4;
    p.setX(i, x + Math.sign(x) * rib);
  }
  p.needsUpdate = true;
  g.computeVertexNormals();
}
