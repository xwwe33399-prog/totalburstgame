import * as THREE from 'three';
import { createRenderer } from './renderer.js?v=2';
import { loadWorld } from './loadWorld.js?v=2';
import { FirstPersonPlayer } from './FirstPersonPlayer.js?v=3';
import { Input } from './Input.js?v=5';
import { loadWeapon, animateWeapon, preloadWeaponAssets } from './WeaponModel.js?v=5';
import { WeaponSystem, WEAPONS } from './WeaponSystem.js';
import { SpatialAudio } from './SpatialAudio.js?v=3';
import { SupabaseMultiplayer, cleanUsername } from './SupabaseMultiplayer.js?v=2';
import { RemotePlayers } from './RemotePlayers.js?v=5';
import { RainEffect } from './RainEffect.js?v=4';
import { BuildSystem } from './BuildSystem.js?v=3';

const loadingScreen = document.querySelector('#loading-screen');
const loadingStage = document.querySelector('#loading-stage');
const loadingBar = document.querySelector('#loading-bar');
const loadingBytes = document.querySelector('#loading-bytes');
const loadingConnection = document.querySelector('#loading-connection');
const loadingAssets = new Map([
  ['world', { loaded: 0, total: 6974476 }],
  ['pistol', { loaded: 0, total: 430932 }],
  ['shotgun', { loaded: 0, total: 337604 }],
  ['minigun', { loaded: 0, total: 2182352 }],
  ['avatar', { loaded: 0, total: 677454 }],
]);
function updateLoadingProgress(name, progress) {
  const asset = loadingAssets.get(name);
  if (!asset) return;
  asset.loaded = progress.loaded || 0;
  if (progress.total > 0) asset.total = progress.total;
  const loaded = [...loadingAssets.values()].reduce((sum, item) => sum + item.loaded, 0);
  const total = [...loadingAssets.values()].reduce((sum, item) => sum + item.total, 0);
  const percent = total ? Math.min(100, loaded / total * 100) : 0;
  loadingBar.value = percent;
  loadingBar.style.setProperty('--load-progress', `${percent}%`);
  loadingBytes.textContent = `${(loaded / 1_000_000).toFixed(1)} MB / ${(total / 1_000_000).toFixed(1)} MB`;
}
function showLoadingError(error) {
  console.error('Could not finish loading TOTALBURST:', error);
  loadingStage.textContent = 'Could not load the game';
  loadingConnection.textContent = 'Check your connection, then refresh to try again.';
}

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9ab0b4);
scene.fog = new THREE.Fog(0x9ab0b4, 150, 360);
const hemisphere = new THREE.HemisphereLight(0xe4efff, 0x544d3d, 2.0);
scene.add(hemisphere);
const sun = new THREE.DirectionalLight(0xffedcf, 2.5);
sun.position.set(-80, 120, 55);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -75;
sun.shadow.camera.right = 75;
sun.shadow.camera.top = 75;
sun.shadow.camera.bottom = -75;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 320;
sun.shadow.bias = -0.00015;
scene.add(sun);
const skySun = new THREE.Mesh(new THREE.SphereGeometry(7, 24, 16), new THREE.MeshBasicMaterial({ color: 0xffe6a3, fog: false }));
const skyMoon = new THREE.Mesh(new THREE.SphereGeometry(5, 24, 16), new THREE.MeshBasicMaterial({ color: 0xd8e3f2, fog: false }));
scene.add(skySun, skyMoon);

const lightingStops = [
  { hour: 0, sky: 0x18232e, fog: 0x27343e, sun: 0x647991, hemi: 0.35, direct: 0.08 },
  { hour: 4, sky: 0x34414b, fog: 0x46525b, sun: 0x956a62, hemi: 0.55, direct: 0.22 },
  { hour: 6, sky: 0xc98d72, fog: 0xa58172, sun: 0xffb47f, hemi: 1.0, direct: 0.65 },
  { hour: 8, sky: 0x91adb3, fog: 0x96aeb2, sun: 0xffe6c1, hemi: 1.7, direct: 1.8 },
  { hour: 12, sky: 0x9ab0b4, fog: 0x9ab0b4, sun: 0xffedcf, hemi: 2.0, direct: 2.5 },
  { hour: 17, sky: 0xd0a17e, fog: 0xb19178, sun: 0xffcc91, hemi: 1.5, direct: 1.5 },
  { hour: 19, sky: 0x925c59, fog: 0x715658, sun: 0xef987a, hemi: 0.9, direct: 0.65 },
  { hour: 21, sky: 0x273542, fog: 0x303b45, sun: 0x75849b, hemi: 0.5, direct: 0.16 },
  { hour: 24, sky: 0x18232e, fog: 0x27343e, sun: 0x647991, hemi: 0.35, direct: 0.08 },
].map((stop) => ({ ...stop, skyColor: new THREE.Color(stop.sky), fogColor: new THREE.Color(stop.fog), sunColor: new THREE.Color(stop.sun) }));
let buildSystem = null;
let queuedBuildChanges = [];
let sharedClockOffsetMs = 0;
function updateWorldTime(dt) {
  const epochSeconds = (Date.now() + sharedClockOffsetMs) / 1000;
  const cycleSeconds = ((epochSeconds % 180) + 180) % 180;
  const hour = cycleSeconds / 180 * 24;
  let index = 0;
  while (index < lightingStops.length - 2 && hour >= lightingStops[index + 1].hour) index += 1;
  const from = lightingStops[index];
  const to = lightingStops[index + 1];
  const blend = THREE.MathUtils.clamp((hour - from.hour) / (to.hour - from.hour), 0, 1);
  scene.background.copy(from.skyColor).lerp(to.skyColor, blend);
  scene.fog.color.copy(from.fogColor).lerp(to.fogColor, blend);
  sun.color.copy(from.sunColor).lerp(to.sunColor, blend);
  sun.intensity = THREE.MathUtils.lerp(from.direct, to.direct, blend);
  hemisphere.intensity = THREE.MathUtils.lerp(from.hemi, to.hemi, blend);
  const solarAngle = (hour / 24) * Math.PI * 2 - Math.PI / 2;
  sun.position.set(Math.cos(solarAngle) * 80, Math.sin(solarAngle) * 120, 55);
  skySun.position.set(Math.cos(solarAngle) * 80, Math.sin(solarAngle) * 120 + 90, 55);
  skyMoon.position.set(-Math.cos(solarAngle) * 80, -Math.sin(solarAngle) * 120 + 90, -55);
  skySun.visible = sun.intensity > 0.3;
  skyMoon.visible = !skySun.visible;
  const minute = Math.floor((hour % 1) * 60);
  const h12 = Math.floor(hour) % 12 || 12;
  const suffix = hour < 12 ? 'AM' : 'PM';
  if (worldTimeLabel) worldTimeLabel.textContent = `${String(h12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${suffix}`;
  return { hour, cycleSeconds, nightFactor: THREE.MathUtils.clamp(0.5 - Math.sin(solarAngle) * 0.5, 0, 1) };
}

const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, 900);
scene.add(camera);
const renderer = createRenderer(document.querySelector('#view'));
const flashlight = new THREE.SpotLight(0xfff0cf, 18, 72, Math.PI / 3.2, 0.62, 1.1);
const flashlightTarget = new THREE.Object3D();
flashlight.position.set(0, -0.035, 0.08);
flashlightTarget.position.set(0, -0.02, -1.5);
camera.add(flashlight, flashlightTarget);
flashlight.target = flashlightTarget;
flashlight.castShadow = false;
flashlight.visible = false;
const rain = new RainEffect(scene, camera, (navigator.deviceMemory || 8) <= 4 ? 160 : 300);
const controls = { isLocked: false };
const input = new Input();
const audio = new SpatialAudio(camera);
void audio.preload();
const player = new FirstPersonPlayer(camera, controls, input, scene, audio, (progress) => updateLoadingProgress('avatar', progress));
const remotes = new RemotePlayers(scene, player.avatar.material.map);
const menuAvatar = new THREE.Group();
const menuAvatarSide = new THREE.MeshBasicMaterial({ color: 0x18212a });
const menuAvatarFront = new THREE.MeshBasicMaterial({ map: player.avatar.material.map, transparent: true, side: THREE.DoubleSide });
const menuAvatarMesh = new THREE.Mesh(new THREE.BoxGeometry(1.65, 2.2, 0.075), [menuAvatarSide, menuAvatarSide, menuAvatarSide, menuAvatarSide, menuAvatarFront, menuAvatarFront]);
menuAvatarMesh.frustumCulled = false;
menuAvatar.add(menuAvatarMesh);
const menuTagCanvas = document.createElement('canvas');
menuTagCanvas.width = 512;
menuTagCanvas.height = 96;
const menuTagTexture = new THREE.CanvasTexture(menuTagCanvas);
menuTagTexture.colorSpace = THREE.SRGBColorSpace;
const menuTagMaterial = new THREE.MeshBasicMaterial({ map: menuTagTexture, transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide });
const menuTag = new THREE.Group();
const menuTagFront = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.45), menuTagMaterial);
const menuTagBack = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.45), menuTagMaterial);
menuTagBack.rotation.y = Math.PI;
menuTagBack.position.z = -0.004;
menuTag.add(menuTagFront, menuTagBack);
menuTag.position.set(0, 1.28, 0.052);
menuTag.renderOrder = 2;
menuAvatar.add(menuTag);
function updateMenuAvatarName() {
  const context = menuTagCanvas.getContext('2d');
  context.clearRect(0, 0, menuTagCanvas.width, menuTagCanvas.height);
  context.fillStyle = 'rgba(0,0,0,0.5)';
  context.fillRect(0, 0, menuTagCanvas.width, menuTagCanvas.height);
  context.fillStyle = '#fff';
  context.font = '700 52px Arial, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(cleanUsername(document.querySelector('#username')?.value || 'Player'), 256, 49, 480);
  menuTagTexture.needsUpdate = true;
}
updateMenuAvatarName();
camera.add(menuAvatar);
camera.layers.enable(1); // The menu camera can show the local and remote player sprites.

