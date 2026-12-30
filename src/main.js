import * as THREE from 'three';
import './style.css';

const canvas = document.getElementById('game-canvas');

function getViewportSize() {
  return {
    width: Math.max(1, window.innerWidth),
    height: Math.max(1, window.innerHeight),
  };
}

const { width: initialWidth, height: initialHeight } = getViewportSize();

// Empty 3D scene with a neutral dark-slate backdrop (no post-processing or textures).
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a2230);

// Perspective camera with a conservative far plane for depth precision on Intel UHD 620.
const camera = new THREE.PerspectiveCamera(60, initialWidth / initialHeight, 0.1, 200);
camera.position.set(0, 4, 8);
camera.lookAt(0, 0, 0);

// WebGL renderer locked to pixel ratio 1 with real-time shadows enabled.
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(1);
renderer.setSize(initialWidth, initialHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// Lightweight lighting rig ready for future shadow-casting scene objects.
const fillLight = new THREE.HemisphereLight(0xdce8f8, 0x3a404a, 0.7);
scene.add(fillLight);

const keyLight = new THREE.DirectionalLight(0xffffff, 1.4);
keyLight.position.set(10, 18, 12);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 60;
keyLight.shadow.camera.left = -20;
keyLight.shadow.camera.right = 20;
keyLight.shadow.camera.top = 20;
keyLight.shadow.camera.bottom = -20;
keyLight.shadow.bias = -0.0005;
scene.add(keyLight);

function handleResize() {
  const { width, height } = getViewportSize();
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
}

function handleContextLost(event) {
  event.preventDefault();
  renderer.setAnimationLoop(null);
}

function handleContextRestored() {
  renderer.setAnimationLoop(renderFrame);
}

function renderFrame() {
  renderer.render(scene, camera);
}

function cleanup() {
  renderer.setAnimationLoop(null);
  window.removeEventListener('resize', handleResize);
  canvas.removeEventListener('webglcontextlost', handleContextLost);
  canvas.removeEventListener('webglcontextrestored', handleContextRestored);
  renderer.dispose();
}

window.addEventListener('resize', handleResize);
canvas.addEventListener('webglcontextlost', handleContextLost);
canvas.addEventListener('webglcontextrestored', handleContextRestored);
window.addEventListener('beforeunload', cleanup, { once: true });

renderer.setAnimationLoop(renderFrame);
