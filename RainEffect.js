import * as THREE from 'three';

export class RainEffect {
  constructor(scene, camera, count = 420) {
    this.camera = camera;
    this.count = count;
    this.intensity = 0;
    this.targetIntensity = 0;
    this.isRaining = false;
    this.weatherRemaining = 0;
    const positions = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) this.resetDrop(positions, i, true);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.material = new THREE.LineBasicMaterial({ color: 0xc3d2db, transparent: true, opacity: 0, depthWrite: false });
    this.streaks = new THREE.LineSegments(geometry, this.material);
    this.streaks.frustumCulled = false;
    scene.add(this.streaks);

    this.drops = [];
    this.dropSpawnTimer = 0;
    this.dropCanvas = document.createElement('canvas');
    this.dropCanvas.id = 'rain-droplets';
    this.dropCanvas.setAttribute('aria-hidden', 'true');
    this.dropCanvas.style.pointerEvents = 'none';
    document.querySelector('#game')?.appendChild(this.dropCanvas);
    this.dropContext = this.dropCanvas.getContext('2d', { alpha: true });
    this.resizeDrops = () => this.resizeDropCanvas();
    this.resizeDropCanvas();
    addEventListener('resize', this.resizeDrops);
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
    if (!enabled) {
      this.streaks.visible = false;
      this.dropCanvas.hidden = true;
      this.drops.length = 0;
    }
  }

  resizeDropCanvas() {
    if (!this.dropCanvas || !this.dropContext) return;
    this.dropWidth = innerWidth;
    this.dropHeight = innerHeight;
    const ratio = Math.min(devicePixelRatio || 1, 1.5);
    this.dropCanvas.width = Math.round(this.dropWidth * ratio);
    this.dropCanvas.height = Math.round(this.dropHeight * ratio);
    this.dropContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  drawDroplets(dt, visible) {
    const ctx = this.dropContext;
    if (!ctx) return;
    this.dropCanvas.hidden = !visible;
    if (!visible) {
      this.drops.length = 0;
      ctx.clearRect(0, 0, this.dropWidth, this.dropHeight);
      return;
    }

    this.dropSpawnTimer += dt * (4 + 8 * this.intensity);
    while (this.dropSpawnTimer >= 1 && this.drops.length < 24) {
      this.dropSpawnTimer -= 1;
      const size = 3 + Math.random() * 6;
      this.drops.push({
        x: 8 + Math.random() * Math.max(1, this.dropWidth - 16),
        y: Math.random() * this.dropHeight,
        size,
        speed: 10 + Math.random() * 22,
        drift: (Math.random() - 0.5) * 6,
        age: 0,
      });
    }

    ctx.clearRect(0, 0, this.dropWidth, this.dropHeight);
    for (let i = this.drops.length - 1; i >= 0; i -= 1) {
      const drop = this.drops[i];
      drop.age += dt;
      if (drop.age >= 1) {
        this.drops.splice(i, 1);
        continue;
      }
      drop.y += drop.speed * dt;
      drop.x += drop.drift * dt;
      const fade = Math.min(1, drop.age * 6) * (1 - drop.age);
      const r = drop.size;
      ctx.globalAlpha = fade * 0.62;
      ctx.beginPath();
      ctx.moveTo(drop.x, drop.y - r);
      ctx.lineTo(drop.x + r * 0.48, drop.y - r * 0.18);
      ctx.lineTo(drop.x + r * 0.42, drop.y + r * 0.48);
      ctx.lineTo(drop.x, drop.y + r);
      ctx.lineTo(drop.x - r * 0.42, drop.y + r * 0.48);
      ctx.lineTo(drop.x - r * 0.48, drop.y - r * 0.18);
      ctx.closePath();
      ctx.fillStyle = 'rgba(177, 211, 231, 0.24)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(230, 243, 250, 0.72)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  update(dt, indoors, nightFactor = 0, hour = 12) {
    const broadDaylight = hour >= 10 && hour < 16;
    if (broadDaylight) {
      this.isRaining = false;
      this.weatherRemaining = 0;
      this.targetIntensity = 0;
    } else {
      this.weatherRemaining -= dt;
      if (this.weatherRemaining <= 0) {
        this.isRaining = !this.isRaining;
        this.weatherRemaining = this.isRaining
          ? 72 + Math.random() * 78
          : 8 + Math.random() * 16;
        this.targetIntensity = this.isRaining
          ? 0.82 + THREE.MathUtils.clamp(nightFactor, 0, 1) * 0.16
          : 0;
      }
    }
    this.intensity = THREE.MathUtils.damp(this.intensity, this.targetIntensity, 0.48, dt);
    this.material.opacity = 0.3 * this.intensity;
    this.streaks.visible = this.qualityEnabled !== false && !indoors && this.intensity > 0.015;
    if (this.streaks.visible) {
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
    }
    this.drawDroplets(dt, this.qualityEnabled !== false && !indoors && this.intensity > 0.06);
    return this.intensity;
  }

  dispose() {
    removeEventListener('resize', this.resizeDrops);
    this.dropCanvas?.remove();
    this.streaks.geometry.dispose();
    this.material.dispose();
  }
}

