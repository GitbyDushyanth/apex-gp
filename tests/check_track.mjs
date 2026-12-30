import assert from 'node:assert/strict';
import { createClosedCircuit, buildCurbSegments } from '../src/trackData.js';
import { getSurfaceAt } from '../src/physics.js';

const track = createClosedCircuit();
const { points, tangents, normals, yaws, curvatures, sampleCount, segLength, totalLength, roadHalfWidth, spawn } = track;

console.log(`Circuit length: ${totalLength.toFixed(1)} m, samples: ${sampleCount}, segLength: ${segLength.toFixed(2)} m, roadWidth: ${track.roadWidth.toFixed(1)} m`);

// 1. Closed continuous route (all segment lengths uniform and finite, seam closes cleanly).
let minSeg = Infinity;
let maxSeg = 0;
let minRadius = Infinity;
for (let i = 0; i < sampleCount; i++) {
  const a = points[i];
  const b = points[(i + 1) % sampleCount];
  assert.ok(Number.isFinite(a[0]) && Number.isFinite(a[1]), 'Point coordinates must be finite');
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (d < minSeg) minSeg = d;
  if (d > maxSeg) maxSeg = d;
  const k = Math.abs(curvatures[i]);
  if (k > 1e-4) {
    const r = 1 / k;
    if (r < minRadius) minRadius = r;
  }
}
console.log(`Segment continuity -> min: ${minSeg.toFixed(2)} m, max: ${maxSeg.toFixed(2)} m, minTurnRadius: ${minRadius.toFixed(1)} m`);
assert.ok(maxSeg / minSeg < 1.15, 'Sampled segments must be evenly spaced and continuous');
assert.ok(maxSeg < 4.0, 'Seam and segments must be tightly continuous');
assert.ok(minRadius > roadHalfWidth + 4.0, 'Minimum centerline turn radius must exceed road half-width with safe margin (no inner fold)');

