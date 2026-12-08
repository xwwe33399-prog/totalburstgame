import * as THREE from 'three';

const SPECS = {
  wall: { width: 4, height: 3, depth: 0.22, length: 4 },
  floor: { width: 4, height: 0.22, depth: 4, length: 4 },
  ramp: { width: 4, height: 2.2, depth: 5.2, length: 5.2 },
};
const WOOD = [0x79502e, 0x855a34, 0x704729, 0x91663d];

function makePart(parent, geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function createBuildVisual(record, preview = false) {
  const spec = SPECS[record.kind];
  if (!spec) return null;
  const root = new THREE.Group();
  root.userData.buildId = record.id || null;
  root.userData.kind = record.kind;
  const mat = (index = 0) => new THREE.MeshStandardMaterial({
    color: WOOD[index % WOOD.length], roughness: 0.91, metalness: 0,
    transparent: preview, opacity: preview ? 0.5 : 1, depthWrite: !preview,
  });
  const plankThickness = 0.16;
  if (record.kind === 'wall') {
    const plankHeight = 0.48;
    for (let i = 0; i < 6; i++) makePart(root, new THREE.BoxGeometry(3.92, plankHeight - 0.025, plankThickness), mat(i), 0, -1.25 + i * 0.5, 0);
    for (const x of [-1.72, 0, 1.72]) makePart(root, new THREE.BoxGeometry(0.18, 2.95, 0.25), mat(2), x, 0, 0.02);
  } else if (record.kind === 'floor') {
    for (let i = 0; i < 8; i++) makePart(root, new THREE.BoxGeometry(0.48, plankThickness, 3.94), mat(i), -1.75 + i * 0.5, 0, 0);
    for (const z of [-1.45, 1.45]) makePart(root, new THREE.BoxGeometry(4, 0.22, 0.2), mat(2), 0, -0.02, z);
  } else {
    const slope = Math.atan2(2.2, 5.2);
    for (let i = 0; i < 8; i++) {
      const z = -2.35 + i * 0.66;
      const y = 1.0 - i * 0.275;
      const plank = makePart(root, new THREE.BoxGeometry(4, 0.17, 0.62), mat(i), 0, y, z);
      plank.rotation.x = slope;
    }
    for (const x of [-1.78, 1.78]) {
      const beam = makePart(root, new THREE.BoxGeometry(0.24, 0.24, 5.2), mat(2), x, 0, 0);
      beam.rotation.x = slope;
      beam.position.y = 0;
    }
  }
  const damage = Math.max(0, 150 - Number(record.health ?? 150)) / 150;
  root.traverse((part) => {
    if (!part.isMesh || preview) return;
    const undamagedMaterial = part.material;
    part.material = undamagedMaterial.clone();
    undamagedMaterial.dispose();
    part.material.color.multiplyScalar(1 - damage * 0.48);
    part.material.roughness = 0.92;
    part.material.needsUpdate = true;
  });
  root.rotation.y = Number(record.yaw) || 0;
  root.position.set(Number(record.x) || 0, Number(record.y) || 0, Number(record.z) || 0);
  root.userData.record = { ...record };
  root.userData.preview = preview;
  root.traverse((part) => {
    if (part.isMesh) {
      part.userData.buildId = root.userData.buildId;
      part.userData.kind = root.userData.kind;
      part.userData.record = root.userData.record;
    }
  });
  return root;
}

export class BuildSystem {
  constructor(scene, camera, world, player, network) {
    this.scene = scene;
    this.camera = camera;
    this.world = world;
    this.player = player;
    this.network = network;
    this.builds = new Map();
    this.spatialCells = new Map();
    this.cellSize = 8;
    this.mode = false;
    this.kind = 'wall';
    this.preview = null;
    this.candidate = null;
    this.onStatus = () => {};
    this.onEdit = () => {};
    this.raycaster = new THREE.Raycaster();
    this.down = new THREE.Vector3(0, -1, 0);
    this.tmp = new THREE.Vector3();
    this.limit = { used: 0, max: 50, resetsAt: null };
    this.breaking = [];
    this.validatedKey = '';
    this.validatedAt = 0;
    this.lastValid = false;
    this.lastPreviewValid = null;
    this.previewUpdateAt = 0;
    this.editWallId = null;
    this.editReturnKind = 'wall';
    this.createPreview();
    this.onEditSaved = () => {};
  }

  createPreview() {
    this.preview = createBuildVisual({ id: 'preview', kind: this.kind }, true);
    this.preview.visible = false;
    this.preview.traverse((part) => { if (part.isMesh) part.castShadow = false; });
    this.scene.add(this.preview);
  }

  setKind(kind) {
    if (!SPECS[kind] || this.kind === kind) return;
    this.kind = kind;
    this.lastPreviewValid = null;
    this.scene.remove(this.preview);
    this.preview.traverse((part) => { if (part.isMesh) { part.geometry.dispose(); part.material.dispose(); } });
    this.createPreview();
  }

  setMode(enabled) {
    this.mode = Boolean(enabled);
    if (!this.mode && this.editWallId) {
      this.editWallId = null;
      this.setKind(this.editReturnKind);
      this.onEditSaved();
    }
    this.candidate = null;
    this.preview.visible = this.mode;
    this.onStatus(this.mode ? `Build ${this.kind}: aim, then tap/click PLACE. ${this.limit.used}/${this.limit.max} this hour.` : '');
  }

  load(records = []) {
    for (const record of records) this.upsert(record);
  }

  upsert(record) {
    if (!record?.id || !SPECS[record.kind]) return;
    this.remove(record.id, false);
    const mesh = createBuildVisual(record);
    this.builds.set(record.id, mesh);
    this.indexBuild(mesh);
    this.scene.add(mesh);
  }

  cellKey(x, z) {
    return `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
  }

  indexBuild(mesh) {
    const record = mesh.userData.record;
    const key = this.cellKey(record.x, record.z);
    let cell = this.spatialCells.get(key);
    if (!cell) { cell = new Set(); this.spatialCells.set(key, cell); }
    cell.add(mesh);
  }

  unindexBuild(mesh) {
    const record = mesh.userData.record;
    const key = this.cellKey(record.x, record.z);
    const cell = this.spatialCells.get(key);
    cell?.delete(mesh);
    if (cell?.size === 0) this.spatialCells.delete(key);
  }

  nearby(x, z, range = 8) {
    const cx = Math.floor(x / this.cellSize), cz = Math.floor(z / this.cellSize);
    const cells = Math.ceil(range / this.cellSize);
    const results = new Set();
    for (let dx = -cells; dx <= cells; dx++) for (let dz = -cells; dz <= cells; dz++) {
      for (const mesh of this.spatialCells.get(`${cx + dx},${cz + dz}`) || []) results.add(mesh);
    }
    return results;
  }

  remove(id, cascade = true, animate = false) {
    const mesh = this.builds.get(id);
    if (!mesh) return;
    const descendants = cascade ? [...this.builds.values()].filter((item) => item.userData.record.parent_id === id).map((item) => item.userData.buildId) : [];
    this.unindexBuild(mesh);
    this.builds.delete(id);
    if (animate) {
      mesh.traverse((part) => {
        if (!part.isMesh) return;
        part.material.transparent = true;
        part.material.needsUpdate = true;
      });
      this.breaking.push({ mesh, time: 0 });
    } else this.disposeMesh(mesh);
    descendants.forEach((child) => this.remove(child, true, animate));
  }

  disposeMesh(mesh) {
    this.scene.remove(mesh);
    mesh.traverse((part) => {
      if (part.isMesh) { part.geometry.dispose(); if (Array.isArray(part.material)) part.material.forEach((m) => m.dispose()); else part.material.dispose(); }
    });
  }

  handleChange(payload) {
    const record = payload?.new;
    const old = payload?.old;
    if (record?.id && record.health > 0) this.upsert(record);
    else if (old?.id) this.remove(old.id, true, true);
  }

  update(dt = 1 / 60) {
    for (let i = this.breaking.length - 1; i >= 0; i--) {
      const effect = this.breaking[i];
      effect.time += dt;
      const alpha = Math.max(0, 1 - effect.time / 0.42);
      effect.mesh.scale.setScalar(1 - effect.time * 0.18);
      effect.mesh.traverse((part) => { if (part.isMesh) part.material.opacity = alpha; });
      if (alpha <= 0) { this.disposeMesh(effect.mesh); this.breaking.splice(i, 1); }
    }
    if (!this.mode) return;
    // The map is a large GLB. Updating the placement ray and its validation on
    // every render frame caused a noticeable hitch, especially for ramps.
    const now = performance.now();
    if (now - this.previewUpdateAt < 90) return;
    this.previewUpdateAt = now;
    const spec = SPECS[this.kind];
    this.camera.updateMatrixWorld();
    const origin = this.camera.getWorldPosition(new THREE.Vector3());
    const direction = this.camera.getWorldDirection(new THREE.Vector3());
    this.raycaster.set(origin, direction);
    this.raycaster.far = 18;
    const worldHit = this.raycaster.intersectObject(this.world.map, true)[0] || null;
    const buildHit = this.raycaster.intersectObjects([...this.builds.values()], true)[0] || null;
    const hit = buildHit && (!worldHit || buildHit.distance < worldHit.distance) ? buildHit : worldHit;
    this.candidate = null;
    if (hit) {
      let yaw = Math.round((this.player.yaw || 0) / (Math.PI / 2)) * (Math.PI / 2);
      const p = hit.point.clone();
      let parentId = null;
      let sideAttach = false;
      let y;
      if (this.kind === 'wall') {
        if (Math.abs(hit.face?.normal?.y ?? 0) > 0.65) {
          const groundY = hit.point.y;
          p.x = Math.round(p.x / 0.5) * 0.5; p.z = Math.round(p.z / 0.5) * 0.5;
          y = groundY + spec.height / 2;
        } else {
          const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
          p.addScaledVector(normal, 0.14);
          p.x = Math.round(p.x / 0.5) * 0.5; p.z = Math.round(p.z / 0.5) * 0.5;
          y = Math.round(hit.point.y / 0.5) * 0.5;
          parentId = hit.object.userData.buildId || null;
          sideAttach = !buildHit;
        }
      } else {
        const faceNormal = hit.face?.normal?.clone().transformDirection(hit.object.matrixWorld);
        sideAttach = Boolean(faceNormal && Math.abs(faceNormal.y) < 0.72);
        const rampEndAttach = Boolean(buildHit && hit.object.userData.kind === 'ramp' && this.kind === 'floor');
        if (rampEndAttach) {
          const ramp = hit.object.userData.record;
          const rampYaw = Number(ramp.yaw) || 0;
          const uphill = new THREE.Vector3(-Math.sin(rampYaw), 0, -Math.cos(rampYaw));
          p.set(ramp.x + uphill.x * 4.65, 0, ramp.z + uphill.z * 4.65);
          yaw = rampYaw;
          y = ramp.y + 2.45;
          parentId = ramp.id;
          sideAttach = false;
        } else if (sideAttach) {
          const flat = new THREE.Vector3(faceNormal.x, 0, faceNormal.z).normalize();
          p.addScaledVector(flat, 2.08);
          yaw = Math.atan2(flat.x, flat.z);
          parentId = hit.object.userData.buildId || null;
        }
        p.x = Math.round(p.x / 0.5) * 0.5; p.z = Math.round(p.z / 0.5) * 0.5;
        if (!rampEndAttach) y = this.kind === 'ramp' ? hit.point.y + 0.1 : hit.point.y + 0.12;
        if (buildHit && (sideAttach || hit.object.userData.kind === 'ramp')) {
          parentId = hit.object.userData.buildId || null;
          if (!parentId) y = NaN;
        }
        const floor = this.world.floorHeightAt(p.x, p.z, hit.point.y + 1.5);
        if (!rampEndAttach && floor != null && hit.point.y - floor < 0.75) y = floor + 0.12;
        if (floor == null && !parentId && !sideAttach) y = NaN;
      }
      if (Number.isFinite(y)) {
        const record = { kind: this.kind, x: p.x, y, z: p.z, yaw, parent_id: parentId, worldAttachment: Boolean(sideAttach && !buildHit) };
        const valid = this.validate(record, spec, hit, parentId, this.editWallId);
        this.candidate = valid ? record : null;
        if (valid !== this.lastPreviewValid) {
          this.lastPreviewValid = valid;
          this.onStatus(valid ? `Ready to place ${this.kind}.` : 'Blocked: choose clear ground or attach to a structure.');
        }
        this.preview.position.set(p.x, y, p.z);
        this.preview.rotation.set(0, yaw, 0);
        this.preview.traverse((part) => { if (part.isMesh) part.material.color.set(valid ? 0x91c993 : 0xd07770); });
      }
    }
    this.preview.visible = Boolean(this.mode && hit);
    if (!hit && this.lastPreviewValid !== false) {
      this.lastPreviewValid = false;
      this.onStatus('Aim at ground or a supported structure.');
    }
  }

  isClear(record, ignoreId = null) {
    const footprint = (item) => ({
      cx: Number(item.x), cz: Number(item.z), yaw: Number(item.yaw) || 0,
      hx: 2, hz: item.kind === 'wall' ? 0.14 : item.kind === 'floor' ? 2 : 2.6,
      cy: Number(item.y), hy: item.kind === 'wall' ? 1.5 : item.kind === 'ramp' ? 1.08 : 0.12,
    });
    const candidate = footprint(record);
    const axes = (a) => [[Math.cos(a.yaw), Math.sin(a.yaw)], [-Math.sin(a.yaw), Math.cos(a.yaw)]];
    const projectRadius = (box, axis) => {
      const [xAxis, zAxis] = axes(box);
      return box.hx * Math.abs(xAxis[0] * axis[0] + xAxis[1] * axis[1])
        + box.hz * Math.abs(zAxis[0] * axis[0] + zAxis[1] * axis[1]);
    };
    for (const mesh of this.nearby(record.x, record.z, 7)) {
      if (mesh.userData.buildId === ignoreId) continue;
      const other = footprint(mesh.userData.record);
      const verticalOverlap = Math.min(candidate.cy + candidate.hy, other.cy + other.hy)
        - Math.max(candidate.cy - candidate.hy, other.cy - other.hy);
      if (verticalOverlap <= 0.16) continue;
      let intersects = true;
      for (const axis of [...axes(candidate), ...axes(other)]) {
        const distance = Math.abs((candidate.cx - other.cx) * axis[0] + (candidate.cz - other.cz) * axis[1]);
        if (projectRadius(candidate, axis) + projectRadius(other, axis) - distance <= 0.16) { intersects = false; break; }
      }
      if (intersects) return false;
    }
    return true;
  }

  hasSupport(record, spec, hit, parentId) {
    if (parentId) return this.builds.has(parentId);
    const floor = this.world.floorHeightAt(record.x, record.z, record.y + 2.5);
    if (floor == null) return false;
    return record.kind === 'wall' ? Math.abs(floor - (record.y - spec.height / 2)) < 0.42
      : Math.abs(floor - record.y) < 0.65;
  }

  validate(record, spec, hit, parentId, ignoreId = null) {
    const key = `${record.kind}:${record.x}:${record.y.toFixed(2)}:${record.z}:${record.yaw.toFixed(2)}:${parentId || ''}:${record.worldAttachment ? 1 : 0}:${ignoreId || ''}`;
    const now = performance.now();
    if (key !== this.validatedKey || now - this.validatedAt > 180) {
      this.lastValid = this.isClear(record, ignoreId) && (this.hasSupport(record, spec, hit, parentId) || record.worldAttachment);
      this.validatedKey = key;
      this.validatedAt = now;
    }
    return this.lastValid;
  }

  async place() {
    if (!this.mode || !this.candidate) return false;
    try {
      const result = this.editWallId
        ? await this.network.moveBuild(this.editWallId, this.candidate)
        : await this.network.createBuild(this.candidate);
      if (result?.id) this.upsert(result);
      if (this.editWallId) {
        const returnKind = this.editReturnKind;
        this.editWallId = null;
        this.setMode(false);
        this.setKind(returnKind);
        this.onEditSaved();
        this.onStatus('Wall moved.');
      } else {
        this.limit.used = result?.hourly_count ?? this.limit.used + 1;
        this.limit.resetsAt = result?.resets_at || this.limit.resetsAt;
        this.onStatus(`Placed ${this.kind}. ${this.limit.used}/${this.limit.max} builds this hour.`);
      }
      return true;
    } catch (error) {
      this.onStatus(error.message || 'Could not place that build.');
      return false;
    }
  }

  raycast(origin, direction, distance = 200) {
    const raycaster = new THREE.Raycaster(origin, direction, 0.02, distance);
    const candidates = new Set();
    const step = this.cellSize / 2;
    for (let along = 0; along <= distance; along += step) {
      const sample = origin.clone().addScaledVector(direction, along);
      for (const mesh of this.nearby(sample.x, sample.z, 4)) candidates.add(mesh);
    }
    const hit = raycaster.intersectObjects([...candidates], true)[0];
    if (!hit) return null;
    const normal = hit.face?.normal?.clone();
    if (normal) normal.applyMatrix3(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
    return { id: hit.object.userData.buildId, record: hit.object.userData.record, point: hit.point, normal, distance: hit.distance };
  }

  nearestWall(distance = 4) {
    let best = null;
    for (const mesh of this.nearby(this.player.position.x, this.player.position.z, distance + 1)) {
      const box = new THREE.Box3().setFromObject(mesh);
      const center = box.getCenter(this.tmp);
      const d = center.distanceTo(this.player.position);
      if (d <= distance && (!best || d < best.distance)) best = { id: mesh.userData.buildId, record: mesh.userData.record, distance: d };
    }
    return best;
  }

  async interactWall() {
    const wall = this.nearestWall();
    if (wall) this.onEdit(wall);
    return wall;
  }

  beginWallMove(id) {
    const mesh = this.builds.get(id);
    if (!mesh || mesh.userData.kind !== 'wall') throw new Error('Only wooden walls can be moved.');
    this.editWallId = id;
    this.editReturnKind = this.kind;
    this.setKind('wall');
    this.setMode(true);
    this.onStatus('Aim at a clear supported spot, then choose PLACE WALL HERE.');
  }

  cancelWallMove() {
    this.editWallId = null;
    this.setMode(false);
    this.setKind(this.editReturnKind);
    this.onEditSaved();
  }

  async rotateWall(id) {
    const mesh = this.builds.get(id);
    if (!mesh || mesh.userData.kind !== 'wall') throw new Error('Only wooden walls can be rotated.');
    const record = { ...mesh.userData.record, yaw: (Number(mesh.userData.record.yaw) || 0) + Math.PI / 2 };
    const valid = this.isClear(record, id) && this.hasSupport(record, SPECS.wall, null, record.parent_id);
    if (!valid) throw new Error('There is not enough space to rotate this wall.');
    const updated = await this.network.moveBuild(id, record);
    if (updated?.id) this.upsert(updated);
    return updated;
  }

  async repair(id) { return this.network.startBuildRepair(id); }
  damage(id, amount) { return this.network.damageBuild(id, amount); }

  canMove(fromX, fromZ, feetY, dx, dz, radius) {
    const nextX = fromX + dx, nextZ = fromZ + dz;
    const loY = feetY + 0.15, hiY = feetY + 1.9;
    for (const mesh of this.nearby(nextX, nextZ, radius + 5)) {
      const record = mesh.userData.record;
      const yaw = Number(record.yaw) || 0;
      const dxLocal = Math.cos(yaw) * (nextX - record.x) - Math.sin(yaw) * (nextZ - record.z);
      const dzLocal = Math.sin(yaw) * (nextX - record.x) + Math.cos(yaw) * (nextZ - record.z);
      if (record.kind === 'wall') {
        if (hiY <= record.y - 1.5 || loY >= record.y + 1.5) continue;
        const closestX = THREE.MathUtils.clamp(dxLocal, -2, 2);
        const closestZ = THREE.MathUtils.clamp(dzLocal, -0.14, 0.14);
        if ((dxLocal - closestX) ** 2 + (dzLocal - closestZ) ** 2 < radius ** 2) return false;
      } else if (record.kind === 'floor') {
        if (Math.abs(dxLocal) > 2 + radius || Math.abs(dzLocal) > 2 + radius) continue;
        const top = record.y + 0.11;
        if (feetY < top - 0.22 && hiY > top - 0.12) return false;
      } else if (record.kind === 'ramp') {
        if (Math.abs(dxLocal) > 2 + radius || Math.abs(dzLocal) > 2.6 + radius) continue;
        const surfaceY = record.y + 0.12 - dzLocal * 0.37;
        if (surfaceY > feetY + 0.48 && surfaceY < hiY) return false;
      }
    }
    return true;
  }

  floorHeightAt(x, z, fromY) {
    let best = null;
    for (const mesh of this.nearby(x, z, 7)) {
      const record = mesh.userData.record;
      if (!['floor', 'ramp'].includes(record.kind)) continue;
      const yaw = Number(record.yaw) || 0;
      const dx = x - record.x, dz = z - record.z;
      const localX = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
      const localZ = Math.sin(yaw) * dx + Math.cos(yaw) * dz;
      let surfaceY;
      if (record.kind === 'floor') {
        if (Math.abs(localX) > 2 || Math.abs(localZ) > 2) continue;
        surfaceY = record.y + 0.11;
      } else {
        if (Math.abs(localX) > 2 || Math.abs(localZ) > 2.6) continue;
        surfaceY = record.y + 0.12 - localZ * 0.37;
      }
      if (surfaceY <= fromY + 0.08 && (best == null || surfaceY > best)) best = surfaceY;
    }
    return best;
  }

  ceilingHeightAt(x, z, headY) {
    let best = null;
    for (const mesh of this.nearby(x, z, 7)) {
      const record = mesh.userData.record;
      if (!['floor', 'ramp'].includes(record.kind)) continue;
      const yaw = Number(record.yaw) || 0;
      const dx = x - record.x, dz = z - record.z;
      const localX = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
      const localZ = Math.sin(yaw) * dx + Math.cos(yaw) * dz;
      let surfaceY;
      if (record.kind === 'floor') {
        if (Math.abs(localX) > 2 || Math.abs(localZ) > 2) continue;
        surfaceY = record.y + 0.11;
      } else {
        if (Math.abs(localX) > 2 || Math.abs(localZ) > 2.6) continue;
        surfaceY = record.y + 0.12 - localZ * 0.37;
      }
      if (surfaceY >= headY - 0.05 && (best === null || surfaceY < best)) best = surfaceY;
    }
    return best;
  }

  dispose() {
    this.scene.remove(this.preview);
    this.preview.traverse((part) => { if (part.isMesh) { part.geometry.dispose(); part.material.dispose(); } });
    for (const id of [...this.builds.keys()]) this.remove(id, false);
    for (const effect of this.breaking) this.disposeMesh(effect.mesh);
    this.breaking.length = 0;
  }
}