const fpsLabel = document.querySelector('#fps');
const pingLabel = document.querySelector('#ping');
const worldTimeLabel = document.querySelector('#world-time');
const healthFill = document.querySelector('.health-fill');
const onlineCount = document.querySelector('#online-count');
const chatLog = document.querySelector('#chat-log');
const chatForm = document.querySelector('#chat-form');
const chatInput = document.querySelector('#chat-input');
const chatBox = document.querySelector('#chat');
const playerList = document.querySelector('#player-list');
const playerListItems = document.querySelector('#player-list-items');
const menu = document.querySelector('#start-menu');
const playButton = document.querySelector('#play-button');
const usernameInput = document.querySelector('#username');
const leaderboardList = document.querySelector('#leaderboard-list');
const gameRoot = document.querySelector('#game');
const avatarFileInput = document.querySelector('#avatar-file-input');
const avatarGallery = document.querySelector('#avatar-gallery');
const avatarGalleryStatus = document.querySelector('#avatar-gallery-status');
const avatarGalleryGrid = document.querySelector('#avatar-gallery-grid');
const avatarGalleryPageLabel = document.querySelector('#avatar-gallery-page');
const avatarGalleryPreview = document.querySelector('#avatar-gallery-preview');
const avatarGalleryPrev = document.querySelector('#avatar-gallery-prev');
const avatarGalleryNext = document.querySelector('#avatar-gallery-next');
const avatarGalleryApply = document.querySelector('#avatar-gallery-apply');
const pauseMenu = document.querySelector('#pause-menu');
const settingsMenu = document.querySelector('#settings-menu');
const damageFlash = document.querySelector('#damage-flash');
const hitMarker = document.querySelector('#hit-marker');
const killBanner = document.querySelector('#kill-banner');
const killTitle = document.querySelector('#kill-title');
const killTarget = document.querySelector('#kill-target');
const deathMenu = document.querySelector('#death-menu');
const deathKiller = document.querySelector('#death-killer');
const sessionKillsLabel = document.querySelector('#session-kills');
const sessionDeathsLabel = document.querySelector('#session-deaths');
const sessionTimeLabel = document.querySelector('#session-time');
const gunSelector = document.querySelector('#gun-selector');
const lobbyMusicButton = document.querySelector('#lobby-music-toggle');
const chatMessages = new Map();
let chatLocalMessageId = 0;
const remoteShotAudioAt = new Map();
let pauseMenuOpen = false;
let ambientMode = null;
let ambientUpdateTimer = 0;
let lastAmbientRainLevel = -1;
let currentRainIntensity = 0;
let chatOpen = false;
let playersPresent = [];
let leaderboardEntries = [];
let lobbyMusicMuted = false;
try { lobbyMusicMuted = localStorage.getItem('totalburst.lobby-music-muted') === 'true'; } catch {}

function updateLobbyMusicButton() {
  const label = lobbyMusicMuted ? 'Unmute lobby music' : 'Mute lobby music';
  lobbyMusicButton.setAttribute('aria-label', label);
  lobbyMusicButton.title = label;
  lobbyMusicButton.innerHTML = lobbyMusicMuted
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4Z"/><path d="m17 9 5 6m0-6-5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4Z"/><path d="M16 9a5 5 0 0 1 0 6m2-9a9 9 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
}
updateLobbyMusicButton();
lobbyMusicButton.addEventListener('click', () => {
  if (!audio.lobbyMusicSource && !lobbyMusicMuted) {
    void audio.setLobbyMusicEnabled(true).catch((error) => console.warn('Lobby music unavailable:', error));
    return;
  }
  lobbyMusicMuted = !lobbyMusicMuted;
  try { localStorage.setItem('totalburst.lobby-music-muted', String(lobbyMusicMuted)); } catch {}
  updateLobbyMusicButton();
  void audio.setLobbyMusicEnabled(!lobbyMusicMuted).catch((error) => console.warn('Lobby music unavailable:', error));
});

try { usernameInput.value = localStorage.getItem('totalburst.username') || 'Player'; } catch {}
updateMenuAvatarName();

function renderChatMessages() {
  const visible = [...chatMessages.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).slice(-40);
  chatLog.replaceChildren();
  for (const message of visible) {
    const row = document.createElement('div');
    row.className = message.system ? 'chat-message chat-placeholder' : 'chat-message';
    if (message.system) row.textContent = message.text;
    else {
      const name = document.createElement('span');
      name.className = 'chat-name';
      name.textContent = `${cleanUsername(message.username)}: `;
      row.append(name, document.createTextNode(String(message.text).slice(0, 120)));
    }
    chatLog.appendChild(row);
  }
  chatLog.scrollTop = chatLog.scrollHeight;
}

function appendChat(username, text, system = false, messageId = null, createdAt = new Date().toISOString()) {
  const id = messageId || `local-${++chatLocalMessageId}`;
  if (chatMessages.has(id)) return;
  chatMessages.set(id, { id, username, text, system, created_at: createdAt });
  renderChatMessages();
}

function renderChatHistory(messages) {
  // Merge DB history with Realtime messages; a late history response must not
  // erase messages that arrived after the subscription became live.
  for (const message of messages) {
    if (!chatMessages.has(message.id)) chatMessages.set(message.id, { ...message, system: false });
  }
  renderChatMessages();
}

function renderLeaderboard(entries = leaderboardEntries) {
  leaderboardEntries = entries;
  const onlineIds = new Set(playersPresent.map((person) => person.id));
  const visibleEntries = leaderboardEntries.filter((entry) => onlineIds.has(entry.user_id));
  leaderboardList.replaceChildren();
  if (!visibleEntries.length) {
    const empty = document.createElement('li');
    empty.className = 'leaderboard-empty';
    empty.textContent = playersPresent.length ? 'No scores yet' : 'Waiting for players';
    leaderboardList.appendChild(empty);
    return;
  }
  for (const entry of visibleEntries) {
    const row = document.createElement('li');
    row.className = 'leaderboard-row';
    for (const value of [cleanUsername(entry.username), String(entry.kills ?? 0), String(entry.deaths ?? 0)]) {
      const cell = document.createElement('span');
      cell.className = value === cleanUsername(entry.username) ? 'leaderboard-name' : '';
      cell.textContent = value;
      row.appendChild(cell);
    }
    leaderboardList.appendChild(row);
  }
}

function renderPlayerList(players = playersPresent) {
  playersPresent = players;
  playerListItems.replaceChildren();
  for (const person of players) {
    const row = document.createElement('li');
    row.className = 'player-list-row';
    const name = document.createElement('span');
    name.textContent = cleanUsername(person.username);
    const status = document.createElement('span');
    const ping = network.pings.get(person.id)?.ping;
    status.textContent = `${person.id === network.userId ? 'YOU · ' : ''}${Number.isFinite(ping) ? `${ping} ms` : 'PING --'}`;
    row.append(name, status);
    playerListItems.appendChild(row);
  }
}

const network = new SupabaseMultiplayer({
  onPresence: (players) => {
    playersPresent = players;
    renderPlayerList(players);
    onlineCount.textContent = `Players online: ${players.length}`;
    renderLeaderboard();
    for (const person of players) if (person.id !== network.userId && person.avatar_url) remotes.updateAvatar(person.id, person.avatar_url);
    remotes.setPresent(new Set(players.map((item) => item.id).filter((id) => id !== network.userId)));
  },
  onPlayerState: (state) => {
    if (state.user_id !== network.userId) remotes.updateState(state);
  },
  onPlayerAction: (action) => handleRemoteAction(action),
  onChatMessage: (message) => appendChat(message.username, message.text, false, message.id),
  onChatHistory: renderChatHistory,
  onLeaderboard: renderLeaderboard,
  onWorldClock: (offset) => { sharedClockOffsetMs = offset; },
  onBuilds: (rows) => { if (buildSystem) buildSystem.load(rows); },
  onBuildChange: (change) => {
    if (buildSystem) buildSystem.handleChange(change);
    else queuedBuildChanges.push(change);
    const changed = change?.new;
    if (changed?.id === selectedWallId && changed.health != null) {
      document.querySelector('#wall-edit-health').textContent = `${changed.health} / 150 HP`;
      const repairing = Boolean(changed.repair_complete_at);
      const button = document.querySelector('#wall-repair'); button.disabled = repairing; button.textContent = repairing ? 'REPAIRING…' : 'REPAIR';
    }
    if (change?.old?.id === selectedWallId && !change?.new?.id) {
      document.querySelector('#wall-edit').classList.remove('wall-edit-visible');
      selectedWallId = null;
    }
  },
  onBuildQuota: (quota) => {
    if (!buildSystem || !quota) return;
    buildSystem.limit.used = Number(quota.used) || 0;
    buildSystem.limit.max = Number(quota.max) || 50;
    buildSystem.limit.resetsAt = quota.resets_at || null;
    document.querySelector('#build-limit').textContent = `${buildSystem.limit.used} / ${buildSystem.limit.max} this hour`;
  },
  onPlayerPing: () => renderPlayerList(),
  onPing: (ping) => {
    pingLabel.textContent = `PING: ${ping} ms`;
    pingLabel.dataset.state = ping < 50 ? 'good' : ping > 150 ? 'bad' : 'warn';
  },
});

let avatarGalleryPage = 0;
let avatarGalleryHasNext = false;
let selectedGalleryAvatar = null;
function setLocalAvatarTexture(texture) {
  texture.colorSpace = THREE.SRGBColorSpace;
  player.avatar.material.map = texture;
  player.avatar.material.needsUpdate = true;
  const image = texture.image;
  if (image?.width && image?.height) player.avatar.scale.x = player.avatar.scale.y * image.width / image.height;
  menuAvatarFront.map = texture;
  menuAvatarFront.needsUpdate = true;
  const aspect = image?.width && image?.height ? image.width / image.height : 0.75;
  menuAvatarMesh.scale.x = THREE.MathUtils.clamp(aspect / 0.75, 0.65, 2.4);
}
function loadAvatarTexture(url) {
  return new Promise((resolve, reject) => {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(url, (texture) => { setLocalAvatarTexture(texture); resolve(texture); }, undefined, reject);
  });
}
function relativeAvatarAge(value) {
  const elapsed = Math.max(0, Date.now() - new Date(value).getTime());
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
function selectGalleryAvatar(avatar, card) {
  selectedGalleryAvatar = avatar;
  avatarGalleryGrid.querySelectorAll('.avatar-gallery-item').forEach((item) => item.classList.toggle('selected', item === card));
  const previewImage = document.createElement('img');
  previewImage.src = avatar.avatar_url;
  previewImage.alt = 'Selected avatar preview';
  const details = document.createElement('span');
  details.textContent = `Uploaded ${relativeAvatarAge(avatar.created_at)} · ${avatar.width} × ${avatar.height}`;
  avatarGalleryPreview.replaceChildren(previewImage, details);
  avatarGalleryApply.disabled = false;
}
async function loadAvatarGalleryPage(page) {
  avatarGalleryPage = Math.max(0, page);
  avatarGalleryPageLabel.textContent = `Page ${avatarGalleryPage + 1}`;
  avatarGalleryStatus.textContent = 'Loading images…';
  avatarGalleryGrid.replaceChildren();
  avatarGalleryPreview.textContent = '';
  selectedGalleryAvatar = null;
  avatarGalleryApply.disabled = true;
  avatarGalleryPrev.disabled = avatarGalleryPage === 0;
  avatarGalleryNext.disabled = true;
  try {
    const result = await network.loadAvatarGallery(avatarGalleryPage);
    avatarGalleryHasNext = result.hasNext;
    for (const avatar of result.items) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'avatar-gallery-item';
      const image = document.createElement('img');
      image.loading = 'lazy';
      image.alt = 'Community avatar';
      image.src = avatar.avatar_url;
      const age = document.createElement('span');
      age.textContent = relativeAvatarAge(avatar.created_at);
      card.append(image, age);
      card.addEventListener('click', () => selectGalleryAvatar(avatar, card));
      avatarGalleryGrid.appendChild(card);
    }
    avatarGalleryStatus.textContent = result.items.length ? '' : (avatarGalleryPage ? 'No more avatars on this page.' : 'No community avatars yet. Upload one to get started.');
    avatarGalleryPrev.disabled = avatarGalleryPage === 0;
    avatarGalleryNext.disabled = !avatarGalleryHasNext;
  } catch (error) {
    console.warn('Could not load avatar gallery:', error);
    avatarGalleryStatus.textContent = 'Could not load avatars. Check the lobby connection and try again.';
  }
}
async function optimizeAvatarFile(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(360 / Math.max(bitmap.width, bitmap.height), 1);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) { bitmap.close?.(); throw new Error('This browser could not prepare the image.'); }
  context.fillStyle = '#202830';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
  if (!blob) throw new Error('This browser could not encode the avatar as WebP.');
  if (blob.size > 300000) blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.62));
  if (!blob || blob.size > 300000) throw new Error('This image is still too large after compression.');
  return { blob, width, height };
}

