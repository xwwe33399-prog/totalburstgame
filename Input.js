export class Input {
  constructor() {
    this.keys = new Set();
    this.jumpPressed = false;
    this.viewPressed = false;
    this.reloadPressed = false;
    this.slidePressed = false;
    this.blocked = false;
    addEventListener('keydown', (event) => {
      if (this.blocked) return;
      if (event.target instanceof HTMLElement && event.target.isContentEditable) return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyR', 'Escape'].includes(event.code)) event.preventDefault();
      if (event.code === 'Space' && !event.repeat) this.jumpPressed = true;
      if (event.code === 'KeyZ' && !event.repeat) this.viewPressed = true;
      if (event.code === 'KeyR' && !event.repeat) this.reloadPressed = true;
      if (event.code.startsWith('Shift') && !event.repeat) this.slidePressed = true;
      this.keys.add(event.code);
    });
    addEventListener('keyup', (event) => this.keys.delete(event.code));
    addEventListener('blur', () => { this.keys.clear(); this.jumpPressed = false; this.viewPressed = false; this.reloadPressed = false; this.slidePressed = false; });
  }

  get forward() { return Number(this.keys.has('KeyW')) - Number(this.keys.has('KeyS')); }
  get sideways() { return Number(this.keys.has('KeyD')) - Number(this.keys.has('KeyA')); }
  get crouching() { return this.keys.has('ControlLeft') || this.keys.has('ControlRight'); }
  consumeJump() { const pressed = this.jumpPressed; this.jumpPressed = false; return pressed; }
  consumeViewToggle() { const pressed = this.viewPressed; this.viewPressed = false; return pressed; }
  consumeReload() { const pressed = this.reloadPressed; this.reloadPressed = false; return pressed; }
  consumeSlide() { const pressed = this.slidePressed; this.slidePressed = false; return pressed; }
  clear() {
    this.keys.clear();
    this.jumpPressed = false;
    this.viewPressed = false;
    this.reloadPressed = false;
    this.slidePressed = false;
  }

  setBlocked(blocked) { this.blocked = Boolean(blocked); if (this.blocked) this.clear(); }

  clearJump() { this.jumpPressed = false; }
}

