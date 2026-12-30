import assert from 'node:assert/strict';
import { createClosedCircuit } from '../src/trackData.js';
import {
  createRaceGates,
  createRaceState,
  testForwardGateCrossing,
  updateRaceState,
  computeFrameDeltas,
  formatLapTime,
  TOTAL_LAPS,
  MAX_PHYSICS_DT,
} from '../src/raceManager.js';

const track = createClosedCircuit();
const gates = createRaceGates(track);

// Helper: cross a gate linearly from `fromAlong` to `toAlong` at `lateral` offset.
function crossGate(state, gate, fromAlong, toAlong, dt = 0.02, lateral = 0) {
  const prevX = gate.x + gate.tx * fromAlong + gate.nx * lateral;
  const prevZ = gate.z + gate.tz * fromAlong + gate.nz * lateral;
  const currX = gate.x + gate.tx * toAlong + gate.nx * lateral;
  const currZ = gate.z + gate.tz * toAlong + gate.nz * lateral;
  return updateRaceState(state, gates, prevX, prevZ, currX, currZ, dt, true);
}

// 1. Gate layout check against the closed circuit.
assert.equal(gates.length, 4, 'Expected Start/Finish + 3 ordered checkpoints');
assert.equal(gates[0].isStartFinish, true);
assert.equal(gates[0].x, track.spawn.x);
assert.equal(gates[0].z, track.spawn.z);
for (const gate of gates) {
  assert.ok(track.isOnRoad(gate.x, gate.z), `Gate ${gate.id} center must sit on asphalt`);
  const lenT = Math.hypot(gate.tx, gate.tz);
  const lenN = Math.hypot(gate.nx, gate.nz);
  assert.ok(Math.abs(lenT - 1) < 1e-6 && Math.abs(lenN - 1) < 1e-6, 'Gate vectors must be unit length');
}
console.log(
  `Gate layout OK -> ${gates.map((g) => `G${g.id}(${g.x.toFixed(1)},${g.z.toFixed(1)})`).join(' ')}`,
);

// 2. Formatting helper check.
assert.equal(formatLapTime(null), '--:--.---');
assert.equal(formatLapTime(0), '00:00.000');
assert.equal(formatLapTime(65.4321), '01:05.432');
assert.equal(formatLapTime(12.005), '00:12.005');
console.log('Time formatting: OK');

// 3. Invalid crossings: reverse, skipped, repeated, and out-of-width crossings.
{
  const state = createRaceState();

  // Reverse crossing at Start/Finish right after spawn must not count.
  assert.equal(crossGate(state, gates[0], 2, -2).type, 'none');
  // Forward crossing back over Start/Finish without checkpoints must not count.
  assert.equal(crossGate(state, gates[0], -2, 2).type, 'none');
  assert.equal(state.completedLaps, 0);
  assert.equal(state.nextGateIndex, 1);

  // Skip CP1 -> cross CP2, CP3, Start/Finish: all ignored.
  assert.equal(crossGate(state, gates[2], -2, 2).type, 'none');
  assert.equal(crossGate(state, gates[3], -2, 2).type, 'none');
  assert.equal(crossGate(state, gates[0], -2, 2).type, 'none');
  assert.equal(state.checkpointsPassed, 0);
  assert.equal(state.completedLaps, 0);

  // Reverse crossing of CP1 must not count.
  assert.equal(crossGate(state, gates[1], 2, -2).type, 'none');
  assert.equal(state.checkpointsPassed, 0);

  // Out-of-width crossing past CP1 on the far grass must not count.
  assert.equal(crossGate(state, gates[1], -2, 2, 0.02, gates[1].halfWidth + 1.0).type, 'none');
  assert.equal(state.checkpointsPassed, 0);

  // Valid CP1 crossing counts once.
  const ev1 = crossGate(state, gates[1], -2, 2);
  assert.equal(ev1.type, 'checkpoint');
  assert.equal(ev1.gateId, 1);
  assert.equal(state.checkpointsPassed, 1);
  assert.equal(state.nextGateIndex, 2);

  // Reverse and re-cross CP1 repeatedly: must NOT count again.
  assert.equal(crossGate(state, gates[1], 2, -2).type, 'none');
  assert.equal(crossGate(state, gates[1], -2, 2).type, 'none');
  assert.equal(state.checkpointsPassed, 1);
  assert.equal(state.nextGateIndex, 2);

  // Skip CP2 and cross CP3 & Start/Finish: rejected.
  assert.equal(crossGate(state, gates[3], -2, 2).type, 'none');
  assert.equal(crossGate(state, gates[0], -2, 2).type, 'none');
  assert.equal(state.completedLaps, 0);

  // Standing on CP2 line or staying ahead must not trigger crossing.
  assert.equal(testForwardGateCrossing(gates[2], gates[2].x, gates[2].z, gates[2].x, gates[2].z), null);
  assert.equal(crossGate(state, gates[2], 0, 2).type, 'none');
  assert.equal(crossGate(state, gates[2], 1, 3).type, 'none');
  assert.equal(state.checkpointsPassed, 1);

  console.log('Invalid crossings (reverse/skipped/repeated/wide/stationary): OK');
}

