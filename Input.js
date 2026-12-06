const DEFAULTS = {
  forward: 'KeyW', backward: 'KeyS', left: 'KeyA', right: 'KeyD',
  jump: 'Space', crouch: 'ControlLeft', slide: 'ShiftLeft', reload: 'KeyR',
  view: 'KeyZ', chat: 'Enter', shootKey: 'KeyK', aimKey: 'KeyL',
};

export class Input {
  constructor() {
    this.keys = new Set();
    this.jumpPressed = false;
    this.viewPressed = false;
    this.reloadPressed = false;
    this.slidePressed = false;
    this.blocked = false;
    this.bindings = { ...DEFAULTS };
    this.mouseBindings = { shoot: 'Mouse0', aim: 'Mouse2' };
    try {
      const saved = JSON.parse(localStorage.getItem('totalburst.keybinds') || '{}');
      for (const [action, code] of Object.entries(saved.keys || {})) if (action in DEFAULTS && typeof code === 'string') this.bindings[action] = code;
      for (const action of ['shoot', 'aim']) if (['Mouse0', 'Mouse1', 'Mouse2'].includes(saved.mouse?.[action])) this.mouseBindings[action] = saved.mouse[action];
    } catch {}
    addEventListener('keydown', (event) => {
      if (this.blocked || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target?.isContentEditable) return;
      const action = this.actionForCode(event.code);
      if (!action) return;
      if (['forward', 'backward', 'left', 'right', 'jump', 'reload', 'slide', 'shootKey', 'aimKey'].includes(action)) event.preventDefault();
      if (action === 'jump' && !event.repeat) this.jumpPressed = true;
      if (action === 'view' && !event.repeat) this.viewPressed = true;
      if (action === 'reload' && !event.repeat) this.reloadPressed = true;
      if (action === 'slide' && !event.repeat) this.slidePressed = true;
      this.keys.add(action);
    });
    addEventListener('keyup', (event) => {
      const action = this.actionForCode(event.code);
      if (action) this.keys.delete(action);
    });
    addEventListener('blur', () => this.clear());
  }

  actionForCode(code) { return Object.keys(this.bindings).find((action) => this.bindings[action] === code) || null; }
  matches(action, code) { return this.bindings[action] === code; }
  mouseMatches(action, button) { return this.mouseBindings[action] === `Mouse${button}`; }
  get forward() { return Number(this.keys.has('forward')) - Number(this.keys.has('backward')); }
  get sideways() { return Number(this.keys.has('right')) - Number(this.keys.has('left')); }
  get crouching() { return this.keys.has('crouch'); }
  consumeJump() { const pressed = this.jumpPressed; this.jumpPressed = false; return pressed; }
  consumeViewToggle() { const pressed = this.viewPressed; this.viewPressed = false; return pressed; }
  consumeReload() { const pressed = this.reloadPressed; this.reloadPressed = false; return pressed; }
  consumeSlide() { const pressed = this.slidePressed; this.slidePressed = false; return pressed; }
  setKeybind(action, code) {
    if (!(action in DEFAULTS) || typeof code !== 'string' || (this.bindings[action] !== code && Object.values(this.bindings).includes(code))) return false;
    this.bindings[action] = code;
    this.save();
    return true;
  }
  setMousebind(action, button) {
    if (!['shoot', 'aim'].includes(action) || ![0, 1, 2].includes(button)) return false;
    const code = `Mouse${button}`;
    if (Object.entries(this.mouseBindings).some(([key, value]) => key !== action && value === code)) return false;
    this.mouseBindings[action] = code;
    this.save();
    return true;
  }
  save() { try { localStorage.setItem('totalburst.keybinds', JSON.stringify({ keys: this.bindings, mouse: this.mouseBindings })); } catch {} }
  clear() { this.keys.clear(); this.jumpPressed = false; this.viewPressed = false; this.reloadPressed = false; this.slidePressed = false; }
  setBlocked(blocked) { this.blocked = Boolean(blocked); if (this.blocked) this.clear(); }
  clearJump() { this.jumpPressed = false; }
}
