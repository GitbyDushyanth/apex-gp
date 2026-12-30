import * as THREE from 'three';

/**
 * Creates a flat driving area with a paved asphalt test pad surrounded by grass
 * and a single InstancedMesh of low-poly reference cones (zero textures).
 */
export function createTestGround(outerSize = 240, padSize = 88) {
  const root = new THREE.Group();
  root.name = 'test-ground';

  const padHeight = 0.008;
  const padHalf = padSize / 2;

  // Outer grass field surrounding the paved test pad.
  const grassGeo = new THREE.PlaneGeometry(outerSize, outerSize);
  const grassMat = new THREE.MeshStandardMaterial({
    color: 0x4d7a42,
    roughness: 0.98,
    metalness: 0.0,
  });
  const grassMesh = new THREE.Mesh(grassGeo, grassMat);
  grassMesh.rotation.x = -Math.PI / 2;
  grassMesh.receiveShadow = true;
  grassMesh.castShadow = false;
  root.add(grassMesh);

  // Paved asphalt test pad slightly raised above grass to avoid z-fighting.
  const padGeo = new THREE.PlaneGeometry(padSize, padSize);
  const padMat = new THREE.MeshStandardMaterial({
    color: 0x353f4d,
    roughness: 0.95,
    metalness: 0.0,
  });
  const padMesh = new THREE.Mesh(padGeo, padMat);
  padMesh.rotation.x = -Math.PI / 2;
  padMesh.position.y = padHeight;
  padMesh.receiveShadow = true;
  padMesh.castShadow = false;
  root.add(padMesh);

  // Crisp pad boundary strips reusing one unit BoxGeometry.
  const borderGeo = new THREE.BoxGeometry(1, 1, 1);
  const borderMat = new THREE.MeshStandardMaterial({
    color: 0xdce8f8,
    roughness: 0.85,
    metalness: 0.0,
  });
  const borderWidth = 0.35;
  const borderThickness = 0.012;
  const borderSpecs = [
    { pos: [0, padHeight + 0.004, -padHalf], scale: [padSize + borderWidth, borderThickness, borderWidth] },
    { pos: [0, padHeight + 0.004, padHalf], scale: [padSize + borderWidth, borderThickness, borderWidth] },
    { pos: [-padHalf, padHeight + 0.004, 0], scale: [borderWidth, borderThickness, padSize - borderWidth] },
    { pos: [padHalf, padHeight + 0.004, 0], scale: [borderWidth, borderThickness, padSize - borderWidth] },
  ];
  for (const spec of borderSpecs) {
    const strip = new THREE.Mesh(borderGeo, borderMat);
    strip.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
    strip.scale.set(spec.scale[0], spec.scale[1], spec.scale[2]);
    strip.receiveShadow = true;
    strip.castShadow = false;
    root.add(strip);
  }

  // Subtle spatial grid covering the paved test pad.
  const grid = new THREE.GridHelper(padSize, 22, 0x5c708a, 0x435061);
  grid.position.y = padHeight + 0.008;
  root.add(grid);

  // Single InstancedMesh reusing one low-poly cone geometry across pad and grass markers.
  const markerPositions = [];
  const laneRadius = 22;
  const ringCount = 12;
  for (let i = 0; i < ringCount; i++) {
    const angle = (i / ringCount) * Math.PI * 2;
    markerPositions.push([Math.cos(angle) * laneRadius, Math.sin(angle) * laneRadius, padHeight]);
  }
  // Lane markers near the pad edges and onto the surrounding grass.
  for (const z of [-54, -32, 32, 54]) {
    const y = Math.abs(z) <= padHalf ? padHeight : 0;
    markerPositions.push([-8, z, y]);
    markerPositions.push([8, z, y]);
  }
  for (const x of [-54, 54]) {
    markerPositions.push([x, -8, 0]);
    markerPositions.push([x, 8, 0]);
  }

  const coneGeo = new THREE.ConeGeometry(0.45, 1.1, 6);
  const coneMat = new THREE.MeshStandardMaterial({
    color: 0xf08c2b,
    roughness: 0.72,
    metalness: 0.05,
  });
  const cones = new THREE.InstancedMesh(coneGeo, coneMat, markerPositions.length);
  cones.castShadow = true;
  cones.receiveShadow = true;

  const dummy = new THREE.Object3D();
  markerPositions.forEach(([x, z, baseY], index) => {
    dummy.position.set(x, baseY + 0.55, z);
    dummy.updateMatrix();
    cones.setMatrixAt(index, dummy.matrix);
  });
  cones.instanceMatrix.needsUpdate = true;
  root.add(cones);

  function dispose() {
    grassGeo.dispose();
    grassMat.dispose();
    padGeo.dispose();
    padMat.dispose();
    borderGeo.dispose();
    borderMat.dispose();
    coneGeo.dispose();
    coneMat.dispose();
    grid.geometry.dispose();
    if (Array.isArray(grid.material)) {
      for (const mat of grid.material) mat.dispose();
    } else {
      grid.material.dispose();
    }
  }

  return {
    group: root,
    outerHalfExtent: outerSize / 2 - 6,
    padHalf,
    padHeight,
    dispose,
  };
}
