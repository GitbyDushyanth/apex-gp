import * as THREE from 'three';
import { createOpenWheelCar } from './car.js';
import { createTestGround } from './ground.js';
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
scene.fog = new THREE.Fog(skyColor, 65, 195);

// Perspective camera with a conservative far plane for depth precision on Intel UHD 620.
const camera = new THREE.PerspectiveCamera(60, initialWidth / initialHeight, 0.1, 210);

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

// Feature 2 assets: simple test ground and reusable low-poly open-wheel car.
const ground = createTestGround(240);
scene.add(ground.group);

const car = createOpenWheelCar();
scene.add(car.group);

// Driving state and tuning constants.
const carState = {
  x: 0,
  z: 0,
  yaw: 0,
  speed: 0,
  steerAngle: 0,
};

const CAR_CONFIG = {
  maxForwardSpeed: 36,
  maxReverseSpeed: 12,
  accel: 18,
  brakeDecel: 30,
  drag: 6.5,
  maxSteerAngle: 0.46,
  steerResponse: 9,
  maxTurnRate: 2.3,
};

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
  const forward = pressedKeys.has('KeyW') || pressedKeys.has('ArrowUp');
  const backward = pressedKeys.has('KeyS') || pressedKeys.has('ArrowDown');
  const left = pressedKeys.has('KeyA') || pressedKeys.has('ArrowLeft');
  const right = pressedKeys.has('KeyD') || pressedKeys.has('ArrowRight');

  const throttleInput = (forward ? 1 : 0) - (backward ? 1 : 0);
  const steerInput = (left ? 1 : 0) - (right ? 1 : 0);

  if (throttleInput > 0) {
    const rate = carState.speed < 0 ? CAR_CONFIG.brakeDecel : CAR_CONFIG.accel;
    carState.speed = Math.min(CAR_CONFIG.maxForwardSpeed, carState.speed + rate * dt);
  } else if (throttleInput < 0) {
    const rate = carState.speed > 0 ? CAR_CONFIG.brakeDecel : CAR_CONFIG.accel * 0.7;
    carState.speed = Math.max(-CAR_CONFIG.maxReverseSpeed, carState.speed - rate * dt);
  } else {
    const dragStep = CAR_CONFIG.drag * dt;
    if (Math.abs(carState.speed) <= dragStep) {
      carState.speed = 0;
    } else {
      carState.speed -= Math.sign(carState.speed) * dragStep;
    }
  }

  // Smooth front-wheel steering angle.
  const targetSteer = steerInput * CAR_CONFIG.maxSteerAngle;
  const steerBlend = 1 - Math.exp(-CAR_CONFIG.steerResponse * dt);
  carState.steerAngle += (targetSteer - carState.steerAngle) * steerBlend;

  // Turn rate scales smoothly with speed and reverses naturally while backing up.
  const speedRatio = Math.min(1, Math.abs(carState.speed) / 8);
  const directionSign = carState.speed >= 0 ? 1 : -1;
  const steerFactor = carState.steerAngle / CAR_CONFIG.maxSteerAngle;
  if (Math.abs(carState.speed) > 0.05) {
    carState.yaw += steerFactor * CAR_CONFIG.maxTurnRate * speedRatio * directionSign * dt;
  }

  // Local forward axis is -Z.
  carState.x -= Math.sin(carState.yaw) * carState.speed * dt;
  carState.z -= Math.cos(carState.yaw) * carState.speed * dt;

  // Clamp car safely inside the test ground pad.
  const limit = ground.halfExtent;
  if (carState.x > limit || carState.x < -limit) {
    carState.x = Math.max(-limit, Math.min(limit, carState.x));
    carState.speed *= 0.2;
  }
  if (carState.z > limit || carState.z < -limit) {
    carState.z = Math.max(-limit, Math.min(limit, carState.z));
    carState.speed *= 0.2;
  }

  car.group.position.set(carState.x, 0, carState.z);
  car.group.rotation.y = carState.yaw;
  car.updateVisuals(carState.steerAngle, carState.speed, dt);

  // Move shadow-casting directional light with the car so shadows stay sharp everywhere.
  keyLight.target.position.set(carState.x, 0, carState.z);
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
