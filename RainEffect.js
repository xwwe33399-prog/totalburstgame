import * as THREE from 'three';

export class RainEffect {
  constructor(scene, camera, count = 420) {
    this.camera = camera;
    this.count = count;
    this.intensity = 0;
    this.targetIntensity = 0;
    this.rainRemaining = 0;
    this.checkIn = 8 + Math.random() * 18;
    const positions = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) this.resetDrop(positions, i, true);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.material = new THREE.LineBasicMaterial({ color: 0xc3d2db, transparent: true, opacity: 0, depthWrite: false });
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

  setQualityEnabled(enabled) {
    this.qualityEnabled = enabled;
    if (!enabled) this.streaks.visible = false;
  }

  update(dt, indoors, nightFactor = 0) {
    this.checkIn -= dt;
    if (this.checkIn <= 0) {
      this.checkIn = 22 + Math.random() * 34;
      if (this.rainRemaining <= 0) {
        const chance = 0.07 + THREE.MathUtils.clamp(nightFactor, 0, 1) * 0.42;
        if (Math.random() < chance) {
          this.rainRemaining = 18 + Math.random() * 36;
          this.targetIntensity = 0.72 + Math.random() * 0.28;
        }
      }
    }
    if (this.rainRemaining > 0) {
      this.rainRemaining = Math.max(0, this.rainRemaining - dt);
      if (this.rainRemaining === 0) this.targetIntensity = 0;
    }
    this.intensity = THREE.MathUtils.damp(this.intensity, this.targetIntensity, 0.32, dt);
    this.material.opacity = 0.19 * this.intensity;
    this.streaks.visible = this.qualityEnabled !== false && !indoors && this.intensity > 0.015;
    if (!this.streaks.visible) return this.intensity;
    this.streaks.position.copy(this.camera.position);
    const positions = this.streaks.geometry.attributes.position.array;
    for (let i = 0; i < this.count; i++) {
      const offset = i * 6;
      const y = positions[offset + 1] - (18 + 22 * this.intensity) * dt;
      if (y < -8) this.resetDrop(positions, i);
      else {
        positions[offset + 1] = y;
        positions[offset + 4] = y - 0.85;
      }
    }
    this.streaks.geometry.attributes.position.needsUpdate = true;
    return this.intensity;
  }

  dispose() {
    this.streaks.geometry.dispose();
    this.material.dispose();
  }
}