let selectedWeapon = 'pistol';
try { selectedWeapon = localStorage.getItem('totalburst.weapon') || 'pistol'; } catch {}
if (!WEAPONS[selectedWeapon]) selectedWeapon = 'pistol';
const weaponSystem = new WeaponSystem(document.querySelector('#ammo'), audio, () => player.position, selectedWeapon);
gunSelector.querySelectorAll('[data-weapon]').forEach((button) => {
  button.classList.toggle('weapon-selected', button.dataset.weapon === selectedWeapon);
  button.setAttribute('aria-pressed', String(button.dataset.weapon === selectedWeapon));
});
let weaponModel = null;
let gameStarted = false;
let world = null;
let lowFpsPeriods = 0;
let autoQualityStage = 0;
let menuBounds = null;
let menuOrbit = 0;
let stateSendTimer = 0;
let lastChatSentAt = 0;
let lastPingAt = 0;
let lastWorldClockSyncAt = 0;
let stepForRemoteSound = 'step0';
let killCam = null;
let killCamUntil = 0;
let killCamTimer = 0;
let sessionKills = 0;
let sessionDeaths = 0;
let sessionPlaySeconds = 0;
let indoorCheckTimer = 0;
let cachedIndoor = false;
let audioListenerTimer = 0;
let displayedBrightness = -1;

player.onAction = (type, position, yaw, soundKey) => {
  const sound = soundKey || (type === 'step' ? stepForRemoteSound : undefined);
  network.sendAction({
    type,
    position: { x: position.x, y: position.y, z: position.z },
    yaw,
    sound,
  });
};

function positionFrom(payload) {
  const p = payload?.position;
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)
    ? new THREE.Vector3(p.x, p.y, p.z) : null;
}

function raySphereDistance(origin, direction, center, radius) {
  const offset = origin.clone().sub(center);
  const halfB = offset.dot(direction);
  const c = offset.lengthSq() - radius * radius;
  const discriminant = halfB * halfB - c;
  if (discriminant < 0) return null;
  const root = Math.sqrt(discriminant);
  const near = -halfB - root;
  const far = -halfB + root;
  return near >= 0 ? near : far >= 0 ? far : null;
}

function mapHitForShot(origin, direction, range = 180) {
  if (!world) return null;
  const mapHit = new THREE.Raycaster(origin, direction, 0.05, range).intersectObject(world.map, true)[0] || null;
  const structureHit = buildSystem?.raycast(origin, direction, range) || null;
  const hit = structureHit && (!mapHit || structureHit.distance < mapHit.distance) ? structureHit : mapHit;
  if (!hit?.face && !hit?.normal) return null;
  const normal = hit.normal || hit.face.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
  return { point: hit.point.clone(), normal, distance: hit.distance, buildId: hit.id || null };
}

