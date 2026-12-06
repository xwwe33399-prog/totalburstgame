import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { WEAPONS } from './WeaponSystem.js';
import { fetchAssetArrayBuffer } from './AssetLoader.js';

const loader = new GLTFLoader();
const models = new Map();

async function loadAsset(kind, onProgress = () => {}) {
  if (!models.has(kind)) {
    const url = new URL(`./${WEAPONS[kind].model}`, import.meta.url);
    models.set(kind, fetchAssetArrayBuffer(url, onProgress)
      .then((data) => loader.parseAsync(data, new URL('.', url).href))
      .then((gltf) => gltf.scene));
  }
  return models.get(kind);
}

export async function preloadWeaponAssets(onProgress = () => {}) {
  await Promise.all(Object.keys(WEAPONS).map((kind) => loadAsset(kind, (progress) => onProgress(kind, progress))));
}

export async function loadWeapon(camera, kind = 'pistol') {
  camera.children.filter((child) => child.userData.isWeaponModel).forEach((child) => camera.remove(child));
  const source = await loadAsset(kind);
  const model = SkeletonUtils.clone(source);
  const nonModelNodes = [];
  model.traverse((object) => {
    if (object.isLight || object.isCamera) nonModelNodes.push(object);
  });
  nonModelNodes.forEach((object) => object.removeFromParent());
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const longestSide = Math.max(size.x, size.y, size.z, 0.000001);
  const targetLength = kind === 'minigun' ? 0.92 : kind === 'shotgun' ? 0.96 : 0.8;
  const center = box.getCenter(new THREE.Vector3());
  const weapon = new THREE.Group();
  weapon.name = `${kind}-view-model`;
  const pivot = new THREE.Group();
  pivot.position.copy(center).negate();
  pivot.add(model);
  weapon.add(pivot);
  weapon.scale.setScalar(Math.min(1, targetLength / longestSide));
  weapon.rotation.y = kind === 'minigun' ? -Math.PI / 2 : Math.PI / 2;
  const positions = {
    pistol: [0.34, -0.27, -0.55],
    shotgun: [0.38, -0.29, -0.60],
    minigun: [0.42, -0.34, -0.62],
  };
  weapon.position.set(...positions[kind]);
  weapon.userData.isWeaponModel = true;
  weapon.userData.basePosition = weapon.position.clone();
  weapon.userData.baseRotationY = weapon.rotation.y;
  weapon.userData.recoil = 0;
  weapon.userData.bobTime = 0;
  weapon.userData.kind = kind;
  weapon.traverse((object) => {
    object.visible = true;
    object.layers.set(0);
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
      object.frustumCulled = false;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!material) continue;
        material.side = THREE.DoubleSide;
        material.needsUpdate = true;
      }
    }
  });
  camera.add(weapon);
  return weapon;
}

export function animateWeapon(weapon, dt, player) {
  if (!weapon) return;
  const data = weapon.userData;
  data.bobTime += dt;
  data.recoil *= Math.exp(-13 * dt);
  if (data.wasGrounded === undefined) data.wasGrounded = player.grounded;
  if (data.wasGrounded && !player.grounded) data.jumpLift = Math.max(data.jumpLift || 0, 0.025);
  if (!data.wasGrounded && player.grounded) data.landDip = -0.075;
  data.wasGrounded = player.grounded;
  data.jumpLift = THREE.MathUtils.damp(data.jumpLift || 0, player.grounded ? 0 : 0.115, 9, dt);
  data.landDip = (data.landDip || 0) * Math.exp(-17 * dt);
  const moving = player.isMoving && player.grounded && !player.isSliding;
  const bob = moving ? Math.sin(data.bobTime * 10) : 0;
  const sway = moving ? Math.sin(data.bobTime * 5) : 0;
  const aimOffset = player.isAiming ? -0.09 : 0;
  weapon.position.x = data.basePosition.x + sway * 0.006 - (player.isAiming ? 0.11 : 0);
  weapon.position.y = data.basePosition.y + bob * 0.008 + data.recoil * 0.065 + aimOffset + data.jumpLift + data.landDip;
  weapon.position.z = data.basePosition.z + data.recoil * 0.085 + (player.isAiming ? -0.09 : 0);
  weapon.rotation.y = data.baseRotationY + sway * 0.008;
  weapon.rotation.x = -data.recoil * 0.06;
}

