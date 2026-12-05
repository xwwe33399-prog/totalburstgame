import * as THREE from 'three';
import { createRenderer } from './renderer.js';
import { loadWorld } from './loadWorld.js';
import { FirstPersonPlayer } from './FirstPersonPlayer.js';
import { Input } from './Input.js';
import { loadWeapon, animateWeapon } from './WeaponModel.js';
import { WeaponSystem } from './WeaponSystem.js';
import { SpatialAudio } from './SpatialAudio.js';
import { SupabaseMultiplayer, cleanUsername } from './SupabaseMultiplayer.js';
import { RemotePlayers } from './RemotePlayers.js';
import { RainEffect } from './RainEffect.js';

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9ab0b4);
scene.fog = new THREE.Fog(0x9ab0b4, 150, 360);
scene.add(new THREE.HemisphereLight(0xe4efff, 0x544d3d, 2.0));
const sun = new THREE.DirectionalLight(0xffedcf, 2.5);
sun.position.set(-80, 120, 55);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -110;
sun.shadow.camera.right = 110;
sun.shadow.camera.top = 110;
sun.shadow.camera.bottom = -110;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 320;
sun.shadow.bias = -0.00015;
scene.add(sun);

const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, 900);
scene.add(camera);
const renderer = createRenderer(document.querySelector('#view'));
const rain = new RainEffect(scene, camera);
const controls = { isLocked: false };
const input = new Input();
const audio = new SpatialAudio(camera);
void audio.preload();
const player = new FirstPersonPlayer(camera, controls, input, scene, audio);
const remotes = new RemotePlayers(scene, player.avatar.material.map);
camera.layers.enable(1); // The menu camera can show the local and remote player sprites.

const fpsLabel = document.querySelector('#fps');
const pingLabel = document.querySelector('#ping');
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
const pauseMenu = document.querySelector('#pause-menu');
const settingsMenu = document.querySelector('#settings-menu');
const damageFlash = document.querySelector('#damage-flash');
const hitMarker = document.querySelector('#hit-marker');
const killBanner = document.querySelector('#kill-banner');
const killTitle = document.querySelector('#kill-title');
const killTarget = document.querySelector('#kill-target');
const chatMessageIds = new Set();
let chatHistoryLoaded = false;
let gamePaused = false;
let ambientMode = null;
let chatOpen = false;
let playersPresent = [];
let leaderboardEntries = [];

try { usernameInput.value = localStorage.getItem('totalburst.username') || 'Player'; } catch {}

function appendChat(username, text, system = false, messageId = null) {
  if (messageId && chatMessageIds.has(messageId)) return;
  if (messageId) chatMessageIds.add(messageId);
  if (chatLog.querySelector('.chat-placeholder')) chatLog.replaceChildren();
  const row = document.createElement('div');
  row.className = system ? 'chat-message chat-placeholder' : 'chat-message';
  if (system) row.textContent = text;
  else {
    const name = document.createElement('span');
    name.className = 'chat-name';
    name.textContent = `${cleanUsername(username)}: `;
    row.append(name, document.createTextNode(String(text).slice(0, 120)));
  }
  chatLog.appendChild(row);
  while (chatLog.children.length > 40) chatLog.firstElementChild.remove();
  chatLog.scrollTop = chatLog.scrollHeight;
}

function renderChatHistory(messages) {
  if (chatHistoryLoaded) return;
  chatHistoryLoaded = true;
  chatLog.replaceChildren();
  chatMessageIds.clear();
  for (const message of messages) appendChat(message.username, message.text, false, message.id);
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
    status.textContent = person.id === network.userId ? 'YOU' : '';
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
    remotes.setPresent(new Set(players.map((item) => item.id).filter((id) => id !== network.userId)));
  },
  onPlayerState: (state) => {
    if (state.user_id !== network.userId) remotes.updateState(state);
  },
  onPlayerAction: (action) => handleRemoteAction(action),
  onChatMessage: (message) => appendChat(message.username, message.text, false, message.id),
  onChatHistory: renderChatHistory,
  onLeaderboard: renderLeaderboard,
  onPing: (ping) => {
    pingLabel.textContent = `PING: ${ping} ms`;
    pingLabel.dataset.state = ping < 50 ? 'good' : ping > 150 ? 'bad' : 'warn';
  },
});

