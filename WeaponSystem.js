export const WEAPONS = {
  pistol: { id: 'pistol', name: 'Pistol', model: 'low-poly_model_1006.glb', magazine: 12, damage: 34, range: 60, pellets: 1, fireDelay: 250, speed: 'Normal', speedColor: 'normal', reloadMs: 1500, spread: 0.002, recoil: 0.55, automatic: false, sound: 'shot' },
  shotgun: { id: 'shotgun', name: 'Shotgun', model: 'low-poly_stevens_model_520a.glb', magazine: 6, damage: 14, range: 18, pellets: 8, fireDelay: 800, speed: 'Slow', speedColor: 'slow', reloadMs: 1900, spread: 0.105, recoil: 1.35, automatic: false, sound: 'shotgun' },
  minigun: { id: 'minigun', name: 'Minigun', model: 'low-poly_m134_minigun.glb', magazine: 120, damage: 8, range: 50, pellets: 1, fireDelay: 85, speed: 'Fast', speedColor: 'fast', reloadMs: 2800, spread: 0.012, recoil: 0.32, automatic: true, sound: 'minigun' },
};

export class WeaponSystem {
  constructor(label, audio, getPosition, kind = 'pistol') {
    this.label = label;
    this.audio = audio;
    this.getPosition = getPosition;
    this.lastShotAt = -Infinity;
    this.reloading = false;
    this.fireHeld = false;
    this.reloadTimer = 0;
    this.setWeapon(kind);
  }

  setWeapon(kind) {
    if (!WEAPONS[kind]) return false;
    window.clearTimeout(this.reloadTimer);
    this.reloadTimer = 0;
    this.kind = kind;
    this.spec = WEAPONS[kind];
    this.ammo = this.spec.magazine;
    this.reloading = false;
    this.lastShotAt = -Infinity;
    this.updateLabel();
    return true;
  }

  update() {
    if (this.fireHeld && this.spec.automatic && !this.reloading) this.shoot();
  }

  shoot() {
    if (this.reloading) return false;
    const now = performance.now();
    if (now - this.lastShotAt < this.spec.fireDelay) return false;
    if (this.ammo <= 0) { this.reload(); return false; }
    this.lastShotAt = now;
    this.ammo -= 1;
    this.audio?.playAt(this.spec.sound, this.getPosition(), this.kind === 'minigun' ? 0.085 : 0.26, this.kind === 'minigun' ? 3.2 : 1, this.kind === 'minigun' ? 0.085 : undefined);
    this.onShot?.(this.spec);
    this.updateLabel();
    if (this.ammo === 0) this.reload();
    return true;
  }

  reload() {
    if (this.reloading || this.ammo === this.spec.magazine) return;
    this.reloading = true;
    this.fireHeld = false;
    this.updateLabel();
    this.audio?.playAt('reload', this.getPosition(), 0.16, 1.2);
    this.onReload?.();
    this.reloadTimer = window.setTimeout(() => {
      this.ammo = this.spec.magazine;
      this.reloading = false;
      this.reloadTimer = 0;
      this.updateLabel();
    }, this.spec.reloadMs);
  }

  updateLabel() {
    this.label.textContent = this.reloading ? 'Reloading...' : `AMMO ${this.ammo}/${this.spec.magazine}`;
  }
}
