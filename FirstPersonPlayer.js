import * as THREE from 'three';
import { fetchAssetArrayBuffer } from './AssetLoader.js';

const WALK_SPEED = 8.5;
const CROUCH_SPEED = 4.5;
const EYE_HEIGHT = 1.7;
const CROUCH_HEIGHT = 1.05;
const RADIUS = 0.38;
const GRAVITY = 24;
const JUMP_SPEED = 8.5;
const SLIDE_DURATION = 0.72;

export class FirstPersonPlayer {
  constructor(camera, controls, input, scene, audio, onAvatarProgress = () => {}) {
    this.camera = camera;
    this.controls = controls;
    this.input = input;
    this.scene = scene;
    this.audio = audio;
    this.world = null;
    this.spawn = new THREE.Vector3();
    this.position = new THREE.Vector3(); // feet position
    this.velocityY = 0;
    this.grounded = false;
    this.groundY = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.thirdPerson = false;
    this.weapon = null;
    this.currentEyeHeight = EYE_HEIGHT;
    this.slideTime = 0;
    this.slideSpeed = 0;
    this.slideDirection = new THREE.Vector3();
    this.slideJumpBoost = 0;
    this.direction = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.right = new THREE.Vector3();
    this.stepTimer = 0;
    this.stepIndex = 0;
    this.avatarHeight = 2.1;
    this.health = 100;
    this.lastAttacker = null;
    this.lastAttackerName = 'Player';
    this.lastHitWasHeadshot = false;
    this.isDead = false;
    this.isAiming = false;
    this.sensitivity = 1;
    this.isMoving = false;
    this.isCrouching = false;
    this.isSliding = false;
    this.camera.rotation.order = 'YXZ';

    const texture = new THREE.Texture();
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = true;
    this.avatar = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
    this.avatar.scale.set(1.6, this.avatarHeight, 1);
    this.avatar.layers.set(1);
    this.scene.add(this.avatar);
    this.avatarShadow = new THREE.Mesh(new THREE.CircleGeometry(0.58, 18), new THREE.MeshBasicMaterial({ color: 0x101010, transparent: true, opacity: 0.28, depthWrite: false }));
    this.avatarShadow.rotation.x = -Math.PI / 2;
    this.avatarShadow.position.y = 0.018;
    this.scene.add(this.avatarShadow);
    this.camera.layers.set(0);
    const avatarUrl = new URL('./player.png', import.meta.url);
    this.avatarReady = fetchAssetArrayBuffer(avatarUrl, onAvatarProgress).then(async (data) => {
      if ('createImageBitmap' in globalThis) {
        texture.image = await createImageBitmap(new Blob([data], { type: 'image/png' }), { imageOrientation: 'flipY' });
      } else {
        const image = new Image();
        const objectUrl = URL.createObjectURL(new Blob([data], { type: 'image/png' }));
        await new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = reject;
          image.src = objectUrl;
        });
        URL.revokeObjectURL(objectUrl);
        texture.image = image;
      }
      texture.needsUpdate = true;
    });
  }

  setWeapon(weapon) {
    this.weapon = weapon;
    this.weapon.visible = !this.thirdPerson;
  }

  setWorld(world) {
    this.world = world;
    const chosen = world.findSpawn();
    if (chosen) {
      this.spawn.set(chosen.x, chosen.y, chosen.z);
      this.position.copy(this.spawn);
      this.grounded = true;
      this.groundY = chosen.y;
    }
    this.updateAvatar(1);
    this.updateCamera(1);
  }

  look(deltaX, deltaY) {
    this.yaw -= deltaX * 0.002 * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch - deltaY * 0.002 * this.sensitivity, -1.35, 1.35);
  }

  update(dt) {
    if (!this.world) return;
    if (this.isDead) return;
    if (this.input.consumeViewToggle()) this.setThirdPerson(!this.thirdPerson);

    this.forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.direction.copy(this.forward).multiplyScalar(this.input.forward)
      .addScaledVector(this.right, this.input.sideways);
    const moving = this.direction.lengthSq() > 0.01;
    const startingSlide = this.input.consumeSlide();
    if (startingSlide && moving && this.grounded && this.slideTime <= 0) {
      this.slideDirection.copy(this.direction).normalize();
      this.slideSpeed = Math.max(CROUCH_SPEED * 2.1, WALK_SPEED * 1.65);
      this.slideTime = SLIDE_DURATION;
      this.stepTimer = 0;
      this.audio?.playAt('slide', this.position, 0.22);
      this.onAction?.('slide', this.position, this.yaw);
    }

    const sliding = this.slideTime > 0;
    const crouching = this.input.crouching || sliding;
    this.isMoving = moving || sliding;
    this.isCrouching = crouching;
    this.isSliding = sliding;
    const targetEyeHeight = crouching ? CROUCH_HEIGHT : EYE_HEIGHT;
    this.currentEyeHeight = THREE.MathUtils.damp(this.currentEyeHeight, targetEyeHeight, 12, dt);

    if (sliding) {
      const step = this.slideSpeed * dt;
      this.moveAxis(this.slideDirection.x * step, this.slideDirection.z * step);
      this.slideTime = Math.max(0, this.slideTime - dt);
      this.slideSpeed = Math.max(0, this.slideSpeed - 15 * dt);
    } else if (moving) {
      this.direction.normalize().multiplyScalar((crouching ? CROUCH_SPEED : WALK_SPEED) * dt);
      this.moveAxis(this.direction.x, this.direction.z);
    }

    if (!crouching && moving && this.grounded && !sliding) {
      this.stepTimer += dt;
      if (this.stepTimer >= 0.43) {
        this.stepTimer = 0;
        const stepSound = `step${this.stepIndex}`;
        this.stepIndex = (this.stepIndex + 1) % 4;
        this.audio?.playAt(stepSound, this.position, 0.16);
        this.onAction?.('step', this.position, this.yaw, stepSound);
      }
    } else {
      this.stepTimer = 0;
    }

    if (this.input.consumeJump() && this.grounded) {
      if (sliding) {
        this.slideTime = 0;
        this.slideJumpBoost = 0.55;
        const boost = this.slideSpeed * 0.28;
        this.moveAxis(this.slideDirection.x * boost * dt, this.slideDirection.z * boost * dt);
      }
      this.velocityY = JUMP_SPEED;
      this.grounded = false;
    }
    if (this.slideJumpBoost > 0) {
      this.slideJumpBoost = Math.max(0, this.slideJumpBoost - dt);
      if (moving && !this.grounded) {
        this.direction.normalize().multiplyScalar(WALK_SPEED * 0.65 * dt);
        this.moveAxis(this.direction.x, this.direction.z);
      }
    }
    this.velocityY -= GRAVITY * dt;
    const oldFeetY = this.position.y;
    this.position.y += this.velocityY * dt;
    if (this.velocityY > 0) {
      const headHeight = Math.max(this.currentEyeHeight + 0.22, this.avatarHeight);
      const ceiling = this.world.ceilingHeightAt?.(this.position.x, this.position.z, oldFeetY + headHeight - 0.02);
      if (ceiling != null && this.position.y + headHeight > ceiling) {
        this.position.y = ceiling - headHeight - 0.025;
        this.velocityY = 0;
      }
    }
    const floor = this.world.floorHeightAt(this.position.x, this.position.z, this.position.y + this.currentEyeHeight);
    if (floor !== null && this.position.y <= floor && this.velocityY <= 0) {
      this.position.y = floor;
      this.groundY = floor;
      this.velocityY = 0;
      this.grounded = true;
    } else if (floor == null || this.position.y > floor + 0.08) this.grounded = false;
    if (this.position.y < this.world.bounds.min.y - 20) {
      this.position.copy(this.spawn);
      this.groundY = this.spawn.y;
      this.velocityY = 0;
      this.grounded = true;
    }
    this.updateAvatar(1 - Math.exp(-12 * dt));
    this.updateCamera(1 - Math.exp(-12 * dt));
  }

  setThirdPerson(enabled) {
    this.thirdPerson = enabled;
    this.camera.layers.set(0);
    if (enabled) this.camera.layers.enable(1);
    if (this.weapon) this.weapon.visible = !enabled;
    this.updateCamera(1);
  }

  takeDamage(amount, attackerId, headshot = false, attackerName = 'Player') {
    if (this.health <= 0 || this.isDead) return false;
    this.health = Math.max(0, this.health - amount);
    this.lastAttacker = attackerId || null;
    this.lastAttackerName = attackerName || 'Player';
    this.lastHitWasHeadshot = Boolean(headshot);
    this.onDamage?.({ amount, headshot: this.lastHitWasHeadshot, attackerId: this.lastAttacker });
    if (this.health === 0) {
      this.isDead = true;
      this.isAiming = false;
      this.audio?.playAt('death', this.position, 0.22);
      this.onDeath?.(this.lastAttacker, this.lastHitWasHeadshot, this.lastAttackerName);
      return true;
    }
    return false;
  }

  respawn() {
    this.position.copy(this.spawn);
    this.groundY = this.spawn.y;
    this.velocityY = 0;
    this.health = 100;
    this.isDead = false;
    this.isAiming = false;
    this.grounded = true;
    this.slideTime = 0;
    this.slideSpeed = 0;
    this.input.keys.clear();
    this.updateAvatar(1);
    this.updateCamera(1);
  }

  updateAvatar(alpha) {
    const targetHeight = (this.input.crouching || this.slideTime > 0) ? 1.35 : 2.1;
    this.avatarHeight += (targetHeight - this.avatarHeight) * alpha;
    this.avatar.scale.y = this.avatarHeight;
    this.avatar.position.set(this.position.x, this.position.y + this.avatarHeight * 0.5, this.position.z);
    const airborne = Math.max(0, this.position.y - this.groundY);
    const shadowScale = 1 + airborne * 0.12;
    this.avatarShadow.position.set(this.position.x, this.groundY + 0.018, this.position.z);
    this.avatarShadow.scale.set(shadowScale, shadowScale, 1);
    this.avatarShadow.material.opacity = 0.28 / (1 + airborne * 0.35);
  }

  updateCamera() {
    if (!this.thirdPerson) {
      this.camera.position.set(this.position.x, this.position.y + this.currentEyeHeight, this.position.z);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.set(this.pitch - (this.slideTime > 0 ? 0.06 : 0), this.yaw, 0);
      return;
    }
    const target = new THREE.Vector3(this.position.x, this.position.y + this.avatarHeight * 0.7, this.position.z);
    const viewDirection = new THREE.Vector3(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    );
    this.camera.position.copy(target).addScaledVector(viewDirection, -4.2);
    this.camera.lookAt(target);
  }

  moveAxis(dx, dz) {
    const x = this.position.x + dx;
    const z = this.position.z + dz;
    const b = this.world.bounds;
    if (x < b.min.x + RADIUS || x > b.max.x - RADIUS || z < b.min.z + RADIUS || z > b.max.z - RADIUS) return;
    if (this.world.canMove(this.position.x, this.position.z, this.position.y, dx, dz, RADIUS)) {
      this.position.x = x;
      this.position.z = z;
      if (this.grounded) {
        const floor = this.world.floorHeightAt(x, z, this.position.y + 2.6);
        if (floor != null && floor > this.position.y && floor - this.position.y <= 0.48) {
          this.position.y = floor;
          this.groundY = floor;
        } else if (floor == null || this.position.y - floor > 0.48) {
          this.grounded = false;
        }
      }
    }
  }
}