let selectedWallId = null;
function initializeBuildSystem() {
  if (!world || buildSystem) return;
  buildSystem = new BuildSystem(scene, camera, world, player, network);
  world.setBuildProvider(buildSystem);
  buildSystem.onStatus = (message) => {
    document.querySelector('#build-status').textContent = message;
    document.querySelector('#build-limit').textContent = `${buildSystem.limit.used} / ${buildSystem.limit.max} this hour`;
  };
  buildSystem.onEditSaved = () => {
    gameRoot.classList.remove('build-open');
    document.querySelector('#build-controls').setAttribute('aria-hidden', 'true');
    document.querySelector('#wall-save').classList.add('hidden');
    document.querySelector('#wall-cancel').classList.add('hidden');
    document.querySelector('#wall-move').classList.remove('hidden');
    const panel = document.querySelector('#wall-edit');
    if (selectedWallId) {
      panel.classList.add('wall-edit-visible');
      panel.classList.remove('hidden');
      panel.setAttribute('aria-hidden', 'false');
    }
  };
  buildSystem.onEdit = (wall) => {
    selectedWallId = wall.id;
    document.querySelector('#wall-edit-title').textContent = `WOOD ${wall.record.kind.toUpperCase()}`;
    const isWall = wall.record.kind === 'wall';
    for (const id of ['#wall-move', '#wall-rotate']) document.querySelector(id).classList.toggle('hidden', !isWall);
    document.querySelector('#wall-save').classList.add('hidden');
    document.querySelector('#wall-cancel').classList.add('hidden');
    document.querySelector('#wall-move').classList.remove('hidden');
    document.querySelector('#wall-edit-health').textContent = `${wall.record.health} / 150 HP`;
    const repairButton = document.querySelector('#wall-repair');
    repairButton.disabled = Boolean(wall.record.repair_complete_at);
    repairButton.textContent = wall.record.repair_complete_at ? 'REPAIRING…' : 'REPAIR';
    document.querySelector('#build-status').textContent = wall.record.kind === 'wall' ? 'Wall: M move · T rotate · H repair' : 'Structure: H repair';
    const panel = document.querySelector('#wall-edit');
    panel.classList.remove('hidden');
    panel.classList.add('wall-edit-visible');
    panel.setAttribute('aria-hidden', 'false');
  };
  for (const change of queuedBuildChanges) buildSystem.handleChange(change);
  queuedBuildChanges = [];
  document.querySelectorAll('[data-build-kind]').forEach((button) => button.addEventListener('click', () => {
    buildSystem.setKind(button.dataset.buildKind);
    document.querySelectorAll('[data-build-kind]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
  }));
  const closeBuild = () => { buildSystem.setMode(false); gameRoot.classList.remove('build-open'); document.querySelector('#build-controls').setAttribute('aria-hidden', 'true'); };
  document.querySelector('#build-close').addEventListener('click', closeBuild);
  document.querySelector('#place-build').addEventListener('click', () => void buildSystem.place());
  document.querySelector('#wall-move').addEventListener('click', () => {
    try {
      buildSystem.beginWallMove(selectedWallId);
      document.querySelector('#wall-move').classList.add('hidden');
      document.querySelector('#wall-rotate').classList.add('hidden');
      document.querySelector('#wall-save').classList.remove('hidden');
      document.querySelector('#wall-cancel').classList.remove('hidden');
      gameRoot.classList.add('build-open');
      document.querySelector('#build-controls').setAttribute('aria-hidden', 'false');
      document.querySelector('#build-status').textContent = 'Aim at a clear supported spot, then place the wall.';
      document.querySelector('#wall-edit').classList.remove('wall-edit-visible');
      document.querySelector('#wall-edit').setAttribute('aria-hidden', 'true');
    } catch (error) { document.querySelector('#build-status').textContent = error.message; }
  });
  document.querySelector('#wall-save').addEventListener('click', () => void buildSystem.place());
  document.querySelector('#wall-cancel').addEventListener('click', () => buildSystem.cancelWallMove());
  document.querySelector('#wall-rotate').addEventListener('click', async () => {
    try {
      const updated = await buildSystem.rotateWall(selectedWallId);
      if (updated?.health != null) document.querySelector('#wall-edit-health').textContent = `${updated.health} / 150 HP`;
    } catch (error) { document.querySelector('#build-status').textContent = error.message || 'Wall could not rotate.'; }
  });
  document.querySelector('#wall-edit-close').addEventListener('click', () => {
    if (buildSystem.editWallId) buildSystem.cancelWallMove();
    const panel = document.querySelector('#wall-edit'); panel.classList.remove('wall-edit-visible'); panel.classList.add('hidden'); panel.setAttribute('aria-hidden', 'true'); selectedWallId = null;
  });
  document.querySelector('#wall-repair').addEventListener('click', async () => {
    if (!selectedWallId) return;
    const button = document.querySelector('#wall-repair');
    button.disabled = true; button.textContent = 'REPAIRING…';
    try { await buildSystem.repair(selectedWallId); }
    catch (error) { button.disabled = false; button.textContent = 'REPAIR'; document.querySelector('#build-status').textContent = error.message || 'Repair unavailable.'; }
  });
  document.querySelector('#build-controls').setAttribute('aria-hidden', 'true');
}

let bulletMarkCount = 0;
const bulletMarkGeometry = new THREE.CircleGeometry(0.048, 8);
const bulletMarkMaterial = new THREE.MeshBasicMaterial({
  color: 0x171614, transparent: true, opacity: 0.88, side: THREE.DoubleSide,
  depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
});
let bulletMarkLimit = 12000;
let bulletMarkInstances = new THREE.InstancedMesh(bulletMarkGeometry, bulletMarkMaterial, bulletMarkLimit);
bulletMarkInstances.count = 0;
bulletMarkInstances.frustumCulled = false;
bulletMarkInstances.renderOrder = 2;
scene.add(bulletMarkInstances);
const bulletMarkTransform = new THREE.Object3D();

function growBulletMarkCapacity() {
  const expandedLimit = bulletMarkLimit * 2;
  const expanded = new THREE.InstancedMesh(bulletMarkGeometry, bulletMarkMaterial, expandedLimit);
  expanded.count = bulletMarkInstances.count;
  expanded.frustumCulled = false;
  expanded.renderOrder = 2;
  for (let i = 0; i < bulletMarkInstances.count; i += 1) {
    bulletMarkInstances.getMatrixAt(i, bulletMarkTransform.matrix);
    expanded.setMatrixAt(i, bulletMarkTransform.matrix);
  }
  expanded.instanceMatrix.needsUpdate = true;
  scene.remove(bulletMarkInstances);
  scene.add(expanded);
  bulletMarkInstances = expanded;
  bulletMarkLimit = expandedLimit;
}

function addBulletMark(hit) {
  if (!hit) return;
  if (bulletMarkCount >= bulletMarkLimit) growBulletMarkCapacity();
  const normal = hit.normal.clone().normalize();
  const index = bulletMarkCount;
  bulletMarkTransform.position.copy(hit.point).addScaledVector(normal, 0.008);
  bulletMarkTransform.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
  const scale = hit.size ?? 1;
  bulletMarkTransform.scale.set(scale, scale, 1);
  bulletMarkTransform.updateMatrix();
  bulletMarkInstances.setMatrixAt(index, bulletMarkTransform.matrix);
  bulletMarkCount += 1;
  bulletMarkInstances.count = Math.min(bulletMarkCount, bulletMarkLimit);
  bulletMarkInstances.instanceMatrix.needsUpdate = true;
}

function restoreBulletMarks(rows) {
  for (const row of rows) {
    addBulletMark({
      point: new THREE.Vector3(row.x, row.y, row.z),
      normal: new THREE.Vector3(row.nx, row.ny, row.nz),
      size: row.weapon === 'shotgun' ? 0.72 : row.weapon === 'minigun' ? 0.78 : 1,
    });
  }
}

function shotHitsLocalPlayer(action, mapHit = null, range = 180) {
  if (!world || player.health <= 0) return null;
  const originData = action.origin;
  const directionData = action.direction;
  if (!originData || !directionData) return null;
  const origin = new THREE.Vector3(originData.x, originData.y, originData.z);
  const direction = new THREE.Vector3(directionData.x, directionData.y, directionData.z).normalize();
  const crouched = player.isCrouching || player.isSliding;
  const feet = player.position;
  const bodyCenter = new THREE.Vector3(feet.x, feet.y + (crouched ? 0.60 : 1.00), feet.z);
  const headCenter = new THREE.Vector3(feet.x, feet.y + (crouched ? 1.08 : 1.73), feet.z);
  const bodyDistance = raySphereDistance(origin, direction, bodyCenter, crouched ? 0.49 : 0.58);
  const headDistance = raySphereDistance(origin, direction, headCenter, crouched ? 0.25 : 0.30);
  let distance = null;
  let headshot = false;
  if (headDistance !== null) { distance = headDistance; headshot = true; }
  if (bodyDistance !== null && (distance === null || bodyDistance < distance)) { distance = bodyDistance; headshot = false; }
  if (distance === null || distance > range || (mapHit && mapHit.distance < distance)) return null;
  return { distance, headshot };
}

function nearestRemotePlayerHit(origin, direction, ignoreId = null, range = 180) {
  let closest = null;
  for (const state of remotes.values()) {
    if (!state?.user_id || state.user_id === ignoreId) continue;
    const crouched = Boolean(state.crouching || state.sliding);
    const body = new THREE.Vector3(state.x, state.y + (crouched ? 0.60 : 1.00), state.z);
    const head = new THREE.Vector3(state.x, state.y + (crouched ? 1.08 : 1.73), state.z);
    const bodyDistance = raySphereDistance(origin, direction, body, crouched ? 0.49 : 0.58);
    const headDistance = raySphereDistance(origin, direction, head, crouched ? 0.25 : 0.30);
    for (const hit of [
      bodyDistance === null ? null : { distance: bodyDistance, headshot: false },
      headDistance === null ? null : { distance: headDistance, headshot: true },
    ]) {
      if (hit && hit.distance <= range && (!closest || hit.distance < closest.distance)) closest = { ...hit, user_id: state.user_id };
    }
  }
  return closest;
}

function showDamageFlash() {
  damageFlash.classList.remove('damage-active');
  void damageFlash.offsetWidth;
  damageFlash.classList.add('damage-active');
  window.setTimeout(() => damageFlash.classList.remove('damage-active'), 450);
}

function showHitMarker(headshot = false) {
  hitMarker.dataset.headshot = String(Boolean(headshot));
  hitMarker.classList.remove('hit-marker-active');
  void hitMarker.offsetWidth;
  hitMarker.classList.add('hit-marker-active');
  window.setTimeout(() => hitMarker.classList.remove('hit-marker-active'), 260);
}

function showKillBanner(action) {
  const headshot = Boolean(action.headshot);
  killBanner.dataset.headshot = String(headshot);
  killTitle.textContent = headshot ? 'HEADSHOT KILL!!' : 'KILL!';
  killTarget.textContent = `Killed ${cleanUsername(action.victim_username || 'Player')}`;
  killBanner.classList.add('kill-banner-active');
  window.clearTimeout(showKillBanner.timeoutId);
  showKillBanner.timeoutId = window.setTimeout(() => killBanner.classList.remove('kill-banner-active'), 3600);
}

let weaponLoadSerial = 0;
async function selectWeapon(kind) {
  if (!WEAPONS[kind]) return;
  selectedWeapon = kind;
  weaponSystem.setWeapon(kind);
  try { localStorage.setItem('totalburst.weapon', kind); } catch {}
  gunSelector.querySelectorAll('[data-weapon]').forEach((button) => {
    button.classList.toggle('weapon-selected', button.dataset.weapon === kind);
    button.setAttribute('aria-pressed', String(button.dataset.weapon === kind));
  });
  const serial = ++weaponLoadSerial;
  try {
    const model = await loadWeapon(camera, kind);
    if (serial !== weaponLoadSerial) return;
    weaponModel = model;
    player.setWeapon(model);
    model.visible = gameStarted && !player.thirdPerson;
  } catch (error) {
    console.error(`Could not load ${kind}:`, error);
  }
}

function beginKillCam(killerId, killerName) {
  killCam = { killerId, killerName: cleanUsername(killerName || 'Player') };
  killCamUntil = performance.now() + 3000;
  deathKiller.textContent = `Killed by ${killCam.killerName}`;
  deathMenu.classList.remove('hidden');
  deathMenu.setAttribute('aria-hidden', 'false');
  gameRoot.classList.add('death-cam');
  input.setBlocked(true);
  weaponSystem.fireHeld = false;
  player.isAiming = false;
  if (document.pointerLockElement) document.exitPointerLock();
  gameRoot.classList.remove('death-cam-finished');
  gameRoot.classList.remove('gun-choice-open');
}

function updateKillCamCamera(dt) {
  const targetState = killCam?.killerId ? remotes.get(killCam.killerId) : null;
  if (!targetState) return;
  const yaw = targetState.yaw || 0;
  const target = new THREE.Vector3(targetState.x, targetState.y + 1.15, targetState.z);
  const desired = new THREE.Vector3(
    targetState.x + Math.sin(yaw) * 3.2,
    targetState.y + 2.0,
    targetState.z + Math.cos(yaw) * 3.2,
  );
  camera.position.lerp(desired, 1 - Math.exp(-5 * dt));
  camera.lookAt(target);
}

function respawnFromKillCam() {
  if (!player.isDead) return;
  window.clearTimeout(killCamTimer);
  killCam = null;
  deathMenu.classList.add('hidden');
  deathMenu.setAttribute('aria-hidden', 'true');
  gameRoot.classList.remove('death-cam', 'gun-choice-open');
  player.respawn();
  input.setBlocked(false);
  weaponSystem.fireHeld = false;
  const request = renderer.domElement.requestPointerLock?.();
  if (request?.catch) request.catch(() => {});
}

function leaveDeathCamForMenu() {
  window.clearTimeout(killCamTimer);
  killCam = null;
  player.respawn();
  gameStarted = false;
  input.setBlocked(false);
  gameRoot.classList.remove('game-active', 'death-cam', 'gun-choice-open');
  deathMenu.classList.add('hidden');
  menu.classList.remove('menu-hidden');
  audio.setLobbyMusicLevel(1);
  if (!lobbyMusicMuted) void audio.setLobbyMusicEnabled(true).catch((error) => console.warn('Lobby music unavailable:', error));
  if (document.pointerLockElement) document.exitPointerLock();
}

function handleRemoteAction(action) {
  const position = positionFrom(action);
  if (action.type === 'chat-message') {
    appendChat(action.username, action.text, false, action.id);
    return;
  }
  if (action.type === 'hit') {
    if (action.shooter_id === network.userId) showHitMarker(action.headshot);
    return;
  }
  if (action.type === 'shot') {
    let damage = 0;
    let headshot = false;
    const pellets = action.pellets?.length ? action.pellets : [{ origin: action.origin, direction: action.direction, impact: action.impact }];
    const spec = WEAPONS[action.weapon] || WEAPONS.pistol;
    for (const pellet of pellets) {
      const originData = pellet.origin || action.origin;
      const directionData = pellet.direction || action.direction;
      if (!originData || !directionData) continue;
      const origin = new THREE.Vector3(originData.x, originData.y, originData.z);
      const direction = new THREE.Vector3(directionData.x, directionData.y, directionData.z).normalize();
      if (!Number.isFinite(origin.x) || !Number.isFinite(direction.x)) continue;
      const impact = pellet.impact;
      if (impact?.point && impact?.normal) {
        addBulletMark({
          point: new THREE.Vector3(impact.point.x, impact.point.y, impact.point.z),
          normal: new THREE.Vector3(impact.normal.x, impact.normal.y, impact.normal.z),
          size: action.weapon === 'shotgun' ? 0.72 : action.weapon === 'minigun' ? 0.78 : 1,
        });
      }
      const mapHit = mapHitForShot(origin, direction, spec.range);
      const playerHit = action.user_id !== network.userId ? shotHitsLocalPlayer({ ...action, origin: originData, direction: directionData }, mapHit, spec.range) : null;
      if (playerHit) {
        damage += playerHit.headshot ? 100 : spec.damage;
        headshot ||= playerHit.headshot;
      }
    }
    if (damage > 0) {
      player.takeDamage(damage, action.user_id, headshot, action.username);
      network.sendAction({
        type: 'hit', shooter_id: action.user_id, target_id: network.userId,
        target_name: cleanUsername(usernameInput.value), headshot,
        position: { x: player.position.x, y: player.position.y + player.currentEyeHeight, z: player.position.z },
      });
    }
  }
  if (position) {
    if (action.type === 'shot') {
      const now = performance.now();
      const last = remoteShotAudioAt.get(action.user_id) || 0;
      if (action.weapon !== 'minigun' || now - last >= 220) {
        remoteShotAudioAt.set(action.user_id, now);
        const key = WEAPONS[action.weapon]?.sound || 'shot';
        void audio.playAt(key, position, action.weapon === 'minigun' ? 0.035 : 0.055, action.weapon === 'minigun' ? 3.2 : 1, action.weapon === 'minigun' ? 0.14 : undefined);
      }
    }
    if (action.type === 'reload') void audio.playAt('reload', position, 0.04, 1.2);
    if (action.type === 'step' && action.sound) void audio.playAt(action.sound, position, 0.025);
    if (action.type === 'slide') void audio.playAt('slide', position, 0.035);
    if (action.type === 'death') void audio.playAt('death', position, 0.06);
  }
  if (action.type === 'death' && action.killer_id === network.userId) {
    sessionKills += 1;
    void network.addStat('kills');
    showKillBanner(action);
    void audio.playAt('kill', player.position, 0.25);
    if (action.headshot) void audio.playAt('headshot', player.position, 0.25);
  }
}

player.onDamage = () => showDamageFlash();
player.onDeath = (killerId, headshot, killerName) => {
  sessionDeaths += 1;
  updateSessionDeathStats();
  void network.addStat('deaths');
  network.sendAction({
    type: 'death',
    killer_id: killerId,
    headshot,
    killer_name: killerName,
    victim_username: cleanUsername(usernameInput.value),
    position: { x: player.position.x, y: player.position.y, z: player.position.z },
  });
  beginKillCam(killerId, killerName);
};

weaponSystem.onShot = (spec) => {
  if (weaponModel) weaponModel.userData.recoil = spec.recoil;
  camera.updateMatrixWorld();
  const origin = camera.getWorldPosition(new THREE.Vector3());
  const forward = camera.getWorldDirection(new THREE.Vector3());
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const pellets = [];
  const savedImpacts = [];
  for (let i = 0; i < spec.pellets; i += 1) {
    const x = (Math.random() * 2 - 1) * spec.spread;
    const y = (Math.random() * 2 - 1) * spec.spread;
    const direction = forward.clone().addScaledVector(right, x).addScaledVector(up, y).normalize();
    const mapHit = mapHitForShot(origin, direction, spec.range);
    const remoteHit = nearestRemotePlayerHit(origin, direction, network.userId, spec.range);
    let impact = null;
    if (mapHit && (!remoteHit || mapHit.distance < remoteHit.distance)) {
      impact = {
        point: { x: mapHit.point.x, y: mapHit.point.y, z: mapHit.point.z },
        normal: { x: mapHit.normal.x, y: mapHit.normal.y, z: mapHit.normal.z },
        build_id: mapHit.buildId,
      };
      if (mapHit.buildId) void buildSystem?.damage(mapHit.buildId, spec.damage);
      const size = spec.id === 'shotgun' ? 0.72 : spec.id === 'minigun' ? 0.78 : 1;
      addBulletMark({ point: mapHit.point, normal: mapHit.normal, size });
      savedImpacts.push({ x: mapHit.point.x, y: mapHit.point.y, z: mapHit.point.z, nx: mapHit.normal.x, ny: mapHit.normal.y, nz: mapHit.normal.z });
    }
    pellets.push({ origin: { x: origin.x, y: origin.y, z: origin.z }, direction: { x: direction.x, y: direction.y, z: direction.z }, impact });
  }
  network.sendAction({
    type: 'shot',
    weapon: spec.id,
    damage: spec.damage,
    pellets,
    position: { x: player.position.x, y: player.position.y + player.currentEyeHeight * 0.7, z: player.position.z },
  });
  if (savedImpacts.length) void network.saveBulletHoles(savedImpacts, spec.id).catch((error) => console.warn('Bullet marks could not be saved:', error));
};
weaponSystem.onReload = () => network.sendAction({
  type: 'reload',
  position: { x: player.position.x, y: player.position.y + 1, z: player.position.z },
});

renderer.domElement.addEventListener('mousedown', (event) => {
  if (!gameStarted || pauseMenuOpen || player.isDead) return;
  if (event.button === 0 && buildSystem?.mode) { event.preventDefault(); void buildSystem.place(); return; }
  if (input.mouseMatches('aim', event.button)) {
    event.preventDefault();
    player.isAiming = true;
    return;
  }
  if (!input.mouseMatches('shoot', event.button)) return;
  event.preventDefault();
  weaponSystem.fireHeld = true;
  weaponSystem.shoot();
});
document.addEventListener('mouseup', (event) => {
  if (input.mouseMatches('shoot', event.button)) weaponSystem.fireHeld = false;
  if (input.mouseMatches('aim', event.button)) player.isAiming = false;
});
window.addEventListener('blur', () => { weaponSystem.fireHeld = false; player.isAiming = false; });
renderer.domElement.addEventListener('click', () => {
  if (gameStarted && !pauseMenuOpen && !controls.isLocked && renderer.domElement.requestPointerLock) {
    const request = renderer.domElement.requestPointerLock();
    if (request?.catch) request.catch(() => {});
  }
});
document.addEventListener('pointerlockchange', () => {
  controls.isLocked = document.pointerLockElement === renderer.domElement;
  gameRoot.classList.toggle('pointer-locked', controls.isLocked);
  if (!controls.isLocked) { weaponSystem.fireHeld = false; player.isAiming = false; }
  if (gameStarted && !player.isDead && !killCam && !controls.isLocked && !pauseMenuOpen) showPauseMenu();
});
document.addEventListener('pointermove', (event) => {
  if (gameStarted && !pauseMenuOpen && controls.isLocked) player.look(event.movementX, event.movementY);
});
renderer.domElement.addEventListener('contextmenu', (event) => event.preventDefault());

const hoverSound = () => { void audio.resume().then(() => audio.playAt('hover', camera.position, 0.08)); };
playButton.addEventListener('pointerenter', hoverSound);
document.querySelector('#chat-send').addEventListener('pointerenter', hoverSound);
document.querySelectorAll('.menu-button, #fullscreen-button').forEach((button) => button.addEventListener('pointerenter', hoverSound));
document.querySelector('#avatar-upload-button').addEventListener('click', () => {
  if (!network.connected) {
    appendChat('', 'Avatar upload needs an active lobby connection.', true);
    return;
  }
  avatarFileInput.click();
});
document.querySelector('#avatar-gallery-button').addEventListener('click', () => {
  avatarGallery.classList.remove('hidden');
  avatarGallery.setAttribute('aria-hidden', 'false');
  void loadAvatarGalleryPage(0);
});
document.querySelector('#avatar-gallery-close').addEventListener('click', () => {
  avatarGallery.classList.add('hidden');
  avatarGallery.setAttribute('aria-hidden', 'true');
});
avatarGalleryPrev.addEventListener('click', () => { if (avatarGalleryPage > 0) void loadAvatarGalleryPage(avatarGalleryPage - 1); });
avatarGalleryNext.addEventListener('click', () => { if (avatarGalleryHasNext) void loadAvatarGalleryPage(avatarGalleryPage + 1); });
avatarGalleryApply.addEventListener('click', async () => {
  if (!selectedGalleryAvatar) return;
  avatarGalleryStatus.textContent = 'Applying avatar…';
  avatarGalleryApply.disabled = true;
  try {
    await network.setAvatarUrl(selectedGalleryAvatar.avatar_url);
    await loadAvatarTexture(selectedGalleryAvatar.avatar_url);
    avatarGalleryStatus.textContent = 'Avatar applied.';
    window.setTimeout(() => {
      avatarGallery.classList.add('hidden');
      avatarGallery.setAttribute('aria-hidden', 'true');
    }, 350);
  } catch (error) {
    console.warn('Could not apply avatar:', error);
    avatarGalleryStatus.textContent = 'Could not apply that avatar. Try another one.';
    avatarGalleryApply.disabled = false;
  }
});
avatarFileInput.addEventListener('change', async () => {
  const file = avatarFileInput.files?.[0];
  avatarFileInput.value = '';
  if (!file) return;
  const uploadButton = document.querySelector('#avatar-upload-button');
  uploadButton.disabled = true;
  uploadButton.textContent = 'UPLOADING…';
  try {
    const optimized = await optimizeAvatarFile(file);
    const avatar = await network.uploadAvatarBlob(optimized.blob, optimized.width, optimized.height);
    await loadAvatarTexture(avatar.avatar_url);
    appendChat('', 'Avatar uploaded and applied.', true);
  } catch (error) {
    console.warn('Could not upload avatar:', error);
    appendChat('', error?.message || 'Avatar upload failed. Try another image.', true);
  } finally {
    uploadButton.disabled = false;
    uploadButton.textContent = 'UPLOAD OWN';
  }
});
usernameInput.addEventListener('change', () => {
  usernameInput.value = cleanUsername(usernameInput.value);
  try { localStorage.setItem('totalburst.username', usernameInput.value); } catch {}
  void network.setUsername(usernameInput.value).catch((error) => console.warn(error));
});
usernameInput.addEventListener('input', updateMenuAvatarName);

const settings = { sensitivity: 1, master: 0.65, lobby: 0.65, gun: 1, ambient: 0.45, footsteps: 1, reload: 1, fov: 65, fpsCap: 120, resolution: 1, vsync: true, performanceMode: false };
try { Object.assign(settings, JSON.parse(localStorage.getItem('totalburst.settings') || '{}')); } catch {}
settings.fov = THREE.MathUtils.clamp(Number(settings.fov) || 65, 50, 100);
settings.fpsCap = [30, 60, 90, 120, 180, 240, 0].includes(Number(settings.fpsCap)) ? Number(settings.fpsCap) : 120;
settings.performanceMode = Boolean(settings.performanceMode);
camera.fov = settings.fov;
camera.updateProjectionMatrix();
player.sensitivity = settings.sensitivity;
audio.setVolume('master', settings.master);
audio.setVolume('lobby', settings.lobby);
for (const channel of ['gun', 'ambient', 'footsteps', 'reload']) audio.setVolume(channel, settings[channel]);

const settingBindings = [
  ['sensitivity-setting', 'sensitivity', 'sensitivity-value'],
  ['master-volume-setting', 'master', 'master-volume-value'],
  ['lobby-volume-setting', 'lobby', 'lobby-volume-value'],
  ['gun-volume-setting', 'gun', 'gun-volume-value'],
  ['ambient-volume-setting', 'ambient', 'ambient-volume-value'],
  ['footsteps-volume-setting', 'footsteps', 'footsteps-volume-value'],
  ['reload-volume-setting', 'reload', 'reload-volume-value'],
];
for (const [inputId, key, outputId] of settingBindings) {
  const control = document.getElementById(inputId);
  const output = document.getElementById(outputId);
  control.value = String(settings[key]);
  output.value = key === 'sensitivity' ? `${settings[key].toFixed(1)}x` : `${Math.round(settings[key] * 100)}%`;
  control.addEventListener('input', () => {
    settings[key] = Number(control.value);
    output.value = `${key === 'sensitivity' ? settings[key].toFixed(1) : Math.round(settings[key] * 100)}${key === 'sensitivity' ? 'x' : '%'}`;
    if (key === 'sensitivity') player.sensitivity = settings.sensitivity;
    else audio.setVolume(key, settings[key]);
    try { localStorage.setItem('totalburst.settings', JSON.stringify(settings)); } catch {}
  });
}

const fovControl = document.querySelector('#fov-setting');
const fovOutput = document.querySelector('#fov-value');
fovControl.value = String(settings.fov);
fovOutput.value = `${settings.fov}°`;
fovControl.addEventListener('input', () => {
  settings.fov = Number(fovControl.value);
  camera.fov = settings.fov;
  camera.updateProjectionMatrix();
  fovOutput.value = `${settings.fov}°`;
  try { localStorage.setItem('totalburst.settings', JSON.stringify(settings)); } catch {}
});

const fpsCapControl = document.querySelector('#fps-cap-setting');
fpsCapControl.value = String(settings.fpsCap);
fpsCapControl.addEventListener('change', () => {
  settings.fpsCap = Number(fpsCapControl.value);
  try { localStorage.setItem('totalburst.settings', JSON.stringify(settings)); } catch {}
});

const performanceControl = document.querySelector('#performance-mode-setting');
performanceControl.checked = settings.performanceMode;
function applyRenderQuality() {
  const manual = settings.performanceMode;
  const reduced = manual || autoQualityStage >= 1;
  renderer.shadowMap.enabled = !reduced;
  sun.castShadow = !reduced;
  camera.far = manual ? 240 : 900;
  camera.updateProjectionMatrix();
  const qualityPixelRatio = manual ? 0.78 : autoQualityStage >= 2 ? 0.82 : reduced ? 1 : renderer.maxPixelRatio;
  const dprCap = qualityPixelRatio * settings.resolution;
  renderer.setPixelRatio(Math.min(devicePixelRatio, dprCap));
  if (typeof rain.setQualityEnabled === 'function') rain.setQualityEnabled(!manual && autoQualityStage < 3);
  renderer.setSize(innerWidth, innerHeight);
}
const resolutionControl = document.querySelector('#resolution-setting');
settings.resolution = [1, 0.85, 0.7, 0.5].includes(Number(settings.resolution)) ? Number(settings.resolution) : 1;
resolutionControl.value = String(settings.resolution);
resolutionControl.addEventListener('change', () => { settings.resolution = Number(resolutionControl.value); applyRenderQuality(); saveSettings(); });
const vsyncControl = document.querySelector('#vsync-setting');
settings.vsync = settings.vsync !== false;
vsyncControl.checked = settings.vsync;
vsyncControl.addEventListener('change', () => { settings.vsync = vsyncControl.checked; saveSettings(); });
function saveSettings() { try { localStorage.setItem('totalburst.settings', JSON.stringify(settings)); } catch {} }
function applyPerformanceMode() {
  settings.performanceMode = performanceControl.checked;
  applyRenderQuality();
  if (settings.performanceMode && settings.fpsCap === 0) {
    settings.fpsCap = 60;
    fpsCapControl.value = '60';
  }
  lowFpsPeriods = 0;
  try { localStorage.setItem('totalburst.settings', JSON.stringify(settings)); } catch {}
}
performanceControl.addEventListener('change', applyPerformanceMode);
applyPerformanceMode();

const bindingNames = { forward: 'Move forward', backward: 'Move backward', left: 'Move left', right: 'Move right', jump: 'Jump', crouch: 'Crouch', slide: 'Slide', reload: 'Reload', view: 'Change view', chat: 'Open chat', aimKey: 'Aim (key)', aim: 'Aim (mouse)', shootKey: 'Shoot (key)', shoot: 'Shoot (mouse)' };
const keybindList = document.querySelector('#keybind-list');
let pendingBinding = null;
const displayCode = (code) => code.startsWith('Key') ? code.slice(3) : code.startsWith('Control') ? code.replace('Control', 'Ctrl ') : code.startsWith('Shift') ? code.replace('Shift', 'Shift ') : code === 'Space' ? 'Space' : code.replace('Mouse0', 'LMB').replace('Mouse1', 'MMB').replace('Mouse2', 'RMB');
function renderKeybinds() {
  keybindList.replaceChildren();
  for (const [action, label] of Object.entries(bindingNames)) {
    const row = document.createElement('div');
    row.className = 'keybind-row';
    const name = document.createElement('span'); name.textContent = label;
    const button = document.createElement('button'); button.type = 'button'; button.className = 'keybind-button';
    const code = action === 'shoot' || action === 'aim' ? input.mouseBindings[action] : input.bindings[action];
    button.textContent = pendingBinding === action ? 'PRESS KEY…' : displayCode(code);
    button.addEventListener('click', () => { pendingBinding = action; renderKeybinds(); });
    row.append(name, button); keybindList.appendChild(row);
  }
  for (const action of ['forward', 'backward', 'left', 'right', 'jump', 'reload']) {
    const hint = document.querySelector(`#hint-${action}`);
    if (hint) hint.textContent = displayCode(input.bindings[action]);
  }
  document.querySelector('#hint-slide').textContent = displayCode(input.bindings.slide);
  document.querySelector('#hint-crouch').textContent = displayCode(input.bindings.crouch);
  document.querySelector('#hint-chat').textContent = displayCode(input.bindings.chat);
  document.querySelector('#hint-shoot').textContent = displayCode(input.mouseBindings.shoot);
  document.querySelector('#hint-shoot-key').textContent = displayCode(input.bindings.shootKey);
  document.querySelector('#hint-aim').textContent = displayCode(input.mouseBindings.aim);
  document.querySelector('#hint-aim-key').textContent = displayCode(input.bindings.aimKey);
  document.querySelector('#hint-view').textContent = displayCode(input.bindings.view);
  document.querySelector('#hint-crouch').textContent = `${displayCode(input.bindings.crouch)} / C`;
}
renderKeybinds();
document.querySelectorAll('[data-settings-tab]').forEach((tab) => tab.addEventListener('click', () => {
  document.querySelectorAll('[data-settings-tab]').forEach((item) => item.classList.toggle('active', item === tab));
  document.querySelectorAll('[data-settings-panel]').forEach((panel) => panel.classList.toggle('active', panel.dataset.settingsPanel === tab.dataset.settingsTab));
}));
document.addEventListener('mousedown', (event) => {
  if (!pendingBinding || !['shoot', 'aim'].includes(pendingBinding)) return;
  event.preventDefault();
  input.setMousebind(pendingBinding, event.button);
  pendingBinding = null; renderKeybinds();
});

function showPauseMenu() {
  if (!gameStarted) return;
  closeChat();
  playerList.classList.remove('players-visible');
  playerList.setAttribute('aria-hidden', 'true');
  pauseMenuOpen = true;
  if (buildSystem?.mode) { buildSystem.setMode(false); gameRoot.classList.remove('build-open'); }
  audio.setLobbyMusicLevel(1);
  input.setBlocked(true);
  gameRoot.classList.add('pause-open');
  gameRoot.classList.remove('game-active');
  pauseMenu.classList.remove('hidden');
  pauseMenu.setAttribute('aria-hidden', 'false');
  settingsMenu.classList.add('hidden');
  settingsMenu.setAttribute('aria-hidden', 'true');
}

function resumeGame() {
  pauseMenuOpen = false;
  audio.setLobbyMusicLevel(0.33);
  input.setBlocked(false);
  gameRoot.classList.remove('pause-open');
  pauseMenu.classList.add('hidden');
  settingsMenu.classList.add('hidden');
  pauseMenu.setAttribute('aria-hidden', 'true');
  settingsMenu.setAttribute('aria-hidden', 'true');
  gameRoot.classList.add('game-active');
  input.setBlocked(false);
  if (renderer.domElement.requestPointerLock) {
    const request = renderer.domElement.requestPointerLock();
    if (request?.catch) request.catch(() => {});
  }
}

function openChat() {
  if (pauseMenuOpen || chatOpen) return;
  chatOpen = true;
  chatBox.classList.add('chat-open');
  chatInput.readOnly = false;
  chatInput.placeholder = 'Message…';
  chatInput.setAttribute('aria-label', 'Chat message');
  chatInput.focus();
}

function closeChat() {
  if (!chatOpen) return;
  chatOpen = false;
  chatBox.classList.remove('chat-open');
  chatInput.readOnly = true;
  chatInput.placeholder = 'Press Enter to chat';
  chatInput.setAttribute('aria-label', 'Press Enter to chat');
  chatInput.blur();
}

chatInput.addEventListener('click', () => { if (!chatOpen) openChat(); });

const touchStick = document.querySelector('#touch-stick');
const touchKnob = document.querySelector('#touch-stick-knob');
let moveTouchId = null;
let lookTouchId = null;
let previousLookTouch = null;
function updateTouchStickAt(clientX, clientY) {
  const rect = touchStick.getBoundingClientRect();
  const dx = clientX - (rect.left + rect.width / 2);
  const dy = clientY - (rect.top + rect.height / 2);
  const radius = Math.max(1, rect.width * 0.42);
  const length = Math.hypot(dx, dy) || 1;
  const scale = Math.min(1, radius / length);
  const x = dx * scale;
  const y = dy * scale;
  touchKnob.style.transform = `translate(${x}px, ${y}px)`;
  input.touchSideways = x / radius;
  input.touchForward = -y / radius;
}
function releaseMoveTouch() {
  moveTouchId = null;
  input.touchForward = input.touchSideways = 0;
  touchKnob.style.transform = 'translate(0, 0)';
}
function findTouch(list, id) { for (const touch of list) if (touch.identifier === id) return touch; return null; }
function onTouchStart(event) {
  if (!gameStarted || pauseMenuOpen) return;
  for (const touch of event.changedTouches) {
    const target = document.elementFromPoint(touch.clientX, touch.clientY);
    if (target?.closest('#touch-stick') && moveTouchId === null) {
      moveTouchId = touch.identifier;
      event.preventDefault();
      updateTouchStickAt(touch.clientX, touch.clientY);
    } else if (target?.closest('#touch-controls, #chat, #leaderboard, #player-list, #pause-menu, #settings-menu')) {
      continue;
    } else if (touch.clientX >= innerWidth * 0.48 && lookTouchId === null) {
      lookTouchId = touch.identifier;
      previousLookTouch = { x: touch.clientX, y: touch.clientY };
      event.preventDefault();
    }
  }
}
function onTouchMove(event) {
  if (moveTouchId === null && lookTouchId === null) return;
  const movement = findTouch(event.touches, moveTouchId);
  if (movement) { updateTouchStickAt(movement.clientX, movement.clientY); event.preventDefault(); }
  const look = findTouch(event.touches, lookTouchId);
  if (look && previousLookTouch) {
    player.look((look.clientX - previousLookTouch.x) * 2.2, (look.clientY - previousLookTouch.y) * 2.2);
    previousLookTouch = { x: look.clientX, y: look.clientY };
    event.preventDefault();
  }
}
function onTouchEnd(event) {
  if (findTouch(event.changedTouches, moveTouchId)) releaseMoveTouch();
  if (findTouch(event.changedTouches, lookTouchId)) { lookTouchId = null; previousLookTouch = null; }
}
document.addEventListener('touchstart', onTouchStart, { passive: false });
document.addEventListener('touchmove', onTouchMove, { passive: false });
document.addEventListener('touchend', onTouchEnd, { passive: false });
document.addEventListener('touchcancel', onTouchEnd, { passive: false });

const touchHeld = new Set();
function startTouchAction(button) {
  const action = button.dataset.touch;
  if (touchHeld.has(action)) return;
  touchHeld.add(action);
  button.classList.add('touch-active');
  if (action === 'build') {
    if (!buildSystem || !gameStarted || pauseMenuOpen) return;
    const enabled = !buildSystem.mode;
    buildSystem.setMode(enabled);
    gameRoot.classList.toggle('build-open', enabled);
    document.querySelector('#build-controls').setAttribute('aria-hidden', String(!enabled));
  }
  else if (action === 'shoot') {
    if (buildSystem?.mode) void buildSystem.place();
    else { weaponSystem.fireHeld = true; weaponSystem.shoot(); }
  }
  else if (action === 'aim') player.isAiming = true;
  else if (action === 'flashlight') flashlight.visible = !flashlight.visible;
  else input.setTouchAction(action, true);
}
function stopTouchAction(button) {
  const action = button.dataset.touch;
  touchHeld.delete(action);
  button.classList.remove('touch-active');
  if (action === 'shoot') weaponSystem.fireHeld = false;
  else if (action === 'build') return;
  else if (action === 'aim') player.isAiming = false;
  else input.setTouchAction(action, false);
}
document.querySelectorAll('[data-touch]').forEach((button) => {
  button.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') return;
    event.preventDefault();
    startTouchAction(button);
  });
  button.addEventListener('pointerup', (event) => { if (event.pointerType !== 'touch') stopTouchAction(button); });
  button.addEventListener('pointercancel', (event) => { if (event.pointerType !== 'touch') stopTouchAction(button); });
  button.addEventListener('touchstart', (event) => { event.preventDefault(); startTouchAction(button); }, { passive: false });
  button.addEventListener('touchend', (event) => { event.preventDefault(); stopTouchAction(button); }, { passive: false });
  button.addEventListener('touchcancel', () => stopTouchAction(button), { passive: true });
});

