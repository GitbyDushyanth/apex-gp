import assert from 'node:assert/strict';
import {
  createCarState,
  getSurfaceAt,
  stepCarPhysics,
  HANDLING_CONFIG,
} from '../src/physics.js';

const bounds = { outerHalfExtent: 114, padHalf: 44 };
const padOnlyBounds = { outerHalfExtent: 10000, padHalf: 10000 };

function runSteps(state, inputOrFn, duration, fps, stepBounds = bounds) {
  const dt = 1 / fps;
  const steps = Math.round(duration * fps);
  let maxAbsLat = 0;
  let maxSlipDeg = 0;
  for (let i = 0; i < steps; i++) {
    const input = typeof inputOrFn === 'function' ? inputOrFn(state) : inputOrFn;
    stepCarPhysics(state, input, dt, stepBounds);
    assert.ok(Number.isFinite(state.x) && Number.isFinite(state.z), 'Position must remain finite');
    assert.ok(Number.isFinite(state.vx) && Number.isFinite(state.vz), 'Velocity must remain finite');
    assert.ok(Number.isFinite(state.yaw), 'Yaw must remain finite');
    const absLat = Math.abs(state.lateralSpeed);
    const absFwd = Math.abs(state.forwardSpeed);
    if (absLat > maxAbsLat) maxAbsLat = absLat;
    if (absFwd > 0.5) {
      const slipDeg = (Math.atan2(absLat, absFwd) * 180) / Math.PI;
      if (slipDeg > maxSlipDeg) maxSlipDeg = slipDeg;
    }
  }
  return { maxAbsLat, maxSlipDeg };
}

// 1. Surface classification checks.
assert.equal(getSurfaceAt(0, 0, bounds.padHalf), 'asphalt');
assert.equal(getSurfaceAt(44, -44, bounds.padHalf), 'asphalt');
assert.equal(getSurfaceAt(44.1, 0, bounds.padHalf), 'grass');
assert.equal(getSurfaceAt(0, -50, bounds.padHalf), 'grass');
console.log('Surface detection: OK');

// 2. Low-speed vs high-speed grip on asphalt (both turning left for 1.0s).
// Maintain a true steady low speed (~8 m/s) so acceleration does not turn it into a high-speed run.
const lowSpeed = createCarState();
lowSpeed.vz = -8;
lowSpeed.forwardSpeed = 8;
const lowMetrics = runSteps(
  lowSpeed,
  (s) => ({ forward: s.forwardSpeed < 8, backward: false, left: true, right: false }),
  1.0,
  60,
  padOnlyBounds,
);

const highSpeed = createCarState();
highSpeed.vz = -36;
highSpeed.forwardSpeed = 36;
const highMetrics = runSteps(
  highSpeed,
  { forward: true, backward: false, left: true, right: false },
  1.0,
  60,
  padOnlyBounds,
);

console.log(
  `Low speed (steady ~8 m/s, 1.0s)  -> endSpeed: ${lowSpeed.forwardSpeed.toFixed(2)} m/s, maxLateral: ${lowMetrics.maxAbsLat.toFixed(2)} m/s, maxSlip: ${lowMetrics.maxSlipDeg.toFixed(2)} deg, yawDelta: ${lowSpeed.yaw.toFixed(3)} rad`,
);
console.log(
  `High speed (36 m/s, 1.0s)         -> endSpeed: ${highSpeed.forwardSpeed.toFixed(2)} m/s, maxLateral: ${highMetrics.maxAbsLat.toFixed(2)} m/s, maxSlip: ${highMetrics.maxSlipDeg.toFixed(2)} deg, yawDelta: ${highSpeed.yaw.toFixed(3)} rad`,
);

assert.ok(highMetrics.maxSlipDeg > lowMetrics.maxSlipDeg * 2.5, 'High-speed slip angle must exceed 2.5x low-speed slip');
assert.ok(highMetrics.maxAbsLat > lowMetrics.maxAbsLat * 6.0, 'High-speed lateral slide must exceed 6x low-speed slide');
assert.ok(highMetrics.maxSlipDeg < 50, 'High-speed slide must remain stable (no wild spin-out)');

// Also confirm pure forward+left from 8 m/s (where the car accelerates) still exhibits strictly more slip once faster.
const accelTurn = createCarState();
accelTurn.vz = -8;
accelTurn.forwardSpeed = 8;
const accelTurnMetrics = runSteps(
  accelTurn,
  { forward: true, backward: false, left: true, right: false },
  1.0,
  60,
  padOnlyBounds,
);
console.log(
  `Accel turn (8 -> ${accelTurn.forwardSpeed.toFixed(2)} m/s, 1.0s) -> maxLateral: ${accelTurnMetrics.maxAbsLat.toFixed(2)} m/s, maxSlip: ${accelTurnMetrics.maxSlipDeg.toFixed(2)} deg`,
);
assert.ok(accelTurnMetrics.maxSlipDeg > lowMetrics.maxSlipDeg, 'Slip angle must grow as speed builds');

