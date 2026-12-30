/**
 * Ordered directional checkpoints, 3-lap progression, and lap timing (Feature 5).
 * Pure JS (no Three.js or DOM dependency) for deterministic testing and exact
 * agreement with the rendered checkpoint pylons.
 */

export const TOTAL_LAPS = 3;
export const CHECKPOINT_COUNT = 3; // Gates 1, 2, 3 in addition to Start/Finish (Gate 0).
export const MAX_PHYSICS_DT = 0.05;

export const COUNTDOWN_LIGHTS = 5;
export const COUNTDOWN_STEP_SECONDS = 0.55;
export const COUNTDOWN_GO_HOLD_SECONDS = 0.85;
export const COUNTDOWN_GO_TIME = COUNTDOWN_LIGHTS * COUNTDOWN_STEP_SECONDS; // 2.75 s
export const COUNTDOWN_DONE_TIME = COUNTDOWN_GO_TIME + COUNTDOWN_GO_HOLD_SECONDS; // 3.60 s

/**
 * Splits a raw frame delta into a capped simulation step (physicsDt) and an uncapped
 * foreground elapsed timer step (timerDt). Hidden-tab frames pause both deltas cleanly.
 */
export function computeFrameDeltas(rawDt, isTabHidden = false, maxPhysicsDt = MAX_PHYSICS_DT) {
  if (isTabHidden || !Number.isFinite(rawDt) || rawDt <= 0) {
    return { physicsDt: 0, timerDt: 0 };
  }
  return {
    physicsDt: Math.min(maxPhysicsDt, rawDt),
    timerDt: rawDt,
  };
}

/**
 * Creates a fresh start-lights countdown state.
 * Drives 5 sequential red lights before switching to green GO and unlocking control.
 */
export function createCountdownState(
  lightCount = COUNTDOWN_LIGHTS,
  stepSeconds = COUNTDOWN_STEP_SECONDS,
  goHoldSeconds = COUNTDOWN_GO_HOLD_SECONDS,
) {
  const goTime = lightCount * stepSeconds;
  return {
    lightCount,
    stepSeconds,
    goHoldSeconds,
    goTime,
    doneTime: goTime + goHoldSeconds,
    elapsed: 0,
    phase: 'countdown', // 'countdown' | 'go' | 'done'
    activeLights: lightCount > 0 ? 1 : 0,
  };
}

export function isDrivingLocked(countdown) {
  return countdown.phase === 'countdown';
}

/**
 * Advances the start-lights countdown by timerDt seconds (paused when timerDt <= 0).
 * Returns the portion of timerDt that elapsed AFTER lights out (GO) so lap timing
 * unlocks cleanly without starting early or dropping milliseconds on the GO frame.
 */
export function stepCountdown(countdown, timerDt) {
  if (!Number.isFinite(timerDt) || timerDt <= 0) {
    return 0;
  }

  const prevElapsed = countdown.elapsed;
  countdown.elapsed = prevElapsed + timerDt;

  if (countdown.elapsed < countdown.goTime) {
    countdown.phase = 'countdown';
    countdown.activeLights = Math.min(
      countdown.lightCount,
      Math.floor(countdown.elapsed / countdown.stepSeconds) + 1,
    );
    return 0;
  }

  countdown.activeLights = 0;
  if (countdown.elapsed < countdown.doneTime) {
    countdown.phase = 'go';
  } else {
    countdown.phase = 'done';
  }

  if (prevElapsed < countdown.goTime) {
    return countdown.elapsed - countdown.goTime;
  }
  return timerDt;
}

/**
 * Resets race progress/timing for a fresh run while optionally keeping session bestLapTime.
 */
export function resetRaceState(state, preserveBestLap = true) {
  const bestLapTime = preserveBestLap ? state.bestLapTime : null;
  state.currentLap = 1;
  state.completedLaps = 0;
  state.checkpointsPassed = 0;
  state.nextGateIndex = state.gateCount > 1 ? 1 : 0;
  state.timerRunning = false;
  state.currentLapTime = 0;
  state.lastLapTime = null;
  state.bestLapTime = bestLapTime;
  state.finished = false;
  return state;
}

/**
 * Formats physical car speed (m/s) as rounded integer km/h string (never "-0").
 */
export function formatSpeedKmh(speedMps) {
  if (!Number.isFinite(speedMps)) return '0';
  const kmh = Math.round(Math.abs(speedMps) * 3.6);
  return String(kmh === 0 ? 0 : kmh);
}

/**
 * Builds Gate 0 (Start/Finish at spawn) plus `checkpointCount` evenly spaced
 * directional checkpoint gates around the closed circuit.
 */
