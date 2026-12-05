import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const WEAPON_URL = new URL('./low-poly_model_1006.glb', import.meta.url);

export async function loadWeapon(camera) {
  const gltf = await new GLTFLoader().loadAsync(WEAPON_URL.href);
  const weapon = gltf.scene;
  weapon.scale.setScalar(0.055);
  weapon.rotation.y = Math.PI / 2;
  weapon.position.set(0.34, -0.27, -0.55);
  weapon.userData.basePosition = weapon.position.clone();
  weapon.userData.baseRotationY = weapon.rotation.y;
  weapon.userData.recoil = 0;
  weapon.userData.bobTime = 0;
  weapon.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = false;
      object.receiveShadow = false;
    }
  });
  camera.add(weapon);
  return weapon;
}

export function animateWeapon(weapon, dt, player) {
  if (!weapon) return;
  const data = weapon.userData;
  data.bobTime += dt;
  data.recoil *= Math.exp(-15 * dt);
  const moving = player.isMoving && player.grounded && !player.isSliding;
  const bob = moving ? Math.sin(data.bobTime * 10) : 0;
  const sway = moving ? Math.sin(data.bobTime * 5) : 0;
  weapon.position.x = data.basePosition.x + sway * 0.006;
  weapon.position.y = data.basePosition.y + bob * 0.008 + data.recoil * 0.055;
  weapon.position.z = data.basePosition.z + data.recoil * 0.075;
  weapon.rotation.y = data.baseRotationY + sway * 0.008;
  weapon.rotation.x = -data.recoil * 0.045;
}

