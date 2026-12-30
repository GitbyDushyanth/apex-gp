import * as THREE from 'three';
import { buildCurbSegments } from './trackData.js';

/**
 * Builds a closed flat ribbon BufferGeometry from sampled track centerline data.
 * Reused for the asphalt road surface and both white road-edge strips.
 */
function buildRibbonGeometry(track, leftOffset, rightOffset, y) {
  const { points, normals, sampleCount } = track;
  const positions = new Float32Array(sampleCount * 2 * 3);
  const vertNormals = new Float32Array(sampleCount * 2 * 3);
  const indices = new Uint32Array(sampleCount * 6);

  for (let i = 0; i < sampleCount; i++) {
    const [px, pz] = points[i];
    const [nx, nz] = normals[i];

    const vBase = i * 6;
    // Left vertex
    positions[vBase] = px + nx * leftOffset;
    positions[vBase + 1] = y;
    positions[vBase + 2] = pz + nz * leftOffset;
    // Right vertex
    positions[vBase + 3] = px + nx * rightOffset;
    positions[vBase + 4] = y;
    positions[vBase + 5] = pz + nz * rightOffset;

    vertNormals[vBase] = 0;
    vertNormals[vBase + 1] = 1;
    vertNormals[vBase + 2] = 0;
    vertNormals[vBase + 3] = 0;
    vertNormals[vBase + 4] = 1;
    vertNormals[vBase + 5] = 0;

    const i0 = i * 2;
    const i1 = i0 + 1;
    const next = (i + 1) % sampleCount;
    const i2 = next * 2;
    const i3 = i2 + 1;

    const idxBase = i * 6;
    // CCW winding when viewed from +Y so face normals point up.
    indices[idxBase] = i0;
    indices[idxBase + 1] = i1;
    indices[idxBase + 2] = i3;
    indices[idxBase + 3] = i0;
    indices[idxBase + 4] = i3;
    indices[idxBase + 5] = i2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(vertNormals, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Builds one merged non-overlapping curb BufferGeometry from radial trapezoid segments.
 * Uses flat per-face vertices + vertex colors so alternating stripes render in a single
 * draw call with zero coplanar overlap or z-fighting on tight corners.
 */
function buildCurbGeometry(segments, innerY = 0.03, outerY = 0.072) {
  const positions = [];
  const colors = [];

  const red = [0xe9 / 255, 0x45 / 255, 0x60 / 255];
  const white = [0xdc / 255, 0xe8 / 255, 0xf8 / 255];

  function pushTri(a, b, c, color) {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    colors.push(color[0], color[1], color[2], color[0], color[1], color[2], color[0], color[1], color[2]);
  }

  function pushQuad(a, b, c, d, color) {
    pushTri(a, b, c, color);
    pushTri(a, c, d, color);
  }

  for (const seg of segments) {
    const color = seg.alt ? red : white;
    const rightSide = seg.side > 0;

    // Order left-to-right across the normal so (L0, R0, R1, L1) always winds CCW upward.
    const l0xz = rightSide ? seg.inner0 : seg.outer0;
    const r0xz = rightSide ? seg.outer0 : seg.inner0;
    const l1xz = rightSide ? seg.inner1 : seg.outer1;
    const r1xz = rightSide ? seg.outer1 : seg.inner1;

    const l0y = rightSide ? innerY : outerY;
    const r0y = rightSide ? outerY : innerY;

    const l0Top = [l0xz[0], l0y, l0xz[1]];
    const r0Top = [r0xz[0], r0y, r0xz[1]];
    const l1Top = [l1xz[0], l0y, l1xz[1]];
    const r1Top = [r1xz[0], r0y, r1xz[1]];

    const l0Bot = [l0xz[0], 0, l0xz[1]];
    const r0Bot = [r0xz[0], 0, r0xz[1]];
    const l1Bot = [l1xz[0], 0, l1xz[1]];
    const r1Bot = [r1xz[0], 0, r1xz[1]];

    // Top sloped face (facing +Y).
    pushQuad(l0Top, r0Top, r1Top, l1Top, color);
    // Left vertical skirt (facing -normal).
    pushQuad(l0Bot, l0Top, l1Top, l1Bot, color);
    // Right vertical skirt (facing +normal).
    pushQuad(r0Bot, r1Bot, r1Top, r0Top, color);

    if (seg.hasStartCap) {
      pushQuad(l0Bot, r0Bot, r0Top, l0Top, color);
    }
    if (seg.hasEndCap) {
      pushQuad(l1Bot, l1Top, r1Top, r1Bot, color);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Creates the closed circuit visuals and surrounding grass field directly from trackData
 * so the visible road and asphalt/grass physics agree 1:1 all around the loop.
 */
export function createCircuitGround(track, outerSize = 380, gates = []) {
  const root = new THREE.Group();
  root.name = 'circuit-ground';

  const geometries = [];
  const materials = [];
  const roadHeight = 0.015;
  const hw = track.roadHalfWidth;

  // Outer grass terrain covering the full driving area.
  const grassGeo = new THREE.PlaneGeometry(outerSize, outerSize);
  const grassMat = new THREE.MeshStandardMaterial({
    color: 0x4d7a42,
    roughness: 0.98,
    metalness: 0.0,
  });
  geometries.push(grassGeo);
  materials.push(grassMat);

  const grassMesh = new THREE.Mesh(grassGeo, grassMat);
  grassMesh.rotation.x = -Math.PI / 2;
  grassMesh.receiveShadow = true;
  grassMesh.castShadow = false;
  root.add(grassMesh);

  // Main asphalt road ribbon built from the exact centerline + roadHalfWidth used by physics.
  const roadGeo = buildRibbonGeometry(track, -hw, hw, roadHeight);
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0x353f4d,
    roughness: 0.95,
    metalness: 0.0,
  });
  geometries.push(roadGeo);
  materials.push(roadMat);

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.castShadow = false;
  root.add(roadMesh);

  // Crisp edge lines inside the asphalt boundary (same ribbon builder, shared material).
  const edgeWidth = 0.3;
  const edgeY = roadHeight + 0.008;
  const leftEdgeGeo = buildRibbonGeometry(track, -hw, -hw + edgeWidth, edgeY);
  const rightEdgeGeo = buildRibbonGeometry(track, hw - edgeWidth, hw, edgeY);
  const edgeMat = new THREE.MeshStandardMaterial({
    color: 0xdce8f8,
    roughness: 0.85,
    metalness: 0.0,
  });
  geometries.push(leftEdgeGeo, rightEdgeGeo);
  materials.push(edgeMat);

  const leftEdge = new THREE.Mesh(leftEdgeGeo, edgeMat);
  leftEdge.receiveShadow = true;
  root.add(leftEdge);

  const rightEdge = new THREE.Mesh(rightEdgeGeo, edgeMat);
  rightEdge.receiveShadow = true;
  root.add(rightEdge);

  // Non-overlapping merged apex curb ribbon along corner insides (single draw call).
  const dummy = new THREE.Object3D();
  const curbSegments = buildCurbSegments(track);
  if (curbSegments.length > 0) {
    const curbGeo = buildCurbGeometry(curbSegments);
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.0,
    });
    geometries.push(curbGeo);
    materials.push(curbMat);

    const curbs = new THREE.Mesh(curbGeo, curbMat);
    curbs.receiveShadow = true;
    curbs.castShadow = true;
    root.add(curbs);
  }

  // Visual start/finish checker strip at the spawn line (no lap/timer logic).
  const cols = 10;
  const rows = 2;
  const tileWidth = (hw * 2 - edgeWidth * 2) / cols;
  const tileDepth = 1.05;
  const tileGeo = new THREE.BoxGeometry(tileWidth, 0.01, tileDepth);
  const tileMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
    metalness: 0.0,
  });
  geometries.push(tileGeo);
  materials.push(tileMat);

  const startStrip = new THREE.InstancedMesh(tileGeo, tileMat, cols * rows);
  startStrip.receiveShadow = true;
  startStrip.castShadow = false;

  const { x: sx, z: sz, yaw: syaw, tangent: st } = track.spawn;
  const [snx, snz] = track.normals[track.spawn.index];
  const darkTile = new THREE.Color(0x1f2630);
  const lightTile = new THREE.Color(0xdce8f8);
  let tileIndex = 0;
  for (let r = 0; r < rows; r++) {
    const alongOffset = (r - 0.5) * tileDepth;
    for (let c = 0; c < cols; c++) {
      const lateralOffset = -(hw - edgeWidth) + (c + 0.5) * tileWidth;
      dummy.position.set(
        sx + st[0] * alongOffset + snx * lateralOffset,
        roadHeight + 0.009,
        sz + st[1] * alongOffset + snz * lateralOffset,
      );
      dummy.rotation.set(0, syaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      startStrip.setMatrixAt(tileIndex, dummy.matrix);
      startStrip.setColorAt(tileIndex, (r + c) % 2 === 0 ? lightTile : darkTile);
      tileIndex++;
    }
  }
  startStrip.instanceMatrix.needsUpdate = true;
  if (startStrip.instanceColor) startStrip.instanceColor.needsUpdate = true;
  root.add(startStrip);

  // Instanced roadside marker cones on corner outsides and main straight edges.
  const conePositions = [];
  for (let i = 0; i < track.sampleCount; i += 6) {
    const k = track.curvatures[i];
    if (Math.abs(k) > 0.022) {
      const outside = k < 0 ? -1 : 1;
      const [px, pz] = track.points[i];
      const [nx, nz] = track.normals[i];
      conePositions.push([px + nx * outside * (hw + 2.4), pz + nz * outside * (hw + 2.4)]);
    }
  }
  // Framing cones beside the start straight so shadows and parallax show immediately at spawn.
  for (const offsetAlong of [-18, 0, 22, 44]) {
    const idx = (track.spawn.index + Math.round(offsetAlong / track.segLength) + track.sampleCount) % track.sampleCount;
    const [px, pz] = track.points[idx];
    const [nx, nz] = track.normals[idx];
    conePositions.push([px - nx * (hw + 2.2), pz - nz * (hw + 2.2)]);
    conePositions.push([px + nx * (hw + 2.2), pz + nz * (hw + 2.2)]);
  }

  if (conePositions.length > 0) {
    const coneGeo = new THREE.ConeGeometry(0.45, 1.15, 6);
    const coneMat = new THREE.MeshStandardMaterial({
      color: 0xf08c2b,
      roughness: 0.72,
      metalness: 0.05,
    });
    geometries.push(coneGeo);
    materials.push(coneMat);

    const cones = new THREE.InstancedMesh(coneGeo, coneMat, conePositions.length);
    cones.castShadow = true;
    cones.receiveShadow = true;
    conePositions.forEach(([x, z], idx) => {
      dummy.position.set(x, 0.575, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cones.setMatrixAt(idx, dummy.matrix);
    });
    cones.instanceMatrix.needsUpdate = true;
    root.add(cones);
  }

  // Paired flanking gate pylons built directly from raceManager gates (single draw call).
  if (gates.length > 0) {
    const pylonGeo = new THREE.BoxGeometry(0.34, 1.9, 0.34);
    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.55,
      metalness: 0.1,
    });
    geometries.push(pylonGeo);
    materials.push(pylonMat);

    const pylons = new THREE.InstancedMesh(pylonGeo, pylonMat, gates.length * 2);
    pylons.castShadow = true;
    pylons.receiveShadow = true;

    const startColor = new THREE.Color(0xe94560);
    const checkpointColor = new THREE.Color(0x2ec4b6);
    const pylonOffset = hw + 1.55;
    let pIdx = 0;

    for (const gate of gates) {
      const color = gate.isStartFinish ? startColor : checkpointColor;
      for (const side of [-1, 1]) {
        dummy.position.set(
          gate.x + gate.nx * side * pylonOffset,
          0.95,
          gate.z + gate.nz * side * pylonOffset,
        );
        dummy.rotation.set(0, gate.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pylons.setMatrixAt(pIdx, dummy.matrix);
        pylons.setColorAt(pIdx, color);
        pIdx++;
      }
    }
    pylons.instanceMatrix.needsUpdate = true;
    if (pylons.instanceColor) pylons.instanceColor.needsUpdate = true;
    root.add(pylons);
  }

  function dispose() {
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
  }

  return {
    group: root,
    outerHalfExtent: outerSize / 2 - 20,
    roadHeight,
    dispose,
  };
}
