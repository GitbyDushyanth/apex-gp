import assert from 'node:assert/strict';
import { createClosedCircuit } from '../src/trackData.js';
import { createCarState, stepCarPhysics } from '../src/physics.js';
import {
  createRaceGates,
  createRaceState,
  resetRaceState,
  updateRaceState,
  createCountdownState,
  stepCountdown,
  isDrivingLocked,
  computeFrameDeltas,
  formatSpeedKmh,
  COUNTDOWN_LIGHTS,
  COUNTDOWN_STEP_SECONDS,
  COUNTDOWN_GO_TIME,
  COUNTDOWN_DONE_TIME,
  TOTAL_LAPS,
  MAX_PHYSICS_DT,
} from '../src/raceManager.js';

const track = createClosedCircuit();
const gates = createRaceGates(track);
const bounds = { outerHalfExtent: 170, isOnRoad: track.isOnRoad };

// 1. Speedometer formatting in km/h from physical speed (m/s).
assert.equal(formatSpeedKmh(0), '0');
assert.equal(formatSpeedKmh(-0), '0');
assert.equal(formatSpeedKmh(NaN), '0');
assert.equal(formatSpeedKmh(Infinity), '0');
assert.equal(formatSpeedKmh(10), '36');
assert.equal(formatSpeedKmh(16), '58'); // grass max
assert.equal(formatSpeedKmh(36), '130'); // asphalt max
assert.equal(formatSpeedKmh(-12), '43'); // reverse
assert.equal(formatSpeedKmh(Math.hypot(3, 4)), '18'); // diagonal slide speed
console.log('Speedometer km/h formatting: OK');

// 2. Start lights countdown sequence, GO transition, mid-frame hitch, and hidden-tab pause.
{
  const cd = createCountdownState();
  assert.equal(cd.phase, 'countdown');
  assert.equal(cd.activeLights, 1);
  assert.equal(isDrivingLocked(cd), true);

  // Hidden-tab pauses countdown cleanly.
  const hiddenDeltas = computeFrameDeltas(10.0, true, MAX_PHYSICS_DT);
  assert.equal(stepCountdown(cd, hiddenDeltas.timerDt), 0);
  assert.equal(cd.elapsed, 0);
  assert.equal(cd.activeLights, 1);
  assert.equal(isDrivingLocked(cd), true);

  // Step through all 5 red lights strictly while locked.
  for (let light = 1; light <= COUNTDOWN_LIGHTS; light++) {
    const tCenter = (light - 1) * COUNTDOWN_STEP_SECONDS + 0.01;
    const step = tCenter - cd.elapsed;
    const unlocked = stepCountdown(cd, step);
    assert.equal(unlocked, 0, 'Timer must stay locked during red lights');
    assert.equal(cd.phase, 'countdown');
    assert.equal(cd.activeLights, light);
    assert.equal(isDrivingLocked(cd), true);
  }

  // Advance to 0.05s before GO, then apply a 0.10s foreground hitch across GO.
  assert.equal(stepCountdown(cd, COUNTDOWN_GO_TIME - 0.05 - cd.elapsed), 0);
  assert.equal(isDrivingLocked(cd), true);

  const unlockedAtGo = stepCountdown(cd, 0.1);
  assert.equal(cd.phase, 'go');
  assert.equal(cd.activeLights, 0);
  assert.equal(isDrivingLocked(cd), false);
  assert.ok(Math.abs(unlockedAtGo - 0.05) < 1e-6, `Expected 0.05s unlocked after GO, got ${unlockedAtGo}`);

  // After GO hold window completes, countdown transitions to 'done'.
  const remainToDone = COUNTDOWN_DONE_TIME - cd.elapsed + 0.01;
  const unlockedDone = stepCountdown(cd, remainToDone);
  assert.equal(cd.phase, 'done');
  assert.equal(isDrivingLocked(cd), false);
  assert.ok(Math.abs(unlockedDone - remainToDone) < 1e-6);
  console.log('Start lights countdown & GO unlock: OK');
}