// 4. Valid 3-lap race with exact sub-frame timing, best lap tracking, and post-finish lockout.
{
  const state = createRaceState(TOTAL_LAPS);

  // Timer stays at 0 before any movement or active input.
  updateRaceState(state, gates, gates[0].x, gates[0].z, gates[0].x, gates[0].z, 1.0, false);
  assert.equal(state.timerRunning, false);
  assert.equal(state.currentLapTime, 0);

  function driveLap(targetDuration) {
    // Advance through CP1, CP2, CP3 with chunks of time, then cross Start/Finish mid-step.
    const stepDt = 0.05;
    const preTime = targetDuration - 0.025; // cross halfway through the final 0.05s step
    let elapsed = state.currentLapTime;
    while (elapsed < preTime - 1e-6) {
      const dt = Math.min(stepDt, preTime - elapsed);
      updateRaceState(state, gates, gates[0].x + 2, gates[0].z, gates[0].x + 2, gates[0].z, dt, true);
      elapsed += dt;
    }
    assert.equal(crossGate(state, gates[1], -2, 2, 0).type, 'checkpoint');
    assert.equal(crossGate(state, gates[2], -2, 2, 0).type, 'checkpoint');
    assert.equal(crossGate(state, gates[3], -2, 2, 0).type, 'checkpoint');

    // Mid-step crossing: prev = -1, curr = +1 over dt = 0.05 => crossingT = 0.5 => +0.025s exact!
    return crossGate(state, gates[0], -1, 1, 0.05);
  }

  // Lap 1: 24.000 s
  const lap1 = driveLap(24.0);
  assert.equal(lap1.type, 'lap');
  assert.ok(Math.abs(lap1.lapTime - 24.0) < 1e-6, `Expected lap 1 = 24.000s, got ${lap1.lapTime}`);
  assert.ok(Math.abs(state.bestLapTime - 24.0) < 1e-6);
  assert.ok(Math.abs(state.currentLapTime - 0.025) < 1e-6, 'Lap 2 should carry remainder time after mid-step crossing');
  assert.equal(state.currentLap, 2);
  assert.equal(state.completedLaps, 1);
  assert.equal(state.checkpointsPassed, 0);
  assert.equal(state.finished, false);

  // Lap 2: 19.500 s (new best)
  const lap2 = driveLap(19.5);
  assert.equal(lap2.type, 'lap');
  assert.ok(Math.abs(lap2.lapTime - 19.5) < 1e-6, `Expected lap 2 = 19.500s, got ${lap2.lapTime}`);
  assert.ok(Math.abs(state.bestLapTime - 19.5) < 1e-6, 'Best lap should update to faster lap 2');
  assert.ok(Math.abs(state.currentLapTime - 0.025) < 1e-6, 'Lap 3 should carry remainder time');
  assert.equal(state.currentLap, 3);
  assert.equal(state.completedLaps, 2);
  assert.equal(state.finished, false);

  // Lap 3: 21.250 s (slower than best; finishes race!)
  const lap3 = driveLap(21.25);
  assert.equal(lap3.type, 'finish');
  assert.ok(Math.abs(lap3.lapTime - 21.25) < 1e-6, `Expected lap 3 = 21.250s, got ${lap3.lapTime}`);
  assert.ok(Math.abs(state.bestLapTime - 19.5) < 1e-6, 'Best lap must remain 19.500s after slower lap 3');
  assert.ok(Math.abs(state.currentLapTime - 21.25) < 1e-6, 'Timer must freeze on final lap time');
  assert.equal(state.completedLaps, 3);
  assert.equal(state.currentLap, 3);
  assert.equal(state.finished, true);

  // Post-finish lockout: driving additional time and crossing all gates does nothing.
  for (const gate of [gates[1], gates[2], gates[3], gates[0]]) {
    assert.equal(crossGate(state, gate, -2, 2, 1.0).type, 'none');
  }
  assert.equal(state.completedLaps, 3);
  assert.ok(Math.abs(state.bestLapTime - 19.5) < 1e-6);
  assert.ok(Math.abs(state.currentLapTime - 21.25) < 1e-6);
  console.log(
    `3-lap timing & finish OK -> L1: ${formatLapTime(lap1.lapTime)}, L2: ${formatLapTime(lap2.lapTime)} (best), L3: ${formatLapTime(lap3.lapTime)} (finished)`,
  );
}

// 5. Full continuous centerline traversal around the real circuit for 3 laps.
{
  const state = createRaceState(TOTAL_LAPS);
  const dt = 0.05;
  let prevX = track.spawn.x;
  let prevZ = track.spawn.z;
  const events = [];

  for (let lap = 0; lap < 3; lap++) {
    for (let step = 1; step <= track.sampleCount; step++) {
      const idx = (track.spawn.index + step) % track.sampleCount;
      const [currX, currZ] = track.points[idx];
      const ev = updateRaceState(state, gates, prevX, prevZ, currX, currZ, dt, true);
      if (ev.type !== 'none') events.push(ev.type);
      prevX = currX;
      prevZ = currZ;
    }
  }

  assert.deepEqual(events, [
    'checkpoint', 'checkpoint', 'checkpoint', 'lap',
    'checkpoint', 'checkpoint', 'checkpoint', 'lap',
    'checkpoint', 'checkpoint', 'checkpoint', 'finish',
  ]);
  assert.equal(state.finished, true);
  assert.equal(state.completedLaps, 3);
  console.log(`Real-circuit 3-lap traversal OK -> 12 ordered events, best: ${formatLapTime(state.bestLapTime)}`);
}