// 3. Grass slowdown: entering grass at full asphalt speed while holding throttle.
const grassEntry = createCarState();
grassEntry.x = 0;
grassEntry.z = -45;
grassEntry.vz = -36;
grassEntry.forwardSpeed = 36;
runSteps(grassEntry, { forward: true, backward: false, left: false, right: false }, 1.5, 60);
console.log(`Grass slowdown (36 m/s entry + throttle, after 1.5s) -> speed: ${grassEntry.forwardSpeed.toFixed(2)} m/s, surface: ${grassEntry.surface}`);
assert.equal(grassEntry.surface, 'grass');
assert.ok(grassEntry.forwardSpeed < 20, 'Grass should strongly slow a 36 m/s car within 1.5s even under full throttle');
assert.ok(grassEntry.forwardSpeed >= HANDLING_CONFIG.grass.maxForwardSpeed - 0.1, 'Speed should decay down toward grass max speed');

// Acceleration from standstill: asphalt vs grass after 2.0s.
const accelAsphalt = createCarState();
runSteps(accelAsphalt, { forward: true, backward: false, left: false, right: false }, 2.0, 60, padOnlyBounds);

const accelGrass = createCarState();
accelGrass.z = -50;
runSteps(accelGrass, { forward: true, backward: false, left: false, right: false }, 2.0, 60);

console.log(`2.0s throttle from rest -> asphalt: ${accelAsphalt.forwardSpeed.toFixed(2)} m/s, grass: ${accelGrass.forwardSpeed.toFixed(2)} m/s`);
assert.ok(accelAsphalt.forwardSpeed > accelGrass.forwardSpeed * 1.5, 'Asphalt acceleration should clearly outpace grass');
assert.ok(accelGrass.forwardSpeed <= HANDLING_CONFIG.grass.maxForwardSpeed + 1e-6, 'Grass top speed must respect limit');

// 4. Frame-rate independence (30 vs 60 vs 120 Hz).
function simProfile(fps) {
  const s = createCarState();
  s.vz = -24;
  s.forwardSpeed = 24;
  runSteps(s, { forward: true, backward: false, left: true, right: false }, 1.5, fps, padOnlyBounds);
  return s;
}
const s30 = simProfile(30);
const s60 = simProfile(60);
const s120 = simProfile(120);
const maxPosDiff = Math.max(Math.hypot(s30.x - s120.x, s30.z - s120.z), Math.hypot(s60.x - s120.x, s60.z - s120.z));
const maxYawDiff = Math.max(Math.abs(s30.yaw - s120.yaw), Math.abs(s60.yaw - s120.yaw));
const maxSpdDiff = Math.max(Math.abs(s30.forwardSpeed - s120.forwardSpeed), Math.abs(s60.forwardSpeed - s120.forwardSpeed));
console.log(
  `FPS independence (30/60/120 Hz over 1.5s drift) -> maxPosDiff: ${maxPosDiff.toFixed(3)} m, maxYawDiff: ${maxYawDiff.toFixed(4)} rad, maxSpeedDiff: ${maxSpdDiff.toFixed(3)} m/s`,
);
assert.ok(maxYawDiff < 0.01, 'Yaw must match tightly across 30/60/120 Hz');
assert.ok(maxSpdDiff < 0.05, 'Forward speed must match tightly across 30/60/120 Hz');
assert.ok(maxPosDiff < 0.05, 'Position must match tightly across 30/60/120 Hz');

// 5. Long stability + outer clamp check.
const stability = createCarState();
runSteps(stability, { forward: true, backward: false, left: true, right: false }, 10.0, 60);
assert.ok(Math.abs(stability.x) <= bounds.outerHalfExtent + 1e-6);
assert.ok(Math.abs(stability.z) <= bounds.outerHalfExtent + 1e-6);
console.log(`10s full-lock stability -> pos: (${stability.x.toFixed(2)}, ${stability.z.toFixed(2)}), speed: ${stability.forwardSpeed.toFixed(2)} m/s, surface: ${stability.surface}`);

// Grass clamp check (driving straight into outer boundary).
const clampTest = createCarState();
clampTest.z = -100;
clampTest.vz = -20;
clampTest.forwardSpeed = 20;
runSteps(clampTest, { forward: true, backward: false, left: false, right: false }, 2.0, 60);
assert.ok(clampTest.z >= -bounds.outerHalfExtent - 1e-6, 'Car must stay inside outer boundary');
console.log(`Boundary clamp -> z: ${clampTest.z.toFixed(2)} (limit: -${bounds.outerHalfExtent})`);

console.log('ALL FEATURE 3 PHYSICS CHECKS PASSED');
