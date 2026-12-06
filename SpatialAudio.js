import * as THREE from 'three';
import { fetchAssetArrayBuffer } from './AssetLoader.js';

const FILES = {
  shot: '9mm-shot.mp3',
  shotgun: 'shotgun.mp3',
  minigun: 'minigun-shots-sound-fx_78bpm.wav',
  reload: 'freesound_community-berretta-9mm-cocking-slower-105410.mp3',
  step0: 'step0.mp3',
  step1: 'step1.mp3',
  step2: 'step2.mp3',
  step3: 'step3.mp3',
  slide: 'slide3.mp3',
  click: 'click.mp3',
  hover: 'hoverover.mp3',
  kill: 'kill.mp3',
  headshot: 'good_headshot.mp3',
  death: 'death.mp3',
  rainOutdoor: 'rain_outdoor.mp3',
  rainIndoor: 'rain_indoor.mp3',
  lobbyMusic: 'lobby-music.mp3',
};

export class SpatialAudio {
  constructor(camera) {
    this.camera = camera;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    this.context = new AudioContextClass();
    this.master = this.context.createGain();
    this.master.gain.value = 0.65;
    this.compressor = this.context.createDynamicsCompressor();
    this.compressor.threshold.value = -12;
    this.compressor.knee.value = 14;
    this.compressor.ratio.value = 4;
    this.master.connect(this.compressor);
    this.compressor.connect(this.context.destination);
    this.channels = Object.fromEntries(['gun', 'reload', 'footsteps', 'ambient', 'ui', 'lobby'].map((name) => {
      const gain = this.context.createGain();
      gain.connect(this.master);
      return [name, gain];
    }));
    this.volumeValues = { gun: 1, reload: 1, footsteps: 1, ambient: 0.45, ui: 1, lobby: 1 };
    this.channels.ambient.gain.value = this.volumeValues.ambient;
    this.buffers = new Map();
    this.loading = new Map();
    this.listenerPosition = new THREE.Vector3();
    this.listenerForward = new THREE.Vector3();
    this.listenerUp = new THREE.Vector3();
    this.ambientNodes = new Map();
    this.ambientMode = null;
    this.ambientSetup = null;
    this.lobbyMusicSource = null;
    this.lobbyMusicGain = null;
    this.lobbyMusicEnabled = true;
    this.lobbyMusicLevel = 1;
  }

  async resume() {
    if (this.context.state === 'suspended') await this.context.resume();
  }

  async preload() {
    await Promise.all(Object.entries(FILES).map(([name, file]) => this.load(name, file)));
  }

  setVolume(name, value) {
    const level = THREE.MathUtils.clamp(Number(value), 0, 1);
    if (name === 'master') {
      this.master.gain.setTargetAtTime(level, this.context.currentTime, 0.04);
      return;
    }
    const channel = this.channels[name];
    if (!channel) return;
    this.volumeValues[name] = level;
    channel.gain.setTargetAtTime(level, this.context.currentTime, 0.04);
  }

  async setLobbyMusicEnabled(enabled) {
    this.lobbyMusicEnabled = Boolean(enabled);
    if (!this.lobbyMusicEnabled) {
      this.lobbyMusicGain?.gain.setTargetAtTime(0, this.context.currentTime, 0.18);
      return;
    }
    await this.resume();
    const buffer = this.buffers.get('lobbyMusic') || await this.load('lobbyMusic');
    if (!buffer || !this.lobbyMusicEnabled) return;
    if (!this.lobbyMusicSource) {
      const source = this.context.createBufferSource();
      const gain = this.context.createGain();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      gain.connect(this.channels.lobby);
      source.start();
      this.lobbyMusicSource = source;
      this.lobbyMusicGain = gain;
    }
    this.lobbyMusicGain.gain.setTargetAtTime(0.42 * this.lobbyMusicLevel, this.context.currentTime, 0.28);
  }

  setLobbyMusicLevel(level) {
    this.lobbyMusicLevel = THREE.MathUtils.clamp(Number(level), 0, 1);
    if (this.lobbyMusicEnabled && this.lobbyMusicGain) {
      this.lobbyMusicGain.gain.setTargetAtTime(0.42 * this.lobbyMusicLevel, this.context.currentTime, 0.2);
    }
  }

