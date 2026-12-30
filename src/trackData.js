/**
 * Single source of truth for the original Apex GP closed circuit (Feature 4).
 * Pure JS (no Three.js or DOM dependency) so both rendering and physics share
 * the exact same geometry, road width, spawn point, and surface checks.
 *
 * Coordinate convention: XZ ground plane, Y up; yaw = 0 faces -Z; +yaw turns LEFT (-X).
 */

export const CIRCUIT_CONTROL_POINTS = [
  // Main start/finish straight (west, x = -82, heading -Z north)
  [-82, 58],
  [-82, 16],
  [-82, -26],
  [-82, -62],

  // Turn 1 sweeping right-hander onto north straight
  [-68, -90],
  [-36, -98],

  // North straight (heading +X east)
  [8, -98],
  [52, -98],

  // East hairpin (smooth tight ~180° right-hand bend reversing +X -> -X)
  [82, -96],
  [104, -84],
  [104, -64],
  [82, -52],

  // East-side flowing transition down toward south straight
  [56, -46],
  [44, -18],
  [58, 22],
  [70, 62],
  [56, 90],

  // South approach straight + chicane (heading -X west)
  [36, 96],
  [16, 96],
  [-2, 78],
  [-22, 78],
  [-40, 96],
  [-58, 96],

  // Final left-side corner rejoining main straight
  [-76, 84],
];

export const ROAD_HALF_WIDTH = 7.0; // 14 m wide drivable road
export const DEFAULT_SAMPLES = 360;
export const CURB_CURVATURE_THRESHOLD = 0.018;
export const CURB_INNER_OFFSET = 0.06; // keeps curb edge and chord midpoint clear of road ribbon
export const CURB_OUTER_OFFSET = 1.1;

/**
 * Closed centripetal Catmull-Rom interpolation (alpha = 0.5 avoids loops/cusps).
 */
function centripetalPoint(p0, p1, p2, p3, u) {
  const alpha = 0.5;
  const distPow = (a, b) => Math.max(1e-4, Math.hypot(b[0] - a[0], b[1] - a[1]) ** alpha);

  const t0 = 0;
  const t1 = t0 + distPow(p0, p1);
  const t2 = t1 + distPow(p1, p2);
  const t3 = t2 + distPow(p2, p3);
  const t = t1 + (t2 - t1) * u;

  const lerpPt = (a, b, ta, tb) => {
    const w = (t - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
  };

  const a1 = lerpPt(p0, p1, t0, t1);
  const a2 = lerpPt(p1, p2, t1, t2);
  const a3 = lerpPt(p2, p3, t2, t3);

  const b1 = lerpPt(a1, a2, t0, t2);
  const b2 = lerpPt(a2, a3, t1, t3);

  return lerpPt(b1, b2, t1, t2);
}

function wrapAngleDelta(a) {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function pointToSegmentDistSq(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= 1e-12) {
    const dx = px - ax;
    const dz = pz - az;
    return dx * dx + dz * dz;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz;
}

export function createClosedCircuit(
  controlPoints = CIRCUIT_CONTROL_POINTS,
  sampleCount = DEFAULT_SAMPLES,
  roadHalfWidth = ROAD_HALF_WIDTH,
) {
  const nCtrl = controlPoints.length;

  // Build dense oversampled polyline first so we can resample evenly by arc length.
  const densePerSeg = 20;
  const dense = [];
  for (let i = 0; i < nCtrl; i++) {
    const p0 = controlPoints[(i - 1 + nCtrl) % nCtrl];
    const p1 = controlPoints[i];
    const p2 = controlPoints[(i + 1) % nCtrl];
    const p3 = controlPoints[(i + 2) % nCtrl];
    for (let j = 0; j < densePerSeg; j++) {
      dense.push(centripetalPoint(p0, p1, p2, p3, j / densePerSeg));
    }
  }

  const cumLen = [0];
  let totalLength = 0;
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1];
    const b = dense[i % dense.length];
    totalLength += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumLen.push(totalLength);
  }

  // Uniform arc-length resampling around the closed loop.
  const points = [];
  let cursor = 0;
  for (let i = 0; i < sampleCount; i++) {
    const targetS = (i / sampleCount) * totalLength;
    while (cursor < dense.length - 1 && cumLen[cursor + 1] < targetS) {
      cursor++;
    }
    const segStart = cumLen[cursor];
    const segEnd = cumLen[cursor + 1];
    const f = segEnd > segStart ? (targetS - segStart) / (segEnd - segStart) : 0;
    const a = dense[cursor];
    const b = dense[(cursor + 1) % dense.length];
    points.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }

  // Compute unit tangents, right-hand normals, heading yaw, and signed curvature at each sample.
  const tangents = [];
  const normals = [];
  const yaws = [];
  const curvatures = [];
  const segLength = totalLength / sampleCount;

  for (let i = 0; i < sampleCount; i++) {
    const prev = points[(i - 1 + sampleCount) % sampleCount];
    const next = points[(i + 1) % sampleCount];
    const dx = next[0] - prev[0];
    const dz = next[1] - prev[1];
    const len = Math.max(1e-8, Math.hypot(dx, dz));
    const tx = dx / len;
    const tz = dz / len;
    tangents.push([tx, tz]);
    // Right-hand normal in XZ plane: for forward (0, -1), right is (+1, 0).
    normals.push([-tz, tx]);
    // Match physics convention: forward = (-sin(yaw), -cos(yaw)).
    yaws.push(Math.atan2(-tx, -tz));
  }

  for (let i = 0; i < sampleCount; i++) {
    const prevYaw = yaws[(i - 1 + sampleCount) % sampleCount];
    const nextYaw = yaws[(i + 1) % sampleCount];
    // Signed curvature in rad/m: negative = right turn, positive = left turn.
    curvatures.push(wrapAngleDelta(nextYaw - prevYaw) / (2 * segLength));
  }

  // Choose spawn on the main west straight (x ≈ -82, z closest to 12 heading -Z).
  let spawnIndex = 0;
  let bestSpawnScore = Infinity;
  for (let i = 0; i < sampleCount; i++) {
    const [x, z] = points[i];
    const [tx, tz] = tangents[i];
    if (x < -70 && tz < -0.95) {
      const score = Math.abs(z - 12);
      if (score < bestSpawnScore) {
        bestSpawnScore = score;
        spawnIndex = i;
      }
    }
  }

  // Bounding box of the circuit centerline + road half width.
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const roadHalfWidthSq = roadHalfWidth * roadHalfWidth;

  function distanceToCenterlineSq(x, z) {
    let minDistSq = Infinity;
    for (let i = 0; i < sampleCount; i++) {
      const a = points[i];
      const b = points[(i + 1) % sampleCount];
      const dSq = pointToSegmentDistSq(x, z, a[0], a[1], b[0], b[1]);
      if (dSq < minDistSq) minDistSq = dSq;
    }
    return minDistSq;
  }

  function distanceToCenterline(x, z) {
    return Math.sqrt(distanceToCenterlineSq(x, z));
  }

  function isOnRoad(x, z) {
    // Quick bounding-box reject before segment scan.
    if (
      x < minX - roadHalfWidth ||
      x > maxX + roadHalfWidth ||
      z < minZ - roadHalfWidth ||
      z > maxZ + roadHalfWidth
    ) {
      return false;
    }
    return distanceToCenterlineSq(x, z) <= roadHalfWidthSq;
  }

  const [spawnX, spawnZ] = points[spawnIndex];
  const spawn = {
    index: spawnIndex,
    x: spawnX,
    z: spawnZ,
    yaw: yaws[spawnIndex],
    tangent: tangents[spawnIndex],
  };

  return {
    points,
    tangents,
    normals,
    yaws,
    curvatures,
    sampleCount,
    segLength,
    totalLength,
    roadHalfWidth,
    roadWidth: roadHalfWidth * 2,
    bounds: {
      minX: minX - roadHalfWidth,
      maxX: maxX + roadHalfWidth,
      minZ: minZ - roadHalfWidth,
      maxZ: maxZ + roadHalfWidth,
    },
    spawn,
    distanceToCenterline,
    isOnRoad,
  };
}

