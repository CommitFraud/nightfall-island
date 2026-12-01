import * as THREE from 'three';
import { LOFTS, SHELTERS } from './layout.js';

const TREADS = 12;
const STAIR_WIDTH = 3.2;
const HEIGHT = 3;
const THICKNESS = 0.22;

export function buildingGround(x, z) {
  return LOFTS.some((l) => x > l.left - 0.5 && x < l.right + 0.5
    && Math.abs(z - l.z) < l.width / 2 + 0.4)
    || SHELTERS.some(([cx, cz]) => Math.abs(x - cx) < 4 && Math.abs(z - cz) < 2);
}

export class Buildings {
  slabs = [];
  stairs = [];
  lofts = [];

  constructor(scene, world, tex) {
    const wood = new THREE.MeshStandardMaterial({ map: tex.planks.map, normalMap: tex.planks.normalMap,
      roughnessMap: tex.planks.roughnessMap, aoMap: tex.planks.aoMap, aoMapIntensity: 0.9,
      color: 0xf3e3cd, roughness: 0.84, normalScale: new THREE.Vector2(0.55, 0.55) });
    // Roofing and hardware get the painted-metal set: dents read under the
    // normal map, and the metalness map keeps the paint an insulator so only
    // the worn high points reflect.
    const metal = new THREE.MeshStandardMaterial({ map: tex.metal.map, normalMap: tex.metal.normalMap,
      roughnessMap: tex.metal.roughnessMap, metalnessMap: tex.metal.metalnessMap,
      aoMap: tex.metal.aoMap, aoMapIntensity: 0.7,
      color: 0x8f9a9e, roughness: 0.64, metalness: 0.28 });
    const stone = new THREE.MeshStandardMaterial({ map: tex.flagstones.map, normalMap: tex.flagstones.normalMap,
      roughnessMap: tex.flagstones.roughnessMap, aoMap: tex.flagstones.aoMap, aoMapIntensity: 1,
      color: 0xbdb6a5, roughness: 0.91 });
    const iron = new THREE.MeshStandardMaterial({ map: tex.metal.map, normalMap: tex.metal.normalMap,
      roughnessMap: tex.metal.roughnessMap, metalnessMap: tex.metal.metalnessMap,
      color: 0xa8aaad, metalness: 0.65, roughness: 0.58 });
    const seams = [];
    const roof = (x, y, z, width, depth) => {
      box(x, y, z, width, 0.18, depth, metal);
      for (let offset = -width / 2 + 0.14; offset < width / 2; offset += 0.28) {
        seams.push([x + offset, y + 0.12, z, 0.044, 0.074, depth + 0.05]);
      }
      for (const side of [-1, 1]) {
        seams.push([x, y - 0.06, z + side * depth / 2, width + 0.08, 0.24, 0.09]);
      }
    };
    const box = (x, y, z, w, h, l, material, solid = true) => {
      const geometry = new THREE.BoxGeometry(w, h, l);
      if (material.map) {
        const uv = geometry.attributes.uv;
        const scale = [[l, h], [l, h], [w, l], [w, l], [w, h], [w, h]];
        for (let i = 0; i < uv.count; i++) {
          const [width, height] = scale[Math.floor(i / 4)];
          uv.setXY(i, uv.getX(i) * width * 0.48 + x * 0.17, uv.getY(i) * height * 0.86 + z * 0.13);
        }
      }
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
      if (solid) this.slabs.push(new THREE.Box3(
        new THREE.Vector3(x - w / 2, y - h / 2, z - l / 2),
        new THREE.Vector3(x + w / 2, y + h / 2, z + l / 2)));
    };
    const post = (x, z, top) => {
      const y = world.getHeight(x, z);
      box(x, (y + top) / 2, z, 0.28, top - y, 0.28, stone, false);
      box(x, y + 0.12, z, 0.45, 0.28, 0.45, stone, false);
      seams.push([x, top - 0.14, z, 0.34, 0.13, 0.34]);
      world.addCollider({ x, y, z, r: 0.18, top: top - y });
    };
    for (const loft of LOFTS) {
      const { x0, x1, z, width, left, right } = loft;
      const x = (x0 + x1) / 2;
      const ground = world.getHeight(x, z);
      const top = ground + HEIGHT;
      this.lofts.push({ ...loft, top });
      box(x, top - THICKNESS / 2, z, x1 - x0, THICKNESS, width, wood);
      const roofY = top + 2.85;
      roof(x, roofY, z, 5.5, width + 0.3);
      for (const dx of [-2.45, 2.45]) {
        for (const side of [-1, 1]) {
          box(x + dx, (roofY + top) / 2, z + side * (width / 2 - 0.1), 0.18, roofY - top, 0.18, wood);
        }
      }
      for (const edge of [x0, x1]) {
        const side = edge === x0 ? -1 : 1;
        const foot = side < 0 ? left : right;
        const length = Math.abs(edge - foot);
        const bottom = world.getHeight(foot, z);
        const treads = Math.max(TREADS, Math.ceil((top - bottom) / 0.24));
        for (let n = 0; n < treads; n++) {
          const t = (n + 1) / treads;
          const tread = bottom + (top - bottom) * t;
          const foundation = Math.min(ground, bottom) - 0.35;
          box(foot - side * length * (t - 0.5 / treads),
            (tread + foundation) / 2, z, length / treads, tread - foundation, STAIR_WIDTH, wood);
          this.stairs.push(this.slabs.at(-1));
          seams.push([foot - side * length * (t - 0.08 / treads), tread + 0.012, z, 0.038, 0.023, STAIR_WIDTH]);
        }
        for (const sign of [-1, 1]) post(edge - side * 0.35, z + sign * (width / 2 - 0.25), top);
      }
    }
    // Roofed shelters leave the main courtyard routes and barricades open.
    for (const [x, z] of SHELTERS) {
      const top = world.getHeight(x, z) + 3.1;
      roof(x, top, z, 7.5, 3.4);
      for (const dx of [-3.4, 3.4]) {
        for (const dz of [-1.4, 1.4]) post(x + dx, z + dz, top);
      }
    }
    const trim = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), iron, seams.length);
    const piece = new THREE.Object3D();
    seams.forEach(([x, y, z, width, height, depth], i) => {
      piece.position.set(x, y, z);
      piece.scale.set(width, height, depth);
      piece.updateMatrix();
      trim.setMatrixAt(i, piece.matrix);
      trim.setColorAt(i, new THREE.Color(i % 7 === 0 ? 0x906a56 : 0xaeb0ad));
    });
    trim.receiveShadow = true;
    scene.add(trim);
    this.ray = new THREE.Ray();
    this.hit = new THREE.Vector3();
  }

  blockStairSides(pos, oldX, oldZ, radius) {
    for (const step of this.stairs) {
      if (step.max.y <= pos.y + 0.34) continue;
      const toe = Math.min(radius, 0.19);
      const x0 = step.min.x - toe, x1 = step.max.x + toe;
      const z0 = step.min.z - radius, z1 = step.max.z + radius;
      if (oldZ > z0 && oldZ < z1) {
        if (oldX <= x0 && pos.x > x0) pos.x = x0;
        else if (oldX >= x1 && pos.x < x1) pos.x = x1;
      }
      if (pos.x > x0 && pos.x < x1) {
        if (oldZ <= z0 && pos.z > z0) pos.z = z0;
        else if (oldZ >= z1 && pos.z < z1) pos.z = z1;
      }
    }
  }

  floorAt(x, z, feet, ground) {
    let floor = ground;
    for (const slab of this.slabs) {
      if (x >= slab.min.x && x <= slab.max.x && z >= slab.min.z && z <= slab.max.z
          && slab.max.y <= feet + 0.34) floor = Math.max(floor, slab.max.y);
    }
    return floor;
  }

  onStairs(pos, ground) {
    return this.stairs.some((step) => pos.x >= step.min.x && pos.x <= step.max.x
      && pos.z >= step.min.z && pos.z <= step.max.z && Math.abs(ground - step.max.y) < 0.025);
  }

  ceilingAt(x, z, head) {
    let ceiling = Infinity;
    for (const slab of this.slabs) {
      if (x >= slab.min.x && x <= slab.max.x && z >= slab.min.z && z <= slab.max.z
          && slab.min.y >= head) ceiling = Math.min(ceiling, slab.min.y);
    }
    return ceiling;
  }

  raycast(origin, direction, limit) {
    this.ray.set(origin, direction);
    for (const slab of this.slabs) {
      if (this.ray.intersectBox(slab, this.hit)) limit = Math.min(limit, origin.distanceTo(this.hit));
    }
    return limit;
  }

  route(from, to) {
    const elevated = (p) => this.lofts.find((l) =>
      p.y > l.top - HEIGHT + 0.4 && p.x >= l.left && p.x <= l.right
      && Math.abs(p.z - l.z) <= l.width / 2);
    const source = elevated(from), target = elevated(to);
    if (source === target) {
      if (source && from.x < source.x0 && to.x >= source.x0) return { x: source.x0 + 0.2, z: source.z };
      if (source && from.x > source.x1 && to.x <= source.x1) return { x: source.x1 - 0.2, z: source.z };
      return null;
    }
    const loft = source || target;
    const left = from.x < (loft.x0 + loft.x1) / 2;
    const edge = left ? loft.x0 : loft.x1;
    const side = left ? -1 : 1;
    const foot = left ? loft.left : loft.right;
    if (source) {
      if (Math.abs(from.z - loft.z) > 0.75 && (from.x - edge) * side < 0.5) return { x: edge, z: loft.z };
      return { x: foot + side * 0.5, z: loft.z };
    }
    if (Math.abs(from.x - foot) < 0.85 && Math.abs(from.z - loft.z) < 0.85) return { x: edge, z: loft.z };
    return { x: foot, z: loft.z };
  }
}
