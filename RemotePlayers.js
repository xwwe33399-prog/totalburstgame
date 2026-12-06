import * as THREE from 'three';

export class RemotePlayers {
  constructor(scene, avatarTexture) {
    this.scene = scene;
    this.avatarTexture = avatarTexture;
    this.players = new Map();
    this.avatarTextures = new Map();
    this.loader = new THREE.TextureLoader();
    this.loader.setCrossOrigin('anonymous');
    this.lighting = 1;
  }

  setLighting(value) {
    if (Math.abs(value - this.lighting) < 0.008) return;
    this.lighting = value;
    for (const remote of this.players.values()) remote.sprite.material.color.setScalar(value);
  }

  updateState(state) {
    if (!state?.user_id || !Number.isFinite(state.x) || !Number.isFinite(state.y) || !Number.isFinite(state.z)) return;
    let remote = this.players.get(state.user_id);
    if (!remote) {
      const material = new THREE.SpriteMaterial({ map: this.avatarTexture, transparent: true });
      material.color.setScalar(this.lighting);
      const sprite = new THREE.Sprite(material);
      sprite.layers.set(0);
      sprite.scale.set(1.6, 2.1, 1);
      this.scene.add(sprite);
      const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.58, 18), new THREE.MeshBasicMaterial({ color: 0x101010, transparent: true, opacity: 0.28, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2;
      this.scene.add(shadow);
      remote = { sprite, shadow, state: null, target: new THREE.Vector3(), samples: [] };
      this.players.set(state.user_id, remote);
    }
    if (state.avatar_url && remote.avatarUrl !== state.avatar_url) this.updateAvatar(state.user_id, state.avatar_url);
    remote.state = state;
    const receivedAt = performance.now();
    remote.samples.push({ receivedAt, x: state.x, y: state.y, z: state.z, crouching: Boolean(state.crouching || state.sliding) });
    if (remote.samples.length > 12) remote.samples.shift();
    const height = state.crouching || state.sliding ? 1.35 : 2.1;
    remote.target.set(state.x, state.y + height * 0.5, state.z);
  }

  updateAvatar(id, url) {
    const remote = this.players.get(id);
    if (!url || remote?.avatarUrl === url) return;
    if (remote) remote.avatarUrl = url;
    const cached = this.avatarTextures.get(url);
    if (cached) {
      if (remote) this.applyAvatarTexture(remote, cached);
      return;
    }
    this.avatarTextures.set(url, null);
    this.loader.load(url, (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.avatarTextures.set(url, texture);
      const current = this.players.get(id);
      if (current?.avatarUrl === url) this.applyAvatarTexture(current, texture);
    }, undefined, (error) => {
      this.avatarTextures.delete(url);
      console.warn('Could not load player avatar:', error);
    });
  }

  applyAvatarTexture(remote, texture) {
    remote.sprite.material.map = texture;
    remote.sprite.material.needsUpdate = true;
    const image = texture.image;
    const aspect = image?.width && image?.height ? image.width / image.height : 0.76;
    remote.sprite.scale.x = THREE.MathUtils.clamp(remote.sprite.scale.y * aspect, 0.55, 2.4);
  }

  setPresent(ids) {
    for (const [id, remote] of this.players) {
      if (!ids.has(id)) {
        this.scene.remove(remote.sprite);
        this.scene.remove(remote.shadow);
        remote.sprite.material.dispose();
        remote.shadow.material.dispose();
        this.players.delete(id);
      }
    }
  }

  update(delta) {
    const now = performance.now();
    const renderAt = now - 85;
    for (const remote of this.players.values()) {
      const samples = remote.samples;
      if (!samples.length) continue;
      let before = samples[0];
      let after = null;
      for (let index = 1; index < samples.length; index += 1) {
        if (samples[index].receivedAt >= renderAt) {
          after = samples[index];
          before = samples[index - 1];
          break;
        }
        before = samples[index];
      }
      let x = before.x, y = before.y, z = before.z;
      let crouching = before.crouching;
      if (after && after.receivedAt > before.receivedAt) {
        const t = THREE.MathUtils.clamp((renderAt - before.receivedAt) / (after.receivedAt - before.receivedAt), 0, 1);
        x = THREE.MathUtils.lerp(before.x, after.x, t);
        y = THREE.MathUtils.lerp(before.y, after.y, t);
        z = THREE.MathUtils.lerp(before.z, after.z, t);
        crouching = t < 0.5 ? before.crouching : after.crouching;
      } else if (samples.length > 1 && renderAt > before.receivedAt) {
        const previous = samples[Math.max(0, samples.indexOf(before) - 1)];
        const elapsed = Math.min((renderAt - before.receivedAt) / 1000, 0.08);
        const span = Math.max((before.receivedAt - previous.receivedAt) / 1000, 0.001);
        x += ((before.x - previous.x) / span) * elapsed;
        y += ((before.y - previous.y) / span) * elapsed;
        z += ((before.z - previous.z) / span) * elapsed;
      }
      const height = crouching ? 1.35 : 2.1;
      remote.target.set(x, y + height * 0.5, z);
      const alpha = 1 - Math.exp(-24 * Math.min(delta, 0.05));
      remote.sprite.position.lerp(remote.target, alpha);
      remote.shadow.position.set(remote.sprite.position.x, y + 0.018, remote.sprite.position.z);
      remote.sprite.scale.y = THREE.MathUtils.damp(remote.sprite.scale.y, height, 24, Math.min(delta, 0.05));
    }
  }

  values() {
    return [...this.players.values()].map((remote) => ({
      ...remote.state,
      x: remote.sprite.position.x,
      y: remote.sprite.position.y - remote.sprite.scale.y * 0.5,
      z: remote.sprite.position.z,
    }));
  }

  get(id) {
    return this.players.get(id)?.state || null;
  }
}