/**
 * Returns non-overlapping radial trapezoid segments for corner inside apex curbs.
 * Each segment spans strictly from sample i to i+1 so adjacent stripes share seams
 * without coplanar overlap or z-fighting even on tight bends.
 */
export function buildCurbSegments(
  track,
  curvatureThreshold = CURB_CURVATURE_THRESHOLD,
  innerClearance = CURB_INNER_OFFSET,
  outerClearance = CURB_OUTER_OFFSET,
) {
  const { points, normals, curvatures, sampleCount, roadHalfWidth } = track;
  const activeSides = new Int8Array(sampleCount);

  for (let i = 0; i < sampleCount; i++) {
    const k = curvatures[i];
    if (Math.abs(k) > curvatureThreshold) {
      // curvature < 0 is a right turn (inside is +normal); > 0 is left turn (inside is -normal).
      activeSides[i] = k < 0 ? 1 : -1;
    }
  }

  const segments = [];
  for (let i = 0; i < sampleCount; i++) {
    const side = activeSides[i];
    if (side === 0) continue;

    const next = (i + 1) % sampleCount;
    const prev = (i - 1 + sampleCount) % sampleCount;

    const innerOff = side * (roadHalfWidth + innerClearance);
    const outerOff = side * (roadHalfWidth + outerClearance);

    const [p0x, p0z] = points[i];
    const [p1x, p1z] = points[next];
    const [n0x, n0z] = normals[i];
    const [n1x, n1z] = normals[next];

    segments.push({
      index: i,
      side,
      alt: i % 2 === 0,
      hasStartCap: activeSides[prev] !== side,
      hasEndCap: activeSides[next] !== side,
      inner0: [p0x + n0x * innerOff, p0z + n0z * innerOff],
      outer0: [p0x + n0x * outerOff, p0z + n0z * outerOff],
      inner1: [p1x + n1x * innerOff, p1z + n1z * innerOff],
      outer1: [p1x + n1x * outerOff, p1z + n1z * outerOff],
    });
  }

  return segments;
}