document.addEventListener('keydown', (event) => {
  if (gameStarted && !pauseMenuOpen && !chatOpen && !player.isDead && event.code === 'KeyZ' && !event.repeat) {
    event.preventDefault();
    document.querySelector('#quick-chat-panel').classList.toggle('quick-chat-visible');
    return;
  }
  const quickPanel = document.querySelector('#quick-chat-panel');
  if (quickPanel.classList.contains('quick-chat-visible') && /^[1-5]$/.test(event.key)) {
    event.preventDefault();
    const messages = ['Nice shot!', 'Total burst is so tuff!', 'Fuck u asshole', 'U aint tuff', 'Ez shot'];
    quickPanel.classList.remove('quick-chat-visible');
    const text = messages[Number(event.key) - 1];
    void network.sendChat(text).then((message) => message ? appendChat(message.username, message.message, false, message.id) : appendChat('', 'Chat is offline until Supabase setup is complete.', true));
    return;
  }
  if (gameStarted && !pauseMenuOpen && !player.isDead && event.code === 'KeyF' && !event.repeat) {
    event.preventDefault();
    flashlight.visible = !flashlight.visible;
    return;
  }
  if (pendingBinding && !['shoot', 'aim'].includes(pendingBinding)) {
    event.preventDefault();
    input.setKeybind(pendingBinding, event.code);
    pendingBinding = null; renderKeybinds(); return;
  }
  if (gameStarted && !pauseMenuOpen && !chatOpen && buildSystem?.mode && !buildSystem.editWallId && /^Digit[1-3]$/.test(event.code)) {
    event.preventDefault();
    const kinds = ['wall', 'floor', 'ramp'];
    const kind = kinds[Number(event.code.slice(-1)) - 1];
    buildSystem.setKind(kind);
    document.querySelectorAll('[data-build-kind]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.buildKind === kind)));
    return;
  }
  if (gameStarted && !pauseMenuOpen && !chatOpen && buildSystem?.editWallId && event.code === 'Enter') {
    event.preventDefault();
    void buildSystem.place();
    return;
  }
  if (gameStarted && !pauseMenuOpen && !chatOpen && buildSystem?.editWallId && event.code === 'Escape') {
    event.preventDefault();
    buildSystem.cancelWallMove();
    return;
  }
  if (gameStarted && !pauseMenuOpen && !chatOpen && selectedWallId && event.code === 'KeyM' && !event.repeat) {
    event.preventDefault();
    try {
      buildSystem.beginWallMove(selectedWallId);
      document.querySelector('#wall-move').classList.add('hidden');
      document.querySelector('#wall-rotate').classList.add('hidden');
      document.querySelector('#wall-save').classList.remove('hidden');
      document.querySelector('#wall-cancel').classList.remove('hidden');
      gameRoot.classList.add('build-open');
      document.querySelector('#build-controls').setAttribute('aria-hidden', 'false');
      document.querySelector('#wall-edit').classList.remove('wall-edit-visible');
      document.querySelector('#wall-edit').setAttribute('aria-hidden', 'true');
    } catch (error) { document.querySelector('#build-status').textContent = error.message; }
    return;
  }
  if (gameStarted && !pauseMenuOpen && !chatOpen && selectedWallId && event.code === 'KeyT' && !event.repeat) {
    event.preventDefault();
    void buildSystem.rotateWall(selectedWallId).catch((error) => { document.querySelector('#build-status').textContent = error.message; });
    return;
  }
  if (gameStarted && !pauseMenuOpen && !chatOpen && selectedWallId && event.code === 'KeyH' && !event.repeat) {
    event.preventDefault();
    void buildSystem.repair(selectedWallId).catch((error) => { document.querySelector('#build-status').textContent = error.message; });
    return;
  }
  if (gameStarted && !pauseMenuOpen && !chatOpen && !player.isDead && event.code === 'KeyB' && !event.repeat && buildSystem) {
    event.preventDefault();
    const enabled = !buildSystem.mode;
    buildSystem.setMode(enabled);
    gameRoot.classList.toggle('build-open', enabled);
    document.querySelector('#build-controls').setAttribute('aria-hidden', String(!enabled));
    return;
  }
  if (gameStarted && !pauseMenuOpen && !chatOpen && !player.isDead && event.code === 'KeyG' && !event.repeat && buildSystem) {
    event.preventDefault();
    const panel = document.querySelector('#wall-edit');
    if (panel.classList.contains('wall-edit-visible')) {
      if (buildSystem.editWallId) buildSystem.cancelWallMove();
      panel.classList.remove('wall-edit-visible');
      panel.classList.add('hidden');
      panel.setAttribute('aria-hidden', 'true');
      selectedWallId = null;
    } else void buildSystem.interactWall();
    return;
  }
  if (player.isDead && input.matches('jump', event.code)) {
    event.preventDefault();
    respawnFromKillCam();
    return;
  }
  if (input.matches('chat', event.code) && !pauseMenuOpen && !chatOpen) {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    event.preventDefault();
    openChat();
    return;
  }
  if (!event.repeat && gameStarted && !pauseMenuOpen && !chatOpen && !player.isDead) {
    if (input.matches('shootKey', event.code) && !buildSystem?.mode) {
      event.preventDefault();
      weaponSystem.fireHeld = true;
      weaponSystem.shoot();
    }
    if (input.matches('aimKey', event.code)) {
      event.preventDefault();
      player.isAiming = true;
    }
  }
  if (event.code === 'Tab' && gameStarted && !pauseMenuOpen && !chatOpen) {
    event.preventDefault();
    playerList.classList.add('players-visible');
    playerList.setAttribute('aria-hidden', 'false');
    renderPlayerList();
  }
  if (event.code === 'Escape' && chatOpen) { event.preventDefault(); closeChat(); return; }
  if (player.isDead && event.code === 'Escape') { event.preventDefault(); return; }
  if (event.code !== 'Escape' || !gameStarted) return;
  event.preventDefault();
  if (!settingsMenu.classList.contains('hidden')) {
    settingsMenu.classList.add('hidden');
    settingsMenu.setAttribute('aria-hidden', 'true');
    pauseMenu.classList.remove('hidden');
    pauseMenu.setAttribute('aria-hidden', 'false');
  } else if (pauseMenuOpen) {
    resumeGame();
  } else {
    showPauseMenu();
    if (document.pointerLockElement) document.exitPointerLock();
  }
});
document.addEventListener('keyup', (event) => {
  if (input.matches('shootKey', event.code)) weaponSystem.fireHeld = false;
  if (input.matches('aimKey', event.code)) player.isAiming = false;
  if (event.code === 'Tab') {
    playerList.classList.remove('players-visible');
    playerList.setAttribute('aria-hidden', 'true');
  }
});

document.querySelector('#resume-button').addEventListener('click', resumeGame);
document.querySelector('#open-settings-button').addEventListener('click', () => {
  pauseMenu.classList.add('hidden');
  pauseMenu.setAttribute('aria-hidden', 'true');
  settingsMenu.classList.remove('hidden');
  settingsMenu.setAttribute('aria-hidden', 'false');
});
document.querySelector('#menu-settings-button').addEventListener('click', () => {
  menu.classList.add('menu-hidden');
  settingsMenu.classList.remove('hidden');
  settingsMenu.setAttribute('aria-hidden', 'false');
  document.querySelector('#back-pause-button').textContent = 'MAIN MENU';
});
document.querySelector('#back-pause-button').addEventListener('click', () => {
  settingsMenu.classList.add('hidden');
  settingsMenu.setAttribute('aria-hidden', 'true');
  if (gameStarted) {
    pauseMenu.classList.remove('hidden');
    pauseMenu.setAttribute('aria-hidden', 'false');
    document.querySelector('#back-pause-button').textContent = 'BACK';
  } else {
    menu.classList.remove('menu-hidden');
  }
});
document.querySelector('#return-menu-button').addEventListener('click', () => {
  closeChat();
  playerList.classList.remove('players-visible');
  gameStarted = false;
  audio.setLobbyMusicLevel(1);
  if (buildSystem?.mode) { buildSystem.setMode(false); gameRoot.classList.remove('build-open'); }
  pauseMenuOpen = false;
  input.setBlocked(false);
  gameRoot.classList.remove('pause-open');
  gameRoot.classList.remove('game-active');
  pauseMenu.classList.add('hidden');
  settingsMenu.classList.add('hidden');
  menu.classList.remove('menu-hidden');
  player.setThirdPerson(false);
  ambientMode = null;
  void audio.setAmbientMode(null);
  if (!lobbyMusicMuted) void audio.setLobbyMusicEnabled(true).catch((error) => console.warn('Lobby music unavailable:', error));
});

gunSelector.querySelectorAll('[data-weapon]').forEach((button) => {
  button.addEventListener('click', () => {
    void audio.resume().then(() => audio.playAt('click', player.position, 0.08));
    void selectWeapon(button.dataset.weapon).then(() => {
      gameRoot.classList.remove('gun-choice-open');
    });
  });
});
document.querySelector('#death-respawn-button').addEventListener('click', respawnFromKillCam);
document.querySelector('#death-change-gun-button').addEventListener('click', () => gameRoot.classList.add('gun-choice-open'));
document.querySelector('#death-menu-button').addEventListener('click', leaveDeathCamForMenu);
document.querySelector('#gun-picker-back').addEventListener('click', () => gameRoot.classList.remove('gun-choice-open'));

const fullscreenButton = document.querySelector('#fullscreen-button');
function updateFullscreenLabel() {
  fullscreenButton.textContent = document.fullscreenElement || document.body.classList.contains('mobile-fullscreen') ? 'EXIT FULLSCREEN' : 'ENTER FULLSCREEN';
}
document.addEventListener('fullscreenchange', updateFullscreenLabel);
fullscreenButton.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.body.classList.contains('mobile-fullscreen')) document.body.classList.remove('mobile-fullscreen');
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else document.body.classList.add('mobile-fullscreen');
  } catch (error) { console.warn('Fullscreen change was blocked:', error); }
  updateFullscreenLabel();
});

