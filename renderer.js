import * as THREE from 'three';

export function createRenderer(container) {
  const lowMemory = (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4;
  const renderer = new THREE.WebGLRenderer({ antialias: !lowMemory, powerPreference: 'high-performance' });
  renderer.userData.maxPixelRatio = lowMemory ? 1.1 : 1.5;
  renderer.setPixelRatio(Math.min(devicePixelRatio, renderer.userData.maxPixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  container.appendChild(renderer.domElement);
  return renderer;
}
