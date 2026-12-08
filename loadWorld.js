import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fetchAssetArrayBuffer } from './AssetLoader.js';

const MAP_URL = new URL('./low_poly_industrial_zone.glb', import.meta.url);

export async function loadWorld(scene, onProgress = () => {}) {
  const data = await fetchAssetArrayBuffer(MAP_URL, onProgress);
  const gltf = await new GLTFLoader().parseAsync(data, new URL('.', MAP_URL).href);
  const map = gltf.scene;
  // The GLB already carries its Z-up to Y-up conversion in its node transforms.
  map.traverse((object) => {
    if (!object.isMesh) return;
    object.castShadow = false;
    object.receiveShadow = true;
    object.frustumCulled = true;
    if (object.material) {
      object.material.side = THREE.DoubleSide;
    }
  });
  scene.add(map);
  map.updateMatrixWorld(true);
  map.traverse((object) => {
    if (!object.isMesh || !object.geometry) return;
    if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
    const worldScale = object.getWorldScale(new THREE.Vector3());
    const size = object.geometry.boundingSphere.radius * Math.max(worldScale.x, worldScale.y, worldScale.z);
    object.castShadow = size >= 1.6;
  });

  const bounds = new THREE.Box3().setFromObject(map);
  const floorRay = new THREE.Raycaster();
  floorRay.far = 1000;
  const normalMatrix = new THREE.Matrix3();
  const groundNormal = new THREE.Vector3();
  const ceilingRay = new THREE.Raycaster();
  ceilingRay.far = 5;
  let buildProvider = null;
  const surfaceAt = (x, z, fromY) => {
    floorRay.set(new THREE.Vector3(x, fromY, z), new THREE.Vector3(0, -1, 0));
    const hits = floorRay.intersectObject(map, true);
    for (const hit of hits) {
      if (!hit.face) continue;
      normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      groundNormal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
      if (Math.abs(groundNormal.y) > 0.88) return { y: hit.point.y, normalY: Math.abs(groundNormal.y) };
    }
    return null;
  };
  const ceilingAt = (x, z, headY) => {
    ceilingRay.set(new THREE.Vector3(x, headY, z), new THREE.Vector3(0, 1, 0));
    for (const hit of ceilingRay.intersectObject(map, true)) {
      if (!hit.face) continue;
      normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      groundNormal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
      if (Math.abs(groundNormal.y) > 0.7) return hit.point.y;
    }
    return null;
  };
  return {
    map,
    bounds,
    setBuildProvider(provider) { buildProvider = provider || null; },
    floorHeightAt(x, z, fromY) {
      const mapFloor = surfaceAt(x, z, fromY)?.y ?? null;
      const buildFloor = buildProvider?.floorHeightAt(x, z, fromY) ?? null;
      if (mapFloor == null) return buildFloor;
      if (buildFloor == null) return mapFloor;
      return Math.max(mapFloor, buildFloor);
    },
    ceilingHeightAt(x, z, headY) {
      const mapCeiling = ceilingAt(x, z, headY);
      const buildCeiling = buildProvider?.ceilingHeightAt(x, z, headY) ?? null;
      if (mapCeiling == null) return buildCeiling;
      if (buildCeiling == null) return mapCeiling;
      return Math.min(mapCeiling, buildCeiling);
    },
    isIndoor(x, z, feetY) {
      const origin = new THREE.Vector3(x, feetY + 1.35, z);
      ceilingRay.set(origin, new THREE.Vector3(0, 1, 0));
      return ceilingRay.intersectObject(map, true).some((hit) => {
        if (!hit.face) return false;
        normalMatrix.getNormalMatrix(hit.object.matrixWorld);
        groundNormal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
        return Math.abs(groundNormal.y) > 0.7 && hit.distance < 6;
      });
    },
    canMove(fromX, fromZ, feetY, dx, dz, radius) {
      const distance = Math.hypot(dx, dz);
      if (!distance) return true;
      const start = new THREE.Vector3(fromX, feetY + 1.0, fromZ);
      const direction = new THREE.Vector3(dx / distance, 0, dz / distance);
      const wallRay = new THREE.Raycaster(start, direction, 0.08, distance + radius);
      if (buildProvider?.canMove(fromX, fromZ, feetY, dx, dz, radius) === false) return false;
      return !wallRay.intersectObject(map, true).some((hit) => Math.abs(hit.point.y - start.y) < 0.85);
    },
    findSpawn() {
      let best = null;
      const step = 10;
      const centerX = (bounds.min.x + bounds.max.x) * 0.5;
      const centerZ = (bounds.min.z + bounds.max.z) * 0.5;
      for (let x = bounds.min.x + 5; x < bounds.max.x - 5; x += step) {
        for (let z = bounds.min.z + 5; z < bounds.max.z - 5; z += step) {
          const ground = surfaceAt(x, z, bounds.max.y + 30);
          if (!ground || ground.y < bounds.min.y + 3 || ground.y > bounds.max.y - 2) continue;
          const clear = [
            this.canMove(x, z, ground.y, 1.5, 0, 0.55),
            this.canMove(x, z, ground.y, -1.5, 0, 0.55),
            this.canMove(x, z, ground.y, 0, 1.5, 0.55),
            this.canMove(x, z, ground.y, 0, -1.5, 0.55),
          ].filter(Boolean).length;
          const centerDistance = Math.hypot(x - centerX, z - centerZ);
          const score = clear * 10 + ground.normalY * 4 - centerDistance * 0.015 - Math.abs(ground.y) * 0.005;
          if (!best || score > best.score) best = { x, z, y: ground.y, score };
          if (clear === 4 && centerDistance < 8) return { x, z, y: ground.y };
        }
      }
      return best;
    },
  };
}
