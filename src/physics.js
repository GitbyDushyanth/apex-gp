/**
 * Frame-rate-independent arcade handling physics for Feature 3.
 * Pure JS (no Three.js or DOM dependency) so behavior can be tested directly.
 */

export const HANDLING_CONFIG = {
  maxSteerAngle: 0.46,
  steerResponse: 9.5,
  maxTurnRate: 2.5,
  highSpeedTurnReduction: 0.3,
  turnSpeedReference: 6.5,
  lowSpeedLateralGrip: 20.0,
  highSpeedLateralGrip: 2.8,
  gripCurveExponent: 1.0,
  lateralScrubDrag: 0.35,
  referenceMaxSpeed: 36,
  asphalt: {
    maxForwardSpeed: 36,
    maxReverseSpeed: 12,
    accel: 19,
    brakeDecel: 32,
    drag: 0.22,
    rollingDecel: 4.0,
    gripMultiplier: 1.0,
  },
  grass: {
    maxForwardSpeed: 16,
    maxReverseSpeed: 7,
    accel: 9.5,
    brakeDecel: 22,
    drag: 1.45,
    rollingDecel: 6.5,
    gripMultiplier: 0.62,
  },
};

export function createCarState() {
  return {
    x: 0,
    z: 0,
    yaw: 0,
    vx: 0,
    vz: 0,
    forwardSpeed: 0,
    lateralSpeed: 0,
    steerAngle: 0,
    surface: 'asphalt',
  };
}

export function getSurfaceAt(x, z, padHalfOrBounds) {
  if (typeof padHalfOrBounds === 'function') {
    return padHalfOrBounds(x, z) ? 'asphalt' : 'grass';
  }
  if (padHalfOrBounds && typeof padHalfOrBounds === 'object') {
    if (typeof padHalfOrBounds.isOnRoad === 'function') {
      return padHalfOrBounds.isOnRoad(x, z) ? 'asphalt' : 'grass';
    }
    return Math.abs(x) <= padHalfOrBounds.padHalf && Math.abs(z) <= padHalfOrBounds.padHalf
      ? 'asphalt'
      : 'grass';
  }
  return Math.abs(x) <= padHalfOrBounds && Math.abs(z) <= padHalfOrBounds ? 'asphalt' : 'grass';
}

function applyCoastDrag(speed, drag, rollingDecel, dt) {
  let next = speed * Math.exp(-drag * dt);
  const rollStep = rollingDecel * dt;
  if (Math.abs(next) <= rollStep) {
    return 0;
  }
  next -= Math.sign(next) * rollStep;
  return next;
}

const MAX_SUBSTEP_DT = 1 / 120;

/**
 * Advances the car physics by dt seconds using <= 1/120s substeps
 * so handling stays stable and frame-rate independent across 30/60/120 Hz.
 * Local forward axis is -Z; positive yaw turns LEFT (-X).
 */
export function stepCarPhysics(state, input, dt, bounds, config = HANDLING_CONFIG) {
  if (dt <= 0) return state;

  const substeps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP_DT));
  const subDt = dt / substeps;
  for (let i = 0; i < substeps; i++) {
    stepSingleSubstep(state, input, subDt, bounds, config);
  }
  return state;
}