// 2. Non-self-intersecting route: non-adjacent segments stay well separated (> roadWidth * 1.4).
function segmentsIntersect(a, b, c, d) {
  const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

let minNonAdjacentDist = Infinity;
const skipNeighbors = 18; // ~36 m arc length around each sample
for (let i = 0; i < sampleCount; i++) {
  const a = points[i];
  const b = points[(i + 1) % sampleCount];
  for (let j = i + skipNeighbors; j < sampleCount; j++) {
    if (sampleCount - (j - i) < skipNeighbors) continue;
    const c = points[j];
    const d = points[(j + 1) % sampleCount];
    assert.ok(!segmentsIntersect(a, b, c, d), `Segments ${i} and ${j} intersect`);
    const dist = Math.hypot(a[0] - c[0], a[1] - c[1]);
    if (dist < minNonAdjacentDist) minNonAdjacentDist = dist;
  }
}
console.log(`Non-self-intersection: OK (min non-adjacent centerline clearance: ${minNonAdjacentDist.toFixed(1)} m)`);
assert.ok(minNonAdjacentDist > track.roadWidth * 1.4, 'Track sections must not overlap or crowd each other');

// 3. Verify clear straights, hairpin, and chicane features geometrically.
// Straights: contiguous runs with low curvature (|k| < 0.008 rad/m).
const straightRuns = [];
let runLen = 0;
for (let i = 0; i < sampleCount * 2; i++) {
  const k = Math.abs(curvatures[i % sampleCount]);
  if (k < 0.008) {
    runLen++;
  } else {
    if (runLen > 0) straightRuns.push(runLen * segLength);
    runLen = 0;
  }
}
const majorStraights = straightRuns.filter((len) => len >= 50);
// Deduplicate wrapped loop count by checking at least 2 distinct straights >= 50 m.
const uniqueLongStraights = Math.floor(majorStraights.length / 2);
console.log(`Straights >= 50 m found: ${uniqueLongStraights} (longest: ${Math.max(...straightRuns).toFixed(1)} m)`);
assert.ok(uniqueLongStraights >= 2, 'Circuit must have at least two clear straights >= 50 m');

// Hairpin: find east hairpin region (x > 70, z < -45) and verify tight curvature + ~180° heading reversal.
let hairpinMinRadius = Infinity;
let hairpinPoints = [];
for (let i = 0; i < sampleCount; i++) {
  const [x, z] = points[i];
  if (x > 65 && z < -48) {
    hairpinPoints.push({ i, k: curvatures[i], tangent: tangents[i], yaw: yaws[i] });
    const kAbs = Math.abs(curvatures[i]);
    if (kAbs > 1e-4 && 1 / kAbs < hairpinMinRadius) hairpinMinRadius = 1 / kAbs;
  }
}
const hasEastbound = hairpinPoints.some((p) => p.tangent[0] > 0.7);
const hasSouthbound = hairpinPoints.some((p) => p.tangent[1] > 0.85);
const hasWestbound = hairpinPoints.some((p) => p.tangent[0] < -0.7);
console.log(`Hairpin check -> minRadius: ${hairpinMinRadius.toFixed(1)} m, east->south->west: ${hasEastbound}/${hasSouthbound}/${hasWestbound}`);
assert.ok(hasEastbound && hasSouthbound && hasWestbound, 'Hairpin must reverse direction from east to south to west');
assert.ok(hairpinMinRadius <= 26, 'Hairpin must be a tight corner (radius <= 26 m)');

// Chicane: find south chicane region (-35 <= x <= 20, z >= 70) and verify alternating left/right curvature.
let sawLeft = false;
let sawRight = false;
let signChanges = 0;
let lastSign = 0;
for (let i = 0; i < sampleCount; i++) {
  const [x, z] = points[i];
  if (x >= -36 && x <= 26 && z >= 68) {
    const k = curvatures[i];
    if (Math.abs(k) > 0.025) {
      const s = Math.sign(k);
      if (s > 0) sawLeft = true;
      if (s < 0) sawRight = true;
      if (lastSign !== 0 && s !== lastSign) signChanges++;
      lastSign = s;
    }
  }
}
console.log(`Chicane check -> leftTurn: ${sawLeft}, rightTurn: ${sawRight}, signChanges: ${signChanges}`);
assert.ok(sawLeft && sawRight && signChanges >= 2, 'Chicane must alternate cleanly between left and right bends');

// 4. Visual road vs physics asphalt/grass agreement around the entire loop.
const physicsBounds = { isOnRoad: track.isOnRoad };
const edgeInset = 0.35;
const edgeOutset = 0.45;
for (let i = 0; i < sampleCount; i++) {
  const [x, z] = points[i];
  const [nx, nz] = normals[i];

  assert.equal(getSurfaceAt(x, z, physicsBounds), 'asphalt', `Centerline sample ${i} must be asphalt`);

  for (const side of [-1, 1]) {
    const ix = x + nx * side * (roadHalfWidth - edgeInset);
    const iz = z + nz * side * (roadHalfWidth - edgeInset);
    assert.equal(
      getSurfaceAt(ix, iz, physicsBounds),
      'asphalt',
      `Inside edge sample ${i} side ${side} must be asphalt`,
    );

    const ox = x + nx * side * (roadHalfWidth + edgeOutset);
    const oz = z + nz * side * (roadHalfWidth + edgeOutset);
    assert.equal(
      getSurfaceAt(ox, oz, physicsBounds),
      'grass',
      `Outside edge sample ${i} side ${side} must be grass`,
    );
  }
}
// Spot-check interior infield grass and outer grass.
assert.equal(getSurfaceAt(0, 0, physicsBounds), 'grass', 'Circuit infield center must be grass');
assert.equal(getSurfaceAt(-120, 0, physicsBounds), 'grass', 'Far outer field must be grass');
console.log(`Surface agreement around all ${sampleCount} samples: OK`);

// 5. Spawn position and heading alignment check.
const spawnDist = track.distanceToCenterline(spawn.x, spawn.z);
const spawnFwdX = -Math.sin(spawn.yaw);
const spawnFwdZ = -Math.cos(spawn.yaw);
const alignmentDot = spawnFwdX * spawn.tangent[0] + spawnFwdZ * spawn.tangent[1];
assert.ok(spawnDist < 0.01, 'Spawn must lie directly on road centerline');
assert.equal(getSurfaceAt(spawn.x, spawn.z, physicsBounds), 'asphalt', 'Spawn must be on asphalt');
assert.ok(alignmentDot > 0.999, 'Spawn heading yaw must align with road tangent');

// Confirm at least 50 m of clear straight ahead of spawn.
let aheadDist = 0;
for (let step = 1; step <= 40; step++) {
  const idx = (spawn.index + step) % sampleCount;
  if (Math.abs(curvatures[idx]) < 0.01) {
    aheadDist += segLength;
  } else {
    break;
  }
}
console.log(
  `Spawn check -> pos: (${spawn.x.toFixed(2)}, ${spawn.z.toFixed(2)}), yaw: ${spawn.yaw.toFixed(4)} rad, alignDot: ${alignmentDot.toFixed(5)}, straightAhead: ${aheadDist.toFixed(1)} m`,
);
assert.ok(aheadDist >= 50, 'Spawn must have a clear straight ahead');

// 6. Apex curb geometry check: non-overlapping radial trapezoids with positive area & shared seams.
const curbSegments = buildCurbSegments(track);
assert.ok(curbSegments.length > 20, 'Circuit should generate corner curb segments');

function signedArea2D(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function distPt(a, b) {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

let minCurbInnerLen = Infinity;
let minCurbOuterLen = Infinity;
let seamCount = 0;

for (let idx = 0; idx < curbSegments.length; idx++) {
  const seg = curbSegments[idx];
  const rightSide = seg.side > 0;
  const l0 = rightSide ? seg.inner0 : seg.outer0;
  const r0 = rightSide ? seg.outer0 : seg.inner0;
  const l1 = rightSide ? seg.inner1 : seg.outer1;
  const r1 = rightSide ? seg.outer1 : seg.inner1;

  // In XZ viewed from +Y, CCW upward triangles have negative 2D signed area (dx1*dz2 - dz1*dx2 < 0).
  const area1 = -signedArea2D(l0, r0, r1);
  const area2 = -signedArea2D(l0, r1, l1);
  assert.ok(area1 > 0.05 && area2 > 0.05, `Curb segment ${seg.index} must have positive non-folded top-face area`);

  const innerLen = distPt(seg.inner0, seg.inner1);
  const outerLen = distPt(seg.outer0, seg.outer1);
  if (innerLen < minCurbInnerLen) minCurbInnerLen = innerLen;
  if (outerLen < minCurbOuterLen) minCurbOuterLen = outerLen;
  assert.ok(innerLen > 0.3 && outerLen > 0.3, `Curb segment ${seg.index} must not collapse on inside bends`);

  // Verify curb sits strictly on the grass side of the road boundary.
  const midInnerX = (seg.inner0[0] + seg.inner1[0]) * 0.5;
  const midInnerZ = (seg.inner0[1] + seg.inner1[1]) * 0.5;
  assert.ok(
    track.distanceToCenterline(midInnerX, midInnerZ) >= roadHalfWidth,
    `Curb segment ${seg.index} inner edge must not overlap road asphalt`,
  );

  // Verify contiguous segments share exact seam endpoints (zero overlap / zero gap).
  const nextSeg = curbSegments[(idx + 1) % curbSegments.length];
  if (nextSeg.index === (seg.index + 1) % sampleCount && nextSeg.side === seg.side) {
    seamCount++;
    assert.ok(distPt(seg.inner1, nextSeg.inner0) < 1e-6, 'Adjacent curb inner seam must match exactly');
    assert.ok(distPt(seg.outer1, nextSeg.outer0) < 1e-6, 'Adjacent curb outer seam must match exactly');
  }
}
console.log(
  `Curb geometry check -> segments: ${curbSegments.length}, sharedSeams: ${seamCount}, minInnerLen: ${minCurbInnerLen.toFixed(2)} m, minOuterLen: ${minCurbOuterLen.toFixed(2)} m`,
);

console.log('ALL FEATURE 4 TRACK CHECKS PASSED');