playButton.addEventListener('click', async () => {
  menu.classList.add('menu-hidden');
  gameStarted = true;
  pauseMenuOpen = false;
  gameRoot.classList.remove('pause-open');
  gameRoot.classList.add('game-active');
  input.setBlocked(false);
  audio.setLobbyMusicLevel(0.33);
  const lockRequest = renderer.domElement.requestPointerLock?.();
  if (lockRequest?.catch) lockRequest.catch(() => {});
  await audio.resume();
  void audio.playAt('click', camera.position, 0.12);
  usernameInput.value = cleanUsername(usernameInput.value);
  try { localStorage.setItem('totalburst.username', usernameInput.value); } catch {}
  void network.setUsername(usernameInput.value).then((name) => { usernameInput.value = name || usernameInput.value; }).catch((error) => console.warn(error));
  if (world) {
    const indoor = world.isIndoor(player.position.x, player.position.z, player.position.y);
    ambientMode = indoor ? 'indoor' : 'outdoor';
    void audio.setAmbientMode(ambientMode);
  }
  input.keys.clear();
  player.setThirdPerson(false);
  if (weaponModel) weaponModel.visible = true;
  if (renderer.domElement.requestPointerLock) {
    const request = renderer.domElement.requestPointerLock();
    if (request?.catch) request.catch(() => {});
  }
});

chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = chatInput.value.trim().slice(0, 120);
  if (!text) { closeChat(); return; }
  const now = performance.now();
  if (now - lastChatSentAt < 700) return;
  lastChatSentAt = now;
  chatInput.value = '';
  closeChat();
  void network.sendChat(text).then((message) => {
    if (!message) appendChat('', 'Chat is offline until Supabase setup is complete.', true);
    else {
      appendChat(message.username, message.message, false, message.id);
      void audio.playAt('click', player.position, 0.08);
    }
  }).catch((error) => {
    console.warn('Could not send chat message:', error);
    appendChat('', 'Chat could not send. Check lobby setup.', true);
  });
});

function updatePingColor() {
  if (pingLabel.dataset.state === 'offline') pingLabel.textContent = 'PING: --';
}

async function connectLobby() {
  loadingConnection.textContent = 'Connecting to the lobby…';
  try {
    await network.connect(usernameInput.value);
    if (network.avatarUrl) void loadAvatarTexture(network.avatarUrl).catch((error) => console.warn('Could not load saved avatar:', error));
    usernameInput.value = network.username;
    chatLog.querySelector('.chat-placeholder')?.remove();
    restoreBulletMarks(await network.loadBulletHoles());
    await network.updatePing();
    loadingConnection.textContent = 'Lobby connected';
  } catch (error) {
    console.warn('TOTALBURST lobby is not ready:', error);
    onlineCount.textContent = 'Players online: Offline';
    pingLabel.dataset.state = 'offline';
    appendChat('', 'Lobby offline — enable anonymous sign-ins and run setup.sql.', true);
    loadingConnection.textContent = 'Lobby is offline — continuing in offline mode';
  }
}