// 3. Driving and lap timing locked during countdown, unlocked on GO.
{
  const car = createCarState();
  car.x = track.spawn.x;
  car.z = track.spawn.z;
  car.yaw = track.spawn.yaw;
  const race = createRaceState(TOTAL_LAPS, gates.length);
  const cd = createCountdownState();

  const fullThrottle = { forward: true, backward: false, left: false, right: false };

  // Hold full throttle during the entire countdown at 60 Hz.
  let frames = 0;
  while (isDrivingLocked(cd) && frames < 300) {
    const { physicsDt, timerDt } = computeFrameDeltas(1 / 60, false, MAX_PHYSICS_DT);
    const unlockedTimerDt = stepCountdown(cd, timerDt);
    if (!isDrivingLocked(cd)) {
      const effPhys = Math.min(physicsDt, unlockedTimerDt);
      stepCarPhysics(car, fullThrottle, effPhys, bounds);
      updateRaceState(race, gates, track.spawn.x, track.spawn.z, car.x, car.z, unlockedTimerDt, true);
      break;
    }
    frames++;
  }

  assert.equal(isDrivingLocked(cd), false);
  assert.ok(race.timerRunning === true, 'Lap timer should start cleanly upon GO with throttle held');
  assert.ok(race.currentLapTime < 1 / 60 + 1e-6, 'Lap timer must not include countdown duration');
  assert.ok(car.forwardSpeed > 0 && car.forwardSpeed < 0.5, 'Car should just begin launching on GO');

  // Drive for 2.0s straight on asphalt and confirm speedometer reaches ~130 km/h.
  for (let i = 0; i < 120; i++) {
    const prevX = car.x;
    const prevZ = car.z;
    stepCarPhysics(car, fullThrottle, 1 / 60, bounds);
    updateRaceState(race, gates, prevX, prevZ, car.x, car.z, 1 / 60, true);
  }
  const kmh = Number(formatSpeedKmh(Math.hypot(car.vx, car.vz)));
  assert.equal(kmh, 130, `Expected 130 km/h on asphalt after 2s, got ${kmh}`);
  console.log(`Countdown lock & launch OK -> post-GO speed: ${kmh} km/h, timer: ${race.currentLapTime.toFixed(3)}s`);
}

// 4. Restart semantics: mid-countdown, mid-lap, and post-finish (retaining session best lap).
{
  const race = createRaceState(TOTAL_LAPS, gates.length);
  let cd = createCountdownState();

  // Mid-countdown restart resets back to light 1 and locks driving again.
  stepCountdown(cd, 1.5);
  assert.equal(cd.activeLights, 3);
  cd = createCountdownState();
  assert.equal(cd.elapsed, 0);
  assert.equal(cd.activeLights, 1);
  assert.equal(cd.phase, 'countdown');
  assert.equal(isDrivingLocked(cd), true);

  // Complete a full 3-lap race with best lap = 20.0s.
  const cross = (gate, from, to, dt = 0.05) =>
    updateRaceState(
      race,
      gates,
      gate.x + gate.tx * from,
      gate.z + gate.tz * from,
      gate.x + gate.tx * to,
      gate.z + gate.tz * to,
      dt,
      true,
    );

  const runLap = (duration) => {
    let elapsed = race.currentLapTime;
    while (elapsed < duration - 0.025 - 1e-6) {
      const dt = Math.min(0.05, duration - 0.025 - elapsed);
      updateRaceState(race, gates, gates[0].x + 2, gates[0].z, gates[0].x + 2, gates[0].z, dt, true);
      elapsed += dt;
    }
    assert.equal(cross(gates[1], -1, 1, 0).type, 'checkpoint');
    assert.equal(cross(gates[2], -1, 1, 0).type, 'checkpoint');
    assert.equal(cross(gates[3], -1, 1, 0).type, 'checkpoint');
    return cross(gates[0], -1, 1, 0.05);
  };

  runLap(25.0);
  runLap(20.0); // best
  const fin = runLap(22.5);
  assert.equal(fin.type, 'finish');
  assert.equal(race.finished, true);
  assert.ok(Math.abs(race.bestLapTime - 20.0) < 1e-6);

  // Restart after finish retaining session best lap.
  resetRaceState(race, true);
  cd = createCountdownState();
  assert.equal(race.finished, false);
  assert.equal(race.currentLap, 1);
  assert.equal(race.completedLaps, 0);
  assert.equal(race.checkpointsPassed, 0);
  assert.equal(race.nextGateIndex, 1);
  assert.equal(race.timerRunning, false);
  assert.equal(race.currentLapTime, 0);
  assert.equal(race.lastLapTime, null);
  assert.ok(Math.abs(race.bestLapTime - 20.0) < 1e-6, 'Session best lap must be retained on restart');
  assert.equal(cd.phase, 'countdown');
  assert.equal(cd.activeLights, 1);

  // Verify slower lap after restart keeps 20.0s; faster lap updates best to 18.0s.
  runLap(23.0);
  assert.ok(Math.abs(race.bestLapTime - 20.0) < 1e-6, 'Slower lap must not overwrite retained best');
  runLap(18.0);
  assert.ok(Math.abs(race.bestLapTime - 18.0) < 1e-6, 'Faster lap after restart must update session best');

  // Verify non-preserving reset clears bestLapTime too.
  resetRaceState(race, false);
  assert.equal(race.bestLapTime, null);
  console.log('Restart (mid-countdown, post-finish, retained/updated best lap): OK');
}

console.log('ALL FEATURE 6 CHECKS PASSED');