function stepSingleSubstep(state, input, dt, bounds, config) {

  const surface = getSurfaceAt(state.x, state.z, bounds);
  state.surface = surface;
  const surfaceParams = surface === 'grass' ? config.grass : config.asphalt;

  // Smooth front-wheel steering angle (exponential, frame-rate independent).
  const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  const targetSteer = steerInput * config.maxSteerAngle;
  const steerBlend = 1 - Math.exp(-config.steerResponse * dt);
  state.steerAngle += (targetSteer - state.steerAngle) * steerBlend;

  // Current forward/lateral speeds along previous heading.
  const prevSin = Math.sin(state.yaw);
  const prevCos = Math.cos(state.yaw);
  const prevFwdX = -prevSin;
  const prevFwdZ = -prevCos;
  const prevForwardSpeed = state.vx * prevFwdX + state.vz * prevFwdZ;

  // Yaw update scaled smoothly by speed; reduced slightly at high speed for stability.
  const speedNorm = Math.min(1, Math.abs(prevForwardSpeed) / config.referenceMaxSpeed);
  const speedRatio = Math.min(1, Math.abs(prevForwardSpeed) / config.turnSpeedReference);
  const highSpeedTurnFactor = 1 - config.highSpeedTurnReduction * speedNorm;
  const directionSign = prevForwardSpeed >= 0 ? 1 : -1;
  const steerFactor = state.steerAngle / config.maxSteerAngle;

  if (Math.abs(prevForwardSpeed) > 0.05) {
    state.yaw +=
      steerFactor * config.maxTurnRate * speedRatio * highSpeedTurnFactor * directionSign * dt;
  }

  // Project existing world velocity onto the NEW heading basis so turning creates real lateral slip.
  const sinY = Math.sin(state.yaw);
  const cosY = Math.cos(state.yaw);
  const fwdX = -sinY;
  const fwdZ = -cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  let forwardSpeed = state.vx * fwdX + state.vz * fwdZ;
  let lateralSpeed = state.vx * rightX + state.vz * rightZ;

  // Longitudinal throttle / braking / coasting / grass slowdown.
  const throttleInput = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
  if (throttleInput > 0) {
    if (forwardSpeed < 0) {
      forwardSpeed = Math.min(0, forwardSpeed + surfaceParams.brakeDecel * dt);
    } else if (forwardSpeed < surfaceParams.maxForwardSpeed) {
      forwardSpeed = Math.min(
        surfaceParams.maxForwardSpeed,
        forwardSpeed + surfaceParams.accel * dt,
      );
    } else {
      // Smoothly bleed excess speed (e.g., carrying asphalt speed onto grass).
      forwardSpeed = Math.max(
        surfaceParams.maxForwardSpeed,
        applyCoastDrag(forwardSpeed, surfaceParams.drag, surfaceParams.rollingDecel, dt),
      );
    }
  } else if (throttleInput < 0) {
    if (forwardSpeed > 0) {
      forwardSpeed = Math.max(0, forwardSpeed - surfaceParams.brakeDecel * dt);
    } else if (forwardSpeed > -surfaceParams.maxReverseSpeed) {
      forwardSpeed = Math.max(
        -surfaceParams.maxReverseSpeed,
        forwardSpeed - surfaceParams.accel * 0.7 * dt,
      );
    } else {
      forwardSpeed = Math.min(
        -surfaceParams.maxReverseSpeed,
        applyCoastDrag(forwardSpeed, surfaceParams.drag, surfaceParams.rollingDecel, dt),
      );
    }
  } else {
    forwardSpeed = applyCoastDrag(forwardSpeed, surfaceParams.drag, surfaceParams.rollingDecel, dt);
  }

  // Lateral grip drops smoothly as speed increases -> crisp low-speed turns, controlled high-speed slide.
  const gripSpeedNorm = Math.min(1, Math.abs(forwardSpeed) / config.referenceMaxSpeed);
  const baseGrip =
    config.lowSpeedLateralGrip +
    (config.highSpeedLateralGrip - config.lowSpeedLateralGrip) *
      Math.pow(gripSpeedNorm, config.gripCurveExponent);
  const lateralGripRate = baseGrip * surfaceParams.gripMultiplier;
  lateralSpeed *= Math.exp(-lateralGripRate * dt);

  // Mild scrub drag while sliding sideways.
  const scrub = Math.min(1, Math.abs(lateralSpeed) / 14);
  forwardSpeed *= Math.exp(-scrub * config.lateralScrubDrag * dt);

  // Reconstruct world velocity and advance position.
  state.vx = fwdX * forwardSpeed + rightX * lateralSpeed;
  state.vz = fwdZ * forwardSpeed + rightZ * lateralSpeed;
  state.x += state.vx * dt;
  state.z += state.vz * dt;

  // Clamp inside outer driving area, damping perpendicular velocity on contact.
  const limit = bounds.outerHalfExtent;
  if (state.x > limit) {
    state.x = limit;
    if (state.vx > 0) state.vx *= -0.15;
  } else if (state.x < -limit) {
    state.x = -limit;
    if (state.vx < 0) state.vx *= -0.15;
  }
  if (state.z > limit) {
    state.z = limit;
    if (state.vz > 0) state.vz *= -0.15;
  } else if (state.z < -limit) {
    state.z = -limit;
    if (state.vz < 0) state.vz *= -0.15;
  }

  // Refresh stored local speeds and surface after movement/clamp.
  state.forwardSpeed = state.vx * fwdX + state.vz * fwdZ;
  state.lateralSpeed = state.vx * rightX + state.vz * rightZ;
  state.surface = getSurfaceAt(state.x, state.z, bounds);

  return state;
}