async function loadGameWorld() {
  loadingStage.textContent = 'Loading map and models…';
  world = await loadWorld(scene, (progress) => updateLoadingProgress('world', progress));
  loadingStage.textContent = 'Preparing map…';
  player.setWorld(world);
  initializeBuildSystem();
  const size = world.bounds.getSize(new THREE.Vector3());
  const center = world.bounds.getCenter(new THREE.Vector3());
  menuBounds = {
    center,
    radius: Math.max(size.x, size.z) * 0.62,
    height: Math.max(size.y * 0.9, 36),
  };
  await Promise.all([
    preloadWeaponAssets((kind, progress) => updateLoadingProgress(kind, progress)),
    player.avatarReady,
  ]);
  weaponModel = await loadWeapon(camera, selectedWeapon);
  player.setWeapon(weaponModel);
  weaponModel.visible = false;
}

async function bootGame() {
  try {
    await Promise.all([loadGameWorld(), connectLobby()]);
    await network.loadBuilds();
    await network.loadBuildQuota();
    loadingBar.value = 100;
    loadingBytes.textContent = `${( [...loadingAssets.values()].reduce((sum, item) => sum + item.loaded, 0) / 1_000_000).toFixed(1)} MB / ${( [...loadingAssets.values()].reduce((sum, item) => sum + item.total, 0) / 1_000_000).toFixed(1)} MB`;
    loadingStage.textContent = 'Ready';
    window.setTimeout(() => {
      loadingScreen.classList.add('loading-hidden');
      menu.classList.remove('menu-hidden');
      gameRoot.classList.add('boot-complete');
      if (!lobbyMusicMuted) void audio.setLobbyMusicEnabled(true).catch((error) => console.warn('Lobby music unavailable:', error));
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register(new URL('./service-worker.js', import.meta.url)).catch((error) => console.warn('Asset cache worker unavailable:', error));
      }
    }, 250);
  } catch (error) {
    showLoadingError(error);
  }
}
void bootGame();

const clock = new THREE.Clock();
let fpsFrames = 0;
let lastFpsSampleAt = performance.now();
let lastRenderAt = 0;
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);
  menuAvatar.visible = !gameStarted && !menu.classList.contains('menu-hidden');
  if (gameStarted && !pauseMenuOpen && !player.isDead && input.consumeReload()) weaponSystem.reload();
  if (gameStarted) {
    if (!player.isDead) {
      sessionPlaySeconds += dt;
      if (sessionTimeLabel) sessionTimeLabel.textContent = formatSessionTime(sessionPlaySeconds);
    }
    player.update(dt);
    animateWeapon(weaponModel, dt, player);
    if (!pauseMenuOpen && !player.isDead) weaponSystem.update();
    stateSendTimer += dt;
    if (stateSendTimer >= 0.05) {
      stateSendTimer = 0;
      if (network.connected) network.sendState({
        x: player.position.x, y: player.position.y, z: player.position.z,
        yaw: player.yaw, crouching: player.isCrouching, sliding: player.isSliding, grounded: player.grounded,
      });
    }
  } else if (!gameStarted && menuBounds) {
    menuAvatar.rotation.y = (menuAvatar.rotation.y + dt * 1.15) % (Math.PI * 2);
    const menuDepth = 5.2;
    const halfWidth = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * menuDepth * camera.aspect;
    menuAvatar.position.set(-Math.min(halfWidth * 0.69, 4.5), -0.1, -menuDepth);
    menuOrbit += dt * 0.055;
    camera.position.set(
      menuBounds.center.x + Math.cos(menuOrbit) * menuBounds.radius,
      menuBounds.center.y + menuBounds.height,
      menuBounds.center.z + Math.sin(menuOrbit) * menuBounds.radius,
    );
    camera.lookAt(menuBounds.center.x, menuBounds.center.y + 5, menuBounds.center.z);
  }
  buildSystem?.update(dt);
  remotes.update(dt);
  if (killCam) {
    if (performance.now() >= killCamUntil) {
      killCam = null;
      gameRoot.classList.add('death-cam-finished');
      updateSessionDeathStats();
    } else updateKillCamCamera(dt);
  } else {
  const targetFov = settings.fov + (player.isSliding ? 8 : 0) - (player.isAiming && !player.isDead ? 8 : 0);
    const nextFov = THREE.MathUtils.damp(camera.fov, targetFov, 12, dt);
    if (Math.abs(nextFov - camera.fov) > 0.01) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }
  }
  indoorCheckTimer += dt;
  if (indoorCheckTimer >= 0.25) {
    indoorCheckTimer = 0;
    cachedIndoor = Boolean(world?.isIndoor(player.position.x, player.position.z, player.position.y));
  }
  const isIndoor = cachedIndoor;
  const timeState = updateWorldTime(dt);
  const modelBrightness = THREE.MathUtils.clamp(0.48 + hemisphere.intensity * 0.24, 0.55, 1);
  if (Math.abs(modelBrightness - displayedBrightness) >= 0.008) {
    player.avatar.material.color.setScalar(modelBrightness);
    remotes.setLighting(modelBrightness);
    displayedBrightness = modelBrightness;
  }
  currentRainIntensity = rain.update(dt, isIndoor, timeState.nightFactor, timeState.hour, timeState.cycleSeconds);
  gameRoot.classList.toggle('is-sliding', gameStarted && player.isSliding);
  ambientUpdateTimer += dt;
  if (gameStarted && ambientUpdateTimer >= 0.25) {
    ambientUpdateTimer = 0;
    const nextAmbientMode = currentRainIntensity > 0.04 ? (isIndoor ? 'indoor' : 'outdoor') : null;
    if (ambientMode !== nextAmbientMode || Math.abs(currentRainIntensity - lastAmbientRainLevel) >= 0.07) {
      ambientMode = nextAmbientMode;
      lastAmbientRainLevel = currentRainIntensity;
      void audio.setAmbientMode(ambientMode, currentRainIntensity);
    }
  }
  audioListenerTimer += dt;
  if (audioListenerTimer >= 1 / 30) {
    audioListenerTimer = 0;
    audio.updateListener();
  }
  healthFill.style.width = `${player.health}%`;
  const healthNumber = document.querySelector('#health-number');
  if (healthNumber && healthNumber.textContent !== String(player.health)) healthNumber.textContent = String(player.health);
  healthFill.style.backgroundColor = player.health > 60 ? '#8dbb8b' : player.health > 30 ? '#d5b66e' : '#c97973';
  if (network.connected && performance.now() - lastPingAt >= 3000) {
    lastPingAt = performance.now();
    void network.updatePing().catch(() => updatePingColor());
  }
  if (network.connected && performance.now() - lastWorldClockSyncAt >= 30000) {
    lastWorldClockSyncAt = performance.now();
    void network.syncWorldClock().catch((error) => console.warn('Shared game clock refresh failed:', error));
    void network.loadBuildQuota().catch((error) => console.warn('Build quota refresh failed:', error));
  }
  let fpsCap = Number(settings.fpsCap);
  if (settings.performanceMode) fpsCap = fpsCap > 0 ? Math.min(fpsCap, 60) : 60;
  if (settings.vsync) fpsCap = fpsCap > 0 ? Math.min(fpsCap, 60) : 60;
  const renderInterval = fpsCap > 0 ? 1000 / fpsCap : 0;
  const renderNow = performance.now();
  if (!renderInterval || renderNow - lastRenderAt >= renderInterval) {
    lastRenderAt = renderNow;
    renderer.render(scene, camera);
    fpsFrames++;
    const fpsElapsed = renderNow - lastFpsSampleAt;
    if (fpsElapsed >= 500) {
      const measuredFps = Math.round(fpsFrames * 1000 / fpsElapsed);
      fpsLabel.textContent = `FPS: ${measuredFps}`;
      const targetFps = fpsCap > 0 ? fpsCap : Infinity;
      const lowForDevice = targetFps >= 48 && measuredFps < Math.min(48, targetFps * 0.8);
      lowFpsPeriods = lowForDevice ? lowFpsPeriods + 1 : Math.max(0, lowFpsPeriods - 1);
      if (!settings.performanceMode && lowFpsPeriods >= 3 && autoQualityStage < 3) {
        autoQualityStage += 1;
        lowFpsPeriods = 0;
        applyRenderQuality();
      }
      fpsFrames = 0;
      lastFpsSampleAt = renderNow;
    }
  }
}

function formatSessionTime(seconds) {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
function updateSessionDeathStats() {
  sessionKillsLabel.textContent = String(sessionKills);
  sessionDeathsLabel.textContent = String(sessionDeaths);
  sessionTimeLabel.textContent = formatSessionTime(sessionPlaySeconds);
}
frame();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

let lobbyDisconnectStarted = false;
function leaveLobby() {
  if (lobbyDisconnectStarted) return;
  lobbyDisconnectStarted = true;
  void network.disconnect();
}
addEventListener('pagehide', leaveLobby, { once: true });
addEventListener('beforeunload', leaveLobby, { once: true });

