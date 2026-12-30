import * as THREE from 'three';
import { createOpenWheelCar } from './car.js';
import { createCircuitGround } from './ground.js';
import { createCarState, stepCarPhysics } from './physics.js';
import { createClosedCircuit } from './trackData.js';
import {
  createRaceGates,
  createRaceState,
  resetRaceState,
  updateRaceState,
  createCountdownState,
  stepCountdown,
  isDrivingLocked,
  computeFrameDeltas,
  formatLapTime,
  formatSpeedKmh,
  TOTAL_LAPS,
  MAX_PHYSICS_DT,
} from './raceManager.js';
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

// Single-source-of-truth closed circuit and ordered directional race gates.
const track = createClosedCircuit();
const raceGates = createRaceGates(track);
const raceState = createRaceState(TOTAL_LAPS, raceGates.length);
let countdownState = createCountdownState();
const ground = createCircuitGround(track, 380, raceGates);
scene.add(ground.group);

const car = createOpenWheelCar();
scene.add(car.group);

const bounds = {
  outerHalfExtent: ground.outerHalfExtent,
  isOnRoad: track.isOnRoad,
};

const carState = createCarState();

// HUD element references and cached values to avoid redundant DOM writes.
const hudLapEl = document.getElementById('hud-lap');
const hudTimeEl = document.getElementById('hud-time');
const hudBestEl = document.getElementById('hud-best');
const hudCpEl = document.getElementById('hud-cp');
const hudStatusEl = document.getElementById('hud-status');
const speedValueEl = document.getElementById('speed-value');
const startLightsEl = document.getElementById('start-lights');
const lightsLabelEl = document.getElementById('lights-label');
const lightBulbEls = Array.from(document.querySelectorAll('#start-lights .light-bulb'));

const hudCache = {
  lap: '',
  time: '',
  best: '',
  cp: '',
  speed: '',
  finished: null,
  phase: '',
  activeLights: -1,
};

function syncHud() {
  const lapText = `${raceState.currentLap} / ${raceState.totalLaps}`;
  if (lapText !== hudCache.lap) {
    hudCache.lap = lapText;
    hudLapEl.textContent = lapText;
  }
  const timeText = formatLapTime(raceState.currentLapTime);
  if (timeText !== hudCache.time) {
    hudCache.time = timeText;
    hudTimeEl.textContent = timeText;
  }
  const bestText = formatLapTime(raceState.bestLapTime);
  if (bestText !== hudCache.best) {
    hudCache.best = bestText;
    hudBestEl.textContent = bestText;
  }
  const cpText = raceState.finished
    ? `${raceState.checkpointsPerLap} / ${raceState.checkpointsPerLap}`
    : `${raceState.checkpointsPassed} / ${raceState.checkpointsPerLap}`;
  if (cpText !== hudCache.cp) {
    hudCache.cp = cpText;
    hudCpEl.textContent = cpText;
  }
  if (raceState.finished !== hudCache.finished) {
    hudCache.finished = raceState.finished;
    hudStatusEl.hidden = !raceState.finished;
  }

  const speedMps = Math.hypot(carState.vx, carState.vz);
  const speedText = formatSpeedKmh(speedMps);
  if (speedText !== hudCache.speed) {
    hudCache.speed = speedText;
    speedValueEl.textContent = speedText;
  }

  if (
    countdownState.phase !== hudCache.phase ||
    countdownState.activeLights !== hudCache.activeLights
  ) {
    hudCache.phase = countdownState.phase;
    hudCache.activeLights = countdownState.activeLights;

    if (countdownState.phase === 'countdown') {
      startLightsEl.hidden = false;
      lightsLabelEl.hidden = true;
      lightBulbEls.forEach((bulb, idx) => {
        bulb.classList.toggle('is-red', idx < countdownState.activeLights);
        bulb.classList.remove('is-green');
      });
    } else if (countdownState.phase === 'go') {
      startLightsEl.hidden = false;
      lightsLabelEl.hidden = false;
      lightBulbEls.forEach((bulb) => {
        bulb.classList.remove('is-red');
        bulb.classList.add('is-green');
      });
    } else {
      startLightsEl.hidden = true;
      lightsLabelEl.hidden = true;
    }
  }
}

// Keyboard input state (WASD + Arrow keys; R restarts).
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