// 6. Foreground frame hitch (>50ms) and hidden-tab pause policy.
{
  // Normal frame delta stays uncapped for both physics and timer.
  const normal = computeFrameDeltas(0.016, false, MAX_PHYSICS_DT);
  assert.equal(normal.physicsDt, 0.016);
  assert.equal(normal.timerDt, 0.016);

  // Foreground hitch caps physics at 0.05s while preserving full elapsed lap timer delta.
  const hitch = computeFrameDeltas(0.25, false, MAX_PHYSICS_DT);
  assert.equal(hitch.physicsDt, 0.05);
  assert.equal(hitch.timerDt, 0.25);

  // Hidden-tab duration pauses both physics and timer cleanly.
  const hidden = computeFrameDeltas(12.0, true, MAX_PHYSICS_DT);
  assert.equal(hidden.physicsDt, 0);
  assert.equal(hidden.timerDt, 0);

  // Negative/invalid deltas produce zero elapsed time.
  const neg = computeFrameDeltas(-0.02, false, MAX_PHYSICS_DT);
  assert.equal(neg.physicsDt, 0);
  assert.equal(neg.timerDt, 0);

  // Simulate a full foreground lap containing multiple >50ms hitches, a 10s hidden-tab pause,
  // and a 0.20s foreground hitch right on the Start/Finish crossing frame.
  const state = createRaceState(TOTAL_LAPS);
  let foregroundElapsed = 0;
  let simulatedPhysicsTime = 0;

  function tick(rawDt, isHidden, prevPos, currPos) {
    const { physicsDt, timerDt } = computeFrameDeltas(rawDt, isHidden, MAX_PHYSICS_DT);
    if (!isHidden && rawDt > 0) {
      foregroundElapsed += timerDt;
      simulatedPhysicsTime += physicsDt;
    }
    return updateRaceState(
      state,
      gates,
      prevPos[0],
      prevPos[1],
      currPos[0],
      currPos[1],
      timerDt,
      !isHidden,
    );
  }

  const g0 = gates[0];
  // 10 normal frames (10 * 0.02 = 0.20s)
  for (let i = 0; i < 10; i++) tick(0.02, false, [g0.x, g0.z], [g0.x + 0.1, g0.z]);
  // Two foreground hitches: 0.25s and 0.18s (+0.43s timer, +0.10s physics)
  tick(0.25, false, [g0.x + 0.1, g0.z], [g0.x + 0.2, g0.z]);
  tick(0.18, false, [g0.x + 0.2, g0.z], [g0.x + 0.3, g0.z]);
  // 10s hidden tab pause: must NOT add to elapsed lap time
  tick(10.0, true, [g0.x + 0.3, g0.z], [g0.x + 0.3, g0.z]);
  // Clear checkpoints 1, 2, 3 with normal 0.05s frames
  for (const g of [gates[1], gates[2], gates[3]]) {
    const ev = tick(0.05, false, [g.x - g.tx, g.z - g.tz], [g.x + g.tx, g.z + g.tz]);
    assert.equal(ev.type, 'checkpoint');
  }
  // Cross Start/Finish halfway through a 0.20s foreground hitch (crossingT = 0.5 => +0.10s on L1, +0.10s on L2)
  const expectedL1 = foregroundElapsed + 0.10;
  const finishEv = tick(0.20, false, [g0.x - g0.tx, g0.z - g0.tz], [g0.x + g0.tx, g0.z + g0.tz]);
  assert.equal(finishEv.type, 'lap');
  assert.ok(Math.abs(finishEv.lapTime - expectedL1) < 1e-6, `Lap 1 must match foreground elapsed (${expectedL1.toFixed(3)}s), got ${finishEv.lapTime.toFixed(3)}s`);
  assert.ok(Math.abs(state.currentLapTime - 0.10) < 1e-6, 'Lap 2 must inherit exact 0.10s hitch remainder');
  assert.ok(foregroundElapsed > simulatedPhysicsTime + 0.4, 'Timer elapsed must reflect full foreground hitches while physics stays capped');
  assert.ok(Math.abs((finishEv.lapTime + state.currentLapTime) - foregroundElapsed) < 1e-6, 'Total elapsed time must be strictly conserved across hitch crossing');

  console.log(
    `Hitch & hidden-tab check OK -> foregroundElapsed: ${foregroundElapsed.toFixed(3)}s, physicsCapped: ${simulatedPhysicsTime.toFixed(3)}s, L1: ${finishEv.lapTime.toFixed(3)}s, L2Carry: ${state.currentLapTime.toFixed(3)}s`,
  );
}

console.log('ALL FEATURE 5 RACE CHECKS PASSED');