const weaponSystem = new WeaponSystem(document.querySelector('#ammo'), audio, () => player.position);
let weaponModel = null;
let gameStarted = false;
let world = null;
let menuBounds = null;
let menuOrbit = 0;
let stateSendTimer = 0;
let lastChatSentAt = 0;
let lastPingAt = 0;
let stepForRemoteSound = 'step0';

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

function mapHitForShot(origin, direction) {
  if (!world) return null;
  const hit = new THREE.Raycaster(origin, direction, 0.05, 180).intersectObject(world.map, true)[0];
  if (!hit?.face) return null;
  const normal = hit.face.normal.clone();
  normal.applyMatrix3(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
  return { point: hit.point.clone(), normal, distance: hit.distance };
}

const bulletMarks = [];
const bulletMarkGeometry = new THREE.CircleGeometry(0.048, 8);
const bulletMarkMaterial = new THREE.MeshBasicMaterial({
  color: 0x171614, transparent: true, opacity: 0.88, side: THREE.DoubleSide,
  depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
});

function addBulletMark(hit) {
  if (!hit) return;
  const mark = new THREE.Mesh(bulletMarkGeometry, bulletMarkMaterial);
  mark.position.copy(hit.point).addScaledVector(hit.normal, 0.008);
  mark.lookAt(mark.position.clone().add(hit.normal));
  scene.add(mark);
  bulletMarks.push(mark);
  if (bulletMarks.length > 180) scene.remove(bulletMarks.shift());
}

function shotHitsLocalPlayer(action, mapHit = null) {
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
  if (distance === null || distance > 180 || (mapHit && mapHit.distance < distance)) return null;
  return { distance, headshot };
}

function nearestRemotePlayerHit(origin, direction, ignoreId = null) {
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
      if (hit && (!closest || hit.distance < closest.distance)) closest = { ...hit, user_id: state.user_id };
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
    const origin = new THREE.Vector3(action.origin?.x ?? NaN, action.origin?.y ?? NaN, action.origin?.z ?? NaN);
    const direction = new THREE.Vector3(action.direction?.x ?? NaN, action.direction?.y ?? NaN, action.direction?.z ?? NaN).normalize();
    if (Number.isFinite(origin.x) && Number.isFinite(direction.x)) {
      if (action.impact?.point && action.impact?.normal) {
        addBulletMark({
          point: new THREE.Vector3(action.impact.point.x, action.impact.point.y, action.impact.point.z),
          normal: new THREE.Vector3(action.impact.normal.x, action.impact.normal.y, action.impact.normal.z),
        });
      } else if (!('impact' in action)) {
        const mapHit = mapHitForShot(origin, direction);
        const playerHit = action.user_id !== network.userId ? shotHitsLocalPlayer(action, mapHit) : null;
        const remoteHit = nearestRemotePlayerHit(origin, direction, action.user_id);
        const nearestPlayerDistance = Math.min(playerHit?.distance ?? Infinity, remoteHit?.distance ?? Infinity);
        if (mapHit && mapHit.distance < nearestPlayerDistance) addBulletMark(mapHit);
      }
      if (playerHit) {
        const damage = playerHit.headshot ? 100 : 34;
        player.takeDamage(damage, action.user_id, playerHit.headshot, action.username);
        network.sendAction({
          type: 'hit', shooter_id: action.user_id, target_id: network.userId,
          target_name: cleanUsername(usernameInput.value), headshot: playerHit.headshot,
          position: { x: player.position.x, y: player.position.y + player.currentEyeHeight, z: player.position.z },
        });
      }
    }
  }
  if (position) {
    if (action.type === 'shot') void audio.playAt('shot', position, 0.055);
    if (action.type === 'reload') void audio.playAt('reload', position, 0.04, 1.2);
    if (action.type === 'step' && action.sound) void audio.playAt(action.sound, position, 0.025);
    if (action.type === 'slide') void audio.playAt('slide', position, 0.035);
    if (action.type === 'death') void audio.playAt('death', position, 0.06);
  }
  if (action.type === 'death' && action.killer_id === network.userId) {
    void network.addStat('kills');
    showKillBanner(action);
    void audio.playAt('kill', player.position, 0.25);
    if (action.headshot) void audio.playAt('headshot', player.position, 0.25);
  }
}

