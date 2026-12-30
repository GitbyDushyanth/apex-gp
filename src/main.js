import * as THREE from 'three';
import { createOpenWheelCar } from './car.js';
import { createCircuitGround } from './ground.js';
import { createCarState, stepCarPhysics } from './physics.js';
import { createClosedCircuit } from './trackData.js';
import './style.css';

const canvas = document.getElementById('game-canvas');

function getViewportSize() {
  return {
    width: Math.max(1, window.innerWidth),
    height: Math.max(1, window.innerHeight),
  };
}

const { width: initialWidth, height: initialHeight } = getViewportSize();

// Scene with daylight backdrop and matching fog (no post-processing or textures).
const skyColor = 0x8fb4d4;
const scene = new THREE.Scene();
scene.background = new THREE.Color(skyColor);
scene.fog = new THREE.Fog(skyColor, 85, 255);

// Perspective camera with a conservative far plane for depth precision on Intel UHD 620.
const camera = new THREE.PerspectiveCamera(60, initialWidth / initialHeight, 0.1, 320);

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

// Lightweight lighting rig; key light follows the car to keep a tight 1024x1024 shadow frustum.
const fillLight = new THREE.HemisphereLight(0xeef5fc, 0x3f4854, 0.9);
scene.add(fillLight);

const sunOffset = new THREE.Vector3(14, 22, 16);
const keyLight = new THREE.DirectionalLight(0xfff8ee, 1.55);
keyLight.position.copy(sunOffset);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 2;
keyLight.shadow.camera.far = 75;
keyLight.shadow.camera.left = -22;
keyLight.shadow.camera.right = 22;
keyLight.shadow.camera.top = 22;
keyLight.shadow.camera.bottom = -22;
keyLight.shadow.bias = -0.0005;
scene.add(keyLight);
scene.add(keyLight.target);

// Single-source-of-truth closed circuit shared between rendering and physics.
const track = createClosedCircuit();
const ground = createCircuitGround(track, 380);
scene.add(ground.group);

const car = createOpenWheelCar();
scene.add(car.group);

const bounds = {
  outerHalfExtent: ground.outerHalfExtent,
  isOnRoad: track.isOnRoad,
};

// Spawn car aligned on the road centerline facing down the main straight.
const carState = createCarState();
carState.x = track.spawn.x;
carState.z = track.spawn.z;
carState.yaw = track.spawn.yaw;
carState.surface = 'asphalt';
car.group.position.set(carState.x, ground.roadHeight, carState.z);
car.group.rotation.y = carState.yaw;

keyLight.target.position.set(carState.x, ground.roadHeight, carState.z);
keyLight.position.set(carState.x + sunOffset.x, sunOffset.y, carState.z + sunOffset.z);

// Keyboard input state (WASD + Arrow keys).
const pressedKeys = new Set();
const CONTROL_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);
const inputState = {
  forward: false,
  backward: false,
  left: false,
  right: false,
};

function handleKeyDown(event) {
  if (!CONTROL_KEYS.has(event.code)) return;
  event.preventDefault();
  pressedKeys.add(event.code);
}

function handleKeyUp(event) {
  if (!CONTROL_KEYS.has(event.code)) return;
  pressedKeys.delete(event.code);
}

function clearInputs() {
  pressedKeys.clear();
}

// Chase camera scratch vectors (reused every frame to avoid allocations/GC).
const cameraDesiredPos = new THREE.Vector3();
const cameraLookTarget = new THREE.Vector3();
const cameraCurrentLook = new THREE.Vector3();
const chaseLocalOffset = new THREE.Vector3(0, 3.2, 7.6);
const lookLocalOffset = new THREE.Vector3(0, 0.85, -2.8);

function computeCameraTargets(outPos, outLook) {
  const sinY = Math.sin(carState.yaw);
  const cosY = Math.cos(carState.yaw);

  outPos.set(
    carState.x + chaseLocalOffset.z * sinY,
    chaseLocalOffset.y,
    carState.z + chaseLocalOffset.z * cosY,
  );
  outLook.set(
    carState.x + lookLocalOffset.z * sinY,
    lookLocalOffset.y,
    carState.z + lookLocalOffset.z * cosY,
  );
}

// Snap camera cleanly behind the car on frame 0.
computeCameraTargets(camera.position, cameraCurrentLook);
camera.lookAt(cameraCurrentLook);

function updateSimulation(dt) {
  inputState.forward = pressedKeys.has('KeyW') || pressedKeys.has('ArrowUp');
  inputState.backward = pressedKeys.has('KeyS') || pressedKeys.has('ArrowDown');
  inputState.left = pressedKeys.has('KeyA') || pressedKeys.has('ArrowLeft');
  inputState.right = pressedKeys.has('KeyD') || pressedKeys.has('ArrowRight');

  stepCarPhysics(carState, inputState, dt, bounds);

  const surfaceY = carState.surface === 'asphalt' ? ground.roadHeight : 0;
  car.group.position.set(carState.x, surfaceY, carState.z);
  car.group.rotation.y = carState.yaw;
  car.updateVisuals(carState.steerAngle, carState.forwardSpeed, dt);

  // Move shadow-casting directional light with the car so shadows stay sharp everywhere.
  keyLight.target.position.set(carState.x, surfaceY, carState.z);
  keyLight.position.set(
    carState.x + sunOffset.x,
    sunOffset.y,
    carState.z + sunOffset.z,
  );

  // Frame-rate-independent chase camera smoothing.
  computeCameraTargets(cameraDesiredPos, cameraLookTarget);
  const posBlend = 1 - Math.exp(-7.5 * dt);
  const lookBlend = 1 - Math.exp(-10.5 * dt);
  camera.position.lerp(cameraDesiredPos, posBlend);
  cameraCurrentLook.lerp(cameraLookTarget, lookBlend);
  camera.lookAt(cameraCurrentLook);
}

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
  lastTime = performance.now();
  renderer.setAnimationLoop(renderFrame);
}

let lastTime = performance.now();

function renderFrame(now) {
  const rawDt = (now - lastTime) * 0.001;
  lastTime = now;
  const dt = Math.min(0.05, Math.max(0, rawDt));

  updateSimulation(dt);
  renderer.render(scene, camera);
}

function cleanup() {
  renderer.setAnimationLoop(null);
  window.removeEventListener('resize', handleResize);
  window.removeEventListener('keydown', handleKeyDown);
  window.removeEventListener('keyup', handleKeyUp);
  window.removeEventListener('blur', clearInputs);
  canvas.removeEventListener('webglcontextlost', handleContextLost);
  canvas.removeEventListener('webglcontextrestored', handleContextRestored);
  car.dispose();
  ground.dispose();
  renderer.dispose();
}

window.addEventListener('resize', handleResize);
window.addEventListener('keydown', handleKeyDown);
window.addEventListener('keyup', handleKeyUp);
window.addEventListener('blur', clearInputs);
canvas.addEventListener('webglcontextlost', handleContextLost);
canvas.addEventListener('webglcontextrestored', handleContextRestored);
window.addEventListener('beforeunload', cleanup, { once: true });

renderer.setAnimationLoop(renderFrame);
