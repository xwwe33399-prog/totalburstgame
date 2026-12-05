import * as THREE from 'three';

export class RemotePlayers {
  constructor(scene, avatarTexture) {
    this.scene = scene;
    this.avatarTexture = avatarTexture;
    this.players = new Map();
  }

  updateState(state) {
    if (!state?.user_id || !Number.isFinite(state.x) || !Number.isFinite(state.y) || !Number.isFinite(state.z)) return;
    let remote = this.players.get(state.user_id);
    if (!remote) {
      const material = new THREE.SpriteMaterial({ map: this.avatarTexture, transparent: true });
      const sprite = new THREE.Sprite(material);
      sprite.layers.set(1);
      sprite.scale.set(1.6, 2.1, 1);
      this.scene.add(sprite);
      remote = { sprite, state: null, target: new THREE.Vector3() };
      this.players.set(state.user_id, remote);
    }
    remote.state = state;
    remote.target.set(state.x, state.y + (state.crouching ? 0.7 : 1.05), state.z);
  }

  setPresent(ids) {
    for (const [id, remote] of this.players) {
      if (!ids.has(id)) {
        this.scene.remove(remote.sprite);
        remote.sprite.material.dispose();
        this.players.delete(id);
      }
    }
  }

  update(delta) {
    const alpha = 1 - Math.exp(-12 * delta);
    for (const remote of this.players.values()) {
      remote.sprite.position.lerp(remote.target, alpha);
      const targetHeight = remote.state?.crouching ? 1.35 : 2.1;
      remote.sprite.scale.y += (targetHeight - remote.sprite.scale.y) * alpha;
    }
  }

  values() { return [...this.players.values()].map((remote) => remote.state); }
}
