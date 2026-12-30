import * as THREE from 'three';

/**
 * Creates a simple flat test ground with a reused grid and instanced reference cones
 * so movement speed, turning, and real-time shadows are clearly visible at low cost.
 */
export function createTestGround(size = 240) {
  const root = new THREE.Group();
  root.name = 'test-ground';

  const groundGeo = new THREE.PlaneGeometry(size, size);
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0x353f4d,
    roughness: 0.95,
    metalness: 0.0,
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.receiveShadow = true;
  groundMesh.castShadow = false;
  root.add(groundMesh);

  // Subtle spatial grid lifted slightly above y = 0 to prevent z-fighting.
  const grid = new THREE.GridHelper(size, 48, 0x5c708a, 0x435061);
  grid.position.y = 0.01;
  root.add(grid);

  // Single InstancedMesh reusing one low-poly cone geometry for shadow and speed reference.
  const markerPositions = [];
  const laneRadius = 22;
  const ringCount = 12;
  for (let i = 0; i < ringCount; i++) {
    const angle = (i / ringCount) * Math.PI * 2;
    markerPositions.push([Math.cos(angle) * laneRadius, Math.sin(angle) * laneRadius]);
  }
  for (let z = -60; z <= 60; z += 20) {
    if (z === 0) continue;
    markerPositions.push([-8, z]);
    markerPositions.push([8, z]);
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
  markerPositions.forEach(([x, z], index) => {
    dummy.position.set(x, 0.55, z);
    dummy.updateMatrix();
    cones.setMatrixAt(index, dummy.matrix);
  });
  cones.instanceMatrix.needsUpdate = true;
  root.add(cones);

  function dispose() {
    groundGeo.dispose();
    groundMat.dispose();
    coneGeo.dispose();
    coneMat.dispose();
    grid.geometry.dispose();
    if (Array.isArray(grid.material)) {
      for (const mat of grid.material) mat.dispose();
    } else {
      grid.material.dispose();
    }
  }

  return { group: root, halfExtent: size / 2 - 6, dispose };
}
