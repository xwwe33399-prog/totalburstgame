import * as THREE from 'three';

export class RainEffect {
  constructor(scene, camera, count = 420) {
    this.camera = camera;
    this.count = count;
    const positions = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) this.resetDrop(positions, i, true);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.material = new THREE.LineBasicMaterial({ color: 0xc3d2db, transparent: true, opacity: 0.19, depthWrite: false });
    this.streaks = new THREE.LineSegments(geometry, this.material);
    this.streaks.frustumCulled = false;
    scene.add(this.streaks);
  }

  resetDrop(positions, index, initial = false) {
    const offset = index * 6;
    const x = (Math.random() - 0.5) * 44;
    const z = (Math.random() - 0.5) * 44;
    const y = initial ? Math.random() * 30 - 7 : 20 + Math.random() * 14;
    positions[offset] = x;
    positions[offset + 1] = y;
    positions[offset + 2] = z;
    positions[offset + 3] = x - 0.08;
    positions[offset + 4] = y - 0.85;
    positions[offset + 5] = z - 0.02;
  }

  update(dt, indoors) {
    this.streaks.visible = !indoors;
    if (indoors) return;
    this.streaks.position.copy(this.camera.position);
    const positions = this.streaks.geometry.attributes.position.array;
    for (let i = 0; i < this.count; i++) {
      const offset = i * 6;
      const y = positions[offset + 1] - 28 * dt;
      if (y < -8) {
        this.resetDrop(positions, i);
      } else {
        positions[offset + 1] = y;
        positions[offset + 4] = y - 0.85;
      }
    }
    this.streaks.geometry.attributes.position.needsUpdate = true;
  }

  dispose() {
    this.streaks.geometry.dispose();
    this.material.dispose();
  }
}