player.onDamage = () => showDamageFlash();
player.onDeath = (killerId, headshot, killerName) => {
  void network.addStat('deaths');
  network.sendAction({
    type: 'death',
    killer_id: killerId,
    headshot,
    killer_name: killerName,
    victim_username: cleanUsername(usernameInput.value),
    position: { x: player.position.x, y: player.position.y, z: player.position.z },
  });
};

weaponSystem.onShot = () => {
  if (weaponModel) weaponModel.userData.recoil = 1;
  camera.updateMatrixWorld();
  const origin = camera.getWorldPosition(new THREE.Vector3());
  const direction = camera.getWorldDirection(new THREE.Vector3());
  const mapHit = mapHitForShot(origin, direction);
  const remoteHit = nearestRemotePlayerHit(origin, direction, network.userId);
  const impact = mapHit && (!remoteHit || mapHit.distance < remoteHit.distance) ? {
    point: { x: mapHit.point.x, y: mapHit.point.y, z: mapHit.point.z },
    normal: { x: mapHit.normal.x, y: mapHit.normal.y, z: mapHit.normal.z },
  } : null;
  if (impact) addBulletMark(mapHit);
  network.sendAction({
    type: 'shot',
    position: { x: player.position.x, y: player.position.y + player.currentEyeHeight * 0.7, z: player.position.z },
    origin: { x: origin.x, y: origin.y, z: origin.z },
    direction: { x: direction.x, y: direction.y, z: direction.z },
    impact,
  });
};
weaponSystem.onReload = () => network.sendAction({
  type: 'reload',
  position: { x: player.position.x, y: player.position.y + 1, z: player.position.z },
});

renderer.domElement.addEventListener('mousedown', (event) => {
  if (event.button !== 0 || !gameStarted || gamePaused) return;
  event.preventDefault();
  weaponSystem.shoot();
});
renderer.domElement.addEventListener('click', () => {
  if (gameStarted && !gamePaused && !controls.isLocked && renderer.domElement.requestPointerLock) {
    const request = renderer.domElement.requestPointerLock();
    if (request?.catch) request.catch(() => {});
  }
});
document.addEventListener('pointerlockchange', () => {
  controls.isLocked = document.pointerLockElement === renderer.domElement;
  document.getElementById('game').classList.toggle('pointer-locked', controls.isLocked);
  if (gameStarted && !controls.isLocked && !gamePaused) showPauseMenu();
});
document.addEventListener('pointermove', (event) => {
  if (!gamePaused && controls.isLocked) player.look(event.movementX, event.movementY);
});
renderer.domElement.addEventListener('contextmenu', (event) => event.preventDefault());

const hoverSound = () => { void audio.resume().then(() => audio.playAt('hover', camera.position, 0.08)); };
playButton.addEventListener('pointerenter', hoverSound);
document.querySelector('#chat-send').addEventListener('pointerenter', hoverSound);
document.querySelectorAll('.menu-button, #fullscreen-button').forEach((button) => button.addEventListener('pointerenter', hoverSound));
usernameInput.addEventListener('change', () => {
  usernameInput.value = cleanUsername(usernameInput.value);
  try { localStorage.setItem('totalburst.username', usernameInput.value); } catch {}
  void network.setUsername(usernameInput.value).catch((error) => console.warn(error));
});

const settings = { sensitivity: 1, master: 0.65, gun: 1, ambient: 0.45, footsteps: 1, reload: 1 };
try { Object.assign(settings, JSON.parse(localStorage.getItem('totalburst.settings') || '{}')); } catch {}
player.sensitivity = settings.sensitivity;
audio.setVolume('master', settings.master);
for (const channel of ['gun', 'ambient', 'footsteps', 'reload']) audio.setVolume(channel, settings[channel]);