function clearInputs() {
  pressedKeys.clear();
  inputState.forward = false;
  inputState.backward = false;
  inputState.left = false;
  inputState.right = false;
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

function snapCarAndCameraToSpawn() {
  carState.x = track.spawn.x;
  carState.z = track.spawn.z;
  carState.yaw = track.spawn.yaw;
  carState.vx = 0;
  carState.vz = 0;
  carState.forwardSpeed = 0;
  carState.lateralSpeed = 0;
  carState.steerAngle = 0;
  carState.surface = 'asphalt';

  car.group.position.set(carState.x, ground.roadHeight, carState.z);
  car.group.rotation.y = carState.yaw;
  car.resetVisuals();

  keyLight.target.position.set(carState.x, ground.roadHeight, carState.z);
  keyLight.position.set(carState.x + sunOffset.x, sunOffset.y, carState.z + sunOffset.z);

  computeCameraTargets(camera.position, cameraCurrentLook);
  camera.lookAt(cameraCurrentLook);
}

let lastTime = performance.now();
let tabWasHidden = document.hidden;

// Cleanly restarts the car, camera, race progress, inputs, and start lights
// (retaining the session best lap time).
function restartSession() {
  clearInputs();
  resetRaceState(raceState, true);
  countdownState = createCountdownState();
  snapCarAndCameraToSpawn();
  lastTime = performance.now();
  syncHud();
}

function handleKeyDown(event) {
  if (event.code === 'KeyR') {
    if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      restartSession();
    }
    return;
  }
  if (!CONTROL_KEYS.has(event.code)) return;
  event.preventDefault();
  pressedKeys.add(event.code);
}

function handleKeyUp(event) {
  if (!CONTROL_KEYS.has(event.code)) return;
  pressedKeys.delete(event.code);
}

// Initial spawn placement and HUD render.
snapCarAndCameraToSpawn();
syncHud();

function updateSimulation(physicsDt, timerDt = physicsDt) {
  const unlockedTimerDt = stepCountdown(countdownState, timerDt);

  if (isDrivingLocked(countdownState)) {
    syncHud();
    return;
  }

  inputState.forward = pressedKeys.has('KeyW') || pressedKeys.has('ArrowUp');
  inputState.backward = pressedKeys.has('KeyS') || pressedKeys.has('ArrowDown');
  inputState.left = pressedKeys.has('KeyA') || pressedKeys.has('ArrowLeft');
  inputState.right = pressedKeys.has('KeyD') || pressedKeys.has('ArrowRight');

  const prevX = carState.x;
  const prevZ = carState.z;
  const effectivePhysicsDt = Math.min(physicsDt, unlockedTimerDt);
  stepCarPhysics(carState, inputState, effectivePhysicsDt, bounds);

  const isActiveInput =
    inputState.forward || inputState.backward || inputState.left || inputState.right;
  updateRaceState(
    raceState,
    raceGates,
    prevX,
    prevZ,
    carState.x,
    carState.z,
    unlockedTimerDt,
    isActiveInput,
  );
  syncHud();

  const surfaceY = carState.surface === 'asphalt' ? ground.roadHeight : 0;
  car.group.position.set(carState.x, surfaceY, carState.z);
  car.group.rotation.y = carState.yaw;
  car.updateVisuals(carState.steerAngle, carState.forwardSpeed, effectivePhysicsDt);

  // Move shadow-casting directional light with the car so shadows stay sharp everywhere.
  keyLight.target.position.set(carState.x, surfaceY, carState.z);
  keyLight.position.set(
    carState.x + sunOffset.x,
    sunOffset.y,
    carState.z + sunOffset.z,
  );

  // Frame-rate-independent chase camera smoothing.
  computeCameraTargets(cameraDesiredPos, cameraLookTarget);
  const posBlend = 1 - Math.exp(-7.5 * effectivePhysicsDt);
  const lookBlend = 1 - Math.exp(-10.5 * effectivePhysicsDt);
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

// Hidden-tab policy: pause countdown, simulation, and lap timer while the tab is hidden,
// and reset lastTime on return so background duration is not added to elapsed time.
function handleVisibilityChange() {
  if (document.hidden) {
    clearInputs();
    tabWasHidden = true;
  } else {
    lastTime = performance.now();
    tabWasHidden = false;
  }
}

function renderFrame(now) {
  const rawDt = (now - lastTime) * 0.001;
  lastTime = now;

  if (tabWasHidden || document.hidden) {
    tabWasHidden = document.hidden;
    return;
  }

  const { physicsDt, timerDt } = computeFrameDeltas(rawDt, false, MAX_PHYSICS_DT);
  updateSimulation(physicsDt, timerDt);
  renderer.render(scene, camera);
}

function cleanup() {
  renderer.setAnimationLoop(null);
  window.removeEventListener('resize', handleResize);
  window.removeEventListener('keydown', handleKeyDown);
  window.removeEventListener('keyup', handleKeyUp);
  window.removeEventListener('blur', clearInputs);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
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
document.addEventListener('visibilitychange', handleVisibilityChange);
canvas.addEventListener('webglcontextlost', handleContextLost);
canvas.addEventListener('webglcontextrestored', handleContextRestored);
window.addEventListener('beforeunload', cleanup, { once: true });

renderer.setAnimationLoop(renderFrame);