export function createRaceGates(track, checkpointCount = CHECKPOINT_COUNT) {
  const { points, tangents, normals, yaws, sampleCount, spawn, roadHalfWidth } = track;
  const gateCount = checkpointCount + 1;
  const gateHalfWidth = roadHalfWidth + 4.5; // Covers asphalt + curb + minor wide edge dip
  const gates = [];

  for (let g = 0; g < gateCount; g++) {
    const offset = Math.round((g / gateCount) * sampleCount);
    const index = (spawn.index + offset) % sampleCount;
    const [x, z] = points[index];
    const [tx, tz] = tangents[index];
    const [nx, nz] = normals[index];
    gates.push({
      id: g,
      isStartFinish: g === 0,
      sampleIndex: index,
      x,
      z,
      tx,
      tz,
      nx,
      nz,
      yaw: yaws[index],
      halfWidth: gateHalfWidth,
    });
  }

  return gates;
}

export function createRaceState(totalLaps = TOTAL_LAPS, gateCount = CHECKPOINT_COUNT + 1) {
  return {
    totalLaps,
    gateCount,
    checkpointsPerLap: gateCount - 1,
    currentLap: 1,
    completedLaps: 0,
    checkpointsPassed: 0,
    nextGateIndex: gateCount > 1 ? 1 : 0, // Must clear CP1 -> CP2 -> CP3 -> Start/Finish
    timerRunning: false,
    currentLapTime: 0,
    lastLapTime: null,
    bestLapTime: null,
    finished: false,
  };
}

/**
 * Checks whether movement segment (prevX, prevZ) -> (currX, currZ) crosses the gate
 * strictly in its forward direction within halfWidth.
 * Returns normalized crossing t in (0, 1] when valid, otherwise null.
 */
export function testForwardGateCrossing(gate, prevX, prevZ, currX, currZ) {
  const prevDot = (prevX - gate.x) * gate.tx + (prevZ - gate.z) * gate.tz;
  const currDot = (currX - gate.x) * gate.tx + (currZ - gate.z) * gate.tz;

  // Require strict behind -> on/ahead transition (blocks reverse, standing, and repeated ahead motion).
  if (!(prevDot < 0 && currDot >= 0)) {
    return null;
  }

  const denom = currDot - prevDot;
  if (denom <= 1e-12) {
    return null;
  }

  const t = Math.max(0, Math.min(1, -prevDot / denom));
  const crossX = prevX + (currX - prevX) * t;
  const crossZ = prevZ + (currZ - prevZ) * t;
  const lateralDist = Math.abs((crossX - gate.x) * gate.nx + (crossZ - gate.z) * gate.nz);

  if (lateralDist > gate.halfWidth) {
    return null;
  }

  return t;
}

/**
 * Advances race timers and evaluates ordered directional gate crossings.
 * Returns an event descriptor if a checkpoint, lap, or race finish occurred.
 */
export function updateRaceState(state, gates, prevX, prevZ, currX, currZ, dt, isActiveInput = false) {
  if (state.finished) {
    return { type: 'none' };
  }

  const movedDistSq = (currX - prevX) * (currX - prevX) + (currZ - prevZ) * (currZ - prevZ);
  if (!state.timerRunning && (isActiveInput || movedDistSq > 1e-6)) {
    state.timerRunning = true;
  }

  const timeBeforeStep = state.currentLapTime;
  if (state.timerRunning && dt > 0) {
    state.currentLapTime += dt;
  }

  const expectedGate = gates[state.nextGateIndex];
  if (!expectedGate) {
    return { type: 'none' };
  }

  const crossingT = testForwardGateCrossing(expectedGate, prevX, prevZ, currX, currZ);
  if (crossingT === null) {
    return { type: 'none' };
  }

  if (!expectedGate.isStartFinish) {
    state.checkpointsPassed += 1;
    state.nextGateIndex = (state.nextGateIndex + 1) % state.gateCount;
    return { type: 'checkpoint', gateId: expectedGate.id, lap: state.currentLap };
  }

  // Completed a valid lap across Start/Finish after passing all ordered checkpoints.
  const exactLapTime = state.timerRunning && dt > 0 ? timeBeforeStep + crossingT * dt : state.currentLapTime;
  const remainderTime = state.timerRunning && dt > 0 ? (1 - crossingT) * dt : 0;

  state.lastLapTime = exactLapTime;
  if (state.bestLapTime === null || exactLapTime < state.bestLapTime) {
    state.bestLapTime = exactLapTime;
  }
  state.completedLaps += 1;

  if (state.completedLaps >= state.totalLaps) {
    state.finished = true;
    state.currentLap = state.totalLaps;
    state.currentLapTime = exactLapTime;
    state.nextGateIndex = -1;
    return {
      type: 'finish',
      lapTime: exactLapTime,
      bestLapTime: state.bestLapTime,
      completedLaps: state.completedLaps,
    };
  }

  state.currentLap = state.completedLaps + 1;
  state.checkpointsPassed = 0;
  state.nextGateIndex = 1;
  state.currentLapTime = remainderTime;

  return {
    type: 'lap',
    completedLap: state.completedLaps,
    lapTime: exactLapTime,
    bestLapTime: state.bestLapTime,
  };
}

/**
 * Formats seconds as MM:SS.mmm (or "--:--.---" when null/unset).
 */
export function formatLapTime(seconds) {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return '--:--.---';
  }
  const totalMs = Math.round(seconds * 1000);
  const mins = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}