const settingBindings = [
  ['sensitivity-setting', 'sensitivity', 'sensitivity-value'],
  ['master-volume-setting', 'master', 'master-volume-value'],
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

function showPauseMenu() {
  if (!gameStarted) return;
  closeChat();
  playerList.classList.remove('players-visible');
  playerList.setAttribute('aria-hidden', 'true');
  gamePaused = true;
  input.clear();
  gameRoot.classList.remove('game-active');
  pauseMenu.classList.remove('hidden');
  pauseMenu.setAttribute('aria-hidden', 'false');
  settingsMenu.classList.add('hidden');
  settingsMenu.setAttribute('aria-hidden', 'true');
}

function resumeGame() {
  gamePaused = false;
  pauseMenu.classList.add('hidden');
  settingsMenu.classList.add('hidden');
  pauseMenu.setAttribute('aria-hidden', 'true');
  settingsMenu.setAttribute('aria-hidden', 'true');
  gameRoot.classList.add('game-active');
  input.keys.clear();
  if (renderer.domElement.requestPointerLock) {
    const request = renderer.domElement.requestPointerLock();
    if (request?.catch) request.catch(() => {});
  }
}

function openChat() {
  if (!gameStarted || gamePaused || chatOpen) return;
  chatOpen = true;
  chatBox.classList.add('chat-open');
  chatInput.focus();
}

function closeChat() {
  if (!chatOpen) return;
  chatOpen = false;
  chatBox.classList.remove('chat-open');
  chatInput.blur();
}

document.addEventListener('keydown', (event) => {
  if (event.code === 'Enter' && gameStarted && !gamePaused && !chatOpen) {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    event.preventDefault();
    openChat();
    return;
  }
  if (event.code === 'Tab' && gameStarted && !gamePaused && !chatOpen) {
    event.preventDefault();
    playerList.classList.add('players-visible');
    playerList.setAttribute('aria-hidden', 'false');
    renderPlayerList();
  }
  if (event.code !== 'Escape' || !gameStarted) return;
  event.preventDefault();
  if (chatOpen) { closeChat(); return; }
  if (!settingsMenu.classList.contains('hidden')) {
    settingsMenu.classList.add('hidden');
    settingsMenu.setAttribute('aria-hidden', 'true');
    pauseMenu.classList.remove('hidden');
    pauseMenu.setAttribute('aria-hidden', 'false');
  } else if (gamePaused) {
    resumeGame();
  } else {
    showPauseMenu();
    if (document.pointerLockElement) document.exitPointerLock();
  }
});
document.addEventListener('keyup', (event) => {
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
document.querySelector('#back-pause-button').addEventListener('click', () => {
  settingsMenu.classList.add('hidden');
  settingsMenu.setAttribute('aria-hidden', 'true');
  pauseMenu.classList.remove('hidden');
  pauseMenu.setAttribute('aria-hidden', 'false');
});
document.querySelector('#return-menu-button').addEventListener('click', () => {
  closeChat();
  playerList.classList.remove('players-visible');
  gameStarted = false;
  gamePaused = false;
  input.keys.clear();
  gameRoot.classList.remove('game-active');
  pauseMenu.classList.add('hidden');
  settingsMenu.classList.add('hidden');
  menu.classList.remove('menu-hidden');
  player.setThirdPerson(false);
  ambientMode = null;
  void audio.setAmbientMode(null);
});

const fullscreenButton = document.querySelector('#fullscreen-button');
function updateFullscreenLabel() {
  fullscreenButton.textContent = document.fullscreenElement ? 'EXIT FULLSCREEN' : 'ENTER FULLSCREEN';
}
document.addEventListener('fullscreenchange', updateFullscreenLabel);
fullscreenButton.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch (error) { console.warn('Fullscreen change was blocked:', error); }
  updateFullscreenLabel();
});

playButton.addEventListener('click', async () => {
  await audio.resume();
  void audio.playAt('click', camera.position, 0.12);
  usernameInput.value = cleanUsername(usernameInput.value);
  try { localStorage.setItem('totalburst.username', usernameInput.value); } catch {}
  void network.setUsername(usernameInput.value).catch((error) => console.warn(error));
  menu.classList.add('menu-hidden');
  gameStarted = true;
  gamePaused = false;
  gameRoot.classList.add('game-active');
  if (world) {
    const indoor = world.isIndoor(player.position.x, player.position.z, player.position.y);
    ambientMode = indoor ? 'indoor' : 'outdoor';
    void audio.setAmbientMode(ambientMode);
  }
  input.keys.clear();
  player.setThirdPerson(false);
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
  try {
    await network.connect(usernameInput.value);
    chatLog.querySelector('.chat-placeholder')?.remove();
    await network.updatePing();
  } catch (error) {
    console.warn('TOTALBURST lobby is not ready:', error);
    onlineCount.textContent = 'Players online: Offline';
    pingLabel.dataset.state = 'offline';
    appendChat('', 'Lobby offline — enable anonymous sign-ins and run setup.sql.', true);
  }
}
void connectLobby();

async function loadGameWorld() {
  try {
    world = await loadWorld(scene);
    player.setWorld(world);
    const size = world.bounds.getSize(new THREE.Vector3());
    const center = world.bounds.getCenter(new THREE.Vector3());
    menuBounds = {
      center,
      radius: Math.max(size.x, size.z) * 0.62,
      height: Math.max(size.y * 0.9, 36),
    };
    weaponModel = await loadWeapon(camera);
    player.setWeapon(weaponModel);
  } catch (error) {
    console.error('Could not load the game world or pistol:', error);
  }
}
void loadGameWorld();

const clock = new THREE.Clock();
let fpsFrames = 0;
let fpsTime = 0;
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (gameStarted && !gamePaused && input.consumeReload()) weaponSystem.reload();
  if (gameStarted && !gamePaused) {
    player.update(dt);
    animateWeapon(weaponModel, dt, player);
    stateSendTimer += dt;
    if (stateSendTimer >= 0.05) {
      stateSendTimer = 0;
      if (network.connected) network.sendState({
        x: player.position.x, y: player.position.y, z: player.position.z,
        yaw: player.yaw, crouching: player.isCrouching, sliding: player.isSliding,
      });
    }
  } else if (!gameStarted && menuBounds) {
    menuOrbit += dt * 0.055;
    camera.position.set(
      menuBounds.center.x + Math.cos(menuOrbit) * menuBounds.radius,
      menuBounds.center.y + menuBounds.height,
      menuBounds.center.z + Math.sin(menuOrbit) * menuBounds.radius,
    );
    camera.lookAt(menuBounds.center.x, menuBounds.center.y + 5, menuBounds.center.z);
  }
  remotes.update(dt);
  const isIndoor = Boolean(world?.isIndoor(player.position.x, player.position.z, player.position.y));
  rain.update(dt, isIndoor);
  if (gameStarted && world) {
    const nextAmbientMode = isIndoor ? 'indoor' : 'outdoor';
    if (ambientMode !== nextAmbientMode) {
      ambientMode = nextAmbientMode;
      void audio.setAmbientMode(ambientMode);
    }
  }
  audio.updateListener();
  healthFill.style.width = `${player.health}%`;
  healthFill.style.backgroundColor = player.health > 60 ? '#8dbb8b' : player.health > 30 ? '#d5b66e' : '#c97973';
  fpsFrames++;
  fpsTime += dt;
  if (fpsTime >= 0.3) {
    fpsLabel.textContent = `FPS: ${Math.round(fpsFrames / fpsTime)}`;
    fpsFrames = 0;
    fpsTime = 0;
  }
  if (network.connected && performance.now() - lastPingAt >= 3000) {
    lastPingAt = performance.now();
    void network.updatePing().catch(() => updatePingColor());
  }
  renderer.render(scene, camera);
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

