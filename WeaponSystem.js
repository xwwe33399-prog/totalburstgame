const MAGAZINE_SIZE = 12;
const FIRE_DELAY_MS = 100;
const RELOAD_TIME_MS = 1500;

export class WeaponSystem {
  constructor(label, audio, getPosition) {
    this.label = label;
    this.audio = audio;
    this.getPosition = getPosition;
    this.ammo = MAGAZINE_SIZE;
    this.reloading = false;
    this.lastShotAt = -Infinity;
    this.updateLabel();
  }

  shoot() {
    if (this.reloading) return;
    const now = performance.now();
    if (now - this.lastShotAt < FIRE_DELAY_MS) return;
    this.lastShotAt = now;
    if (this.ammo <= 0) {
      this.reload();
      return;
    }
    this.ammo -= 1;
    this.audio?.playAt('shot', this.getPosition(), 0.26);
    this.onShot?.();
    this.updateLabel();
    if (this.ammo === 0) this.reload();
  }

  reload() {
    if (this.reloading || this.ammo === MAGAZINE_SIZE) return;
    this.reloading = true;
    this.updateLabel();
    this.audio?.playAt('reload', this.getPosition(), 0.16, 1.2);
    this.onReload?.();
    window.setTimeout(() => {
      this.ammo = MAGAZINE_SIZE;
      this.reloading = false;
      this.updateLabel();
    }, RELOAD_TIME_MS);
  }

  updateLabel() {
    this.label.textContent = this.reloading ? 'Reloading...' : `AMMO ${this.ammo}/${MAGAZINE_SIZE}`;
  }
}