  async setAmbientMode(mode, intensity = 1) {
    this.ambientMode = mode;
    const rainLevel = THREE.MathUtils.clamp(Number(intensity), 0, 1);
    if (mode && !this.ambientNodes.size) {
      if (!this.ambientSetup) {
        this.ambientSetup = (async () => {
          await this.resume();
          const names = ['rainOutdoor', 'rainIndoor'];
          const buffers = await Promise.all(names.map((name) => this.load(name)));
          names.forEach((name, index) => {
            const buffer = buffers[index];
            if (!buffer) return;
            const source = this.context.createBufferSource();
            const gain = this.context.createGain();
            source.buffer = buffer;
            source.loop = true;
            gain.gain.value = 0;
            source.connect(gain);
            gain.connect(this.channels.ambient);
            source.start();
            this.ambientNodes.set(name, { source, gain });
          });
        })();
      }
      await this.ambientSetup;
    }
    const now = this.context.currentTime;
    for (const [name, node] of this.ambientNodes) {
      const base = mode === 'outdoor' && name === 'rainOutdoor' ? 0.9
        : mode === 'indoor' && name === 'rainIndoor' ? 0.56 : 0;
      node.gain.gain.cancelScheduledValues(now);
      node.gain.gain.setTargetAtTime(base * rainLevel, now, 0.8);
    }
  }

  async load(name, file = FILES[name]) {
    if (!file || this.buffers.has(name)) return this.buffers.get(name);
    if (!this.loading.has(name)) {
      const url = new URL(`./${file}`, import.meta.url);
      const pending = fetchAssetArrayBuffer(url)
        .then((data) => this.context.decodeAudioData(data))
        .then((buffer) => {
          this.buffers.set(name, buffer);
          this.loading.delete(name);
          return buffer;
        })
        .catch((error) => {
          this.loading.delete(name);
          console.warn(error);
          return null;
        });
      this.loading.set(name, pending);
    }
    return this.loading.get(name);
  }

  updateListener() {
    this.camera.updateMatrixWorld();
    this.camera.getWorldPosition(this.listenerPosition);
    this.camera.getWorldDirection(this.listenerForward);
    const quaternion = this.camera.getWorldQuaternion(new THREE.Quaternion());
    this.listenerUp.set(0, 1, 0).applyQuaternion(quaternion);
    const listener = this.context.listener;
    if (listener.positionX) {
      listener.positionX.value = this.listenerPosition.x;
      listener.positionY.value = this.listenerPosition.y;
      listener.positionZ.value = this.listenerPosition.z;
      listener.forwardX.value = this.listenerForward.x;
      listener.forwardY.value = this.listenerForward.y;
      listener.forwardZ.value = this.listenerForward.z;
      listener.upX.value = this.listenerUp.x;
      listener.upY.value = this.listenerUp.y;
      listener.upZ.value = this.listenerUp.z;
    } else {
      listener.setPosition(this.listenerPosition.x, this.listenerPosition.y, this.listenerPosition.z);
      listener.setOrientation(
        this.listenerForward.x, this.listenerForward.y, this.listenerForward.z,
        this.listenerUp.x, this.listenerUp.y, this.listenerUp.z,
      );
    }
  }

  async playAt(name, position, volume = 0.2, playbackRate = 1, maxDuration = null) {
    const buffer = this.buffers.get(name) || await this.load(name);
    if (!buffer) return;
    await this.resume();
    const source = this.context.createBufferSource();
    const panner = this.context.createPanner();
    const gain = this.context.createGain();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1;
    panner.maxDistance = 180;
    panner.rolloffFactor = 1.5;
    if (panner.positionX) {
      panner.positionX.value = position.x;
      panner.positionY.value = position.y;
      panner.positionZ.value = position.z;
    } else {
      panner.setPosition(position.x, position.y, position.z);
    }
    gain.gain.value = volume;
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;
    source.connect(panner);
    panner.connect(gain);
    const channel = name.startsWith('step') || name === 'slide' ? 'footsteps'
      : name === 'reload' ? 'reload'
        : name === 'click' || name === 'hover' ? 'ui' : 'gun';
    gain.connect(this.channels[channel]);
    source.onended = () => {
      source.disconnect();
      panner.disconnect();
      gain.disconnect();
    };
    source.start();
    if (Number.isFinite(maxDuration) && maxDuration > 0) {
      source.stop(this.context.currentTime + maxDuration);
    }
  }
}


