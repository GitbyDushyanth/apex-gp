import * as THREE from 'three';

/**
 * Builds an original low-poly open-wheel car facing -Z with tires resting on y = 0.
 * Reuses shared geometries and materials across symmetric and repeated components.
 */
export function createOpenWheelCar() {
  const root = new THREE.Group();
  root.name = 'apex-car';

  const geometries = new Set();
  const materials = new Set();

  function trackGeo(geometry) {
    geometries.add(geometry);
    return geometry;
  }

  function trackMat(material) {
    materials.add(material);
    return material;
  }

  function addPart(parent, geometry, material, pos, rot, scale, castShadow = true, receiveShadow = true) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(pos[0], pos[1], pos[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    if (scale) mesh.scale.set(scale[0], scale[1], scale[2]);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    parent.add(mesh);
    return mesh;
  }

  // Original Apex GP palette matching the inline favicon.
  const bodyPaintMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe94560, roughness: 0.42, metalness: 0.16 }),
  );
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdce8f8, roughness: 0.48, metalness: 0.12 }),
  );
  const carbonMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x202733, roughness: 0.78, metalness: 0.2 }),
  );
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x191d23, roughness: 0.94, metalness: 0.0 }),
  );
  const rimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x9aa6b5, roughness: 0.35, metalness: 0.65 }),
  );
  const visorMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x101824, roughness: 0.2, metalness: 0.55 }),
  );

  // Unit box geometry reused for chassis, wings, floor, sidepods, endplates, and suspension arms.
  const boxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const noseGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.26, 1.55, 4));
  const helmetGeo = trackGeo(new THREE.IcosahedronGeometry(0.17, 1));
  const airboxGeo = trackGeo(new THREE.ConeGeometry(0.22, 0.42, 4));
  const haloGeo = trackGeo(new THREE.TorusGeometry(0.26, 0.028, 6, 12, Math.PI));

  // Shared wheel geometries (scaled per axle for wider/taller rear tires).
  const tireGeo = trackGeo(new THREE.CylinderGeometry(1, 1, 1, 14));
  const rimGeo = trackGeo(new THREE.CylinderGeometry(0.58, 0.58, 1.03, 10));
  const hubGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.18, 1.08, 8));

  // Chassis floor and diffuser.
  addPart(root, boxGeo, carbonMat, [0, 0.17, 0.1], null, [1.34, 0.06, 3.0]);
  addPart(root, boxGeo, carbonMat, [0, 0.2, 1.72], [-0.22, 0, 0], [0.9, 0.06, 0.46]);

  // Main monocoque tub.
  addPart(root, boxGeo, bodyPaintMat, [0, 0.38, -0.05], null, [0.58, 0.34, 2.0]);
  addPart(root, boxGeo, accentMat, [0, 0.56, -0.62], [0.08, 0, 0], [0.4, 0.06, 0.9]);

  // Tapered front nose cone rotated onto -Z forward axis.
  addPart(root, noseGeo, bodyPaintMat, [0, 0.34, -1.62], [-Math.PI / 2 - 0.08, Math.PI / 4, 0]);
  addPart(root, boxGeo, accentMat, [0, 0.27, -2.26], null, [0.24, 0.1, 0.28]);

  // Symmetric sidepods (shared boxGeo).
  for (const side of [-1, 1]) {
    addPart(root, boxGeo, bodyPaintMat, [side * 0.48, 0.35, 0.38], null, [0.38, 0.28, 1.38]);
    addPart(root, boxGeo, carbonMat, [side * 0.48, 0.34, -0.34], null, [0.34, 0.22, 0.1]);
    addPart(root, boxGeo, accentMat, [side * 0.48, 0.5, 0.32], null, [0.34, 0.03, 1.0]);
  }

  // Engine cover, intake airbox (open forward toward -Z), and slim dorsal fin.
  addPart(root, boxGeo, bodyPaintMat, [0, 0.58, 0.85], [-0.14, 0, 0], [0.42, 0.34, 1.1]);
  addPart(root, airboxGeo, carbonMat, [0, 0.82, 0.48], [Math.PI / 2 - 0.1, Math.PI / 4, 0]);
  addPart(root, boxGeo, accentMat, [0, 0.78, 1.12], [-0.08, 0, 0], [0.05, 0.32, 0.86]);

  // Cockpit opening, driver helmet, visor, and safety halo (arc curving forward toward -Z).
  addPart(root, boxGeo, carbonMat, [0, 0.52, -0.02], null, [0.4, 0.1, 0.76]);
  addPart(root, helmetGeo, accentMat, [0, 0.68, 0.12]);
  addPart(root, boxGeo, visorMat, [0, 0.7, -0.02], [-0.1, 0, 0], [0.22, 0.08, 0.1]);
  addPart(root, haloGeo, carbonMat, [0, 0.74, -0.04], [-Math.PI / 2 + 0.14, 0, 0]);
  addPart(root, boxGeo, carbonMat, [0, 0.64, -0.3], [0.38, 0, 0], [0.045, 0.22, 0.045]);

  // Front wing assembly with shared endplates and pylons.
  addPart(root, boxGeo, accentMat, [0, 0.14, -2.26], [0.06, 0, 0], [1.84, 0.04, 0.34]);
  addPart(root, boxGeo, bodyPaintMat, [0, 0.2, -2.18], [0.24, 0, 0], [1.72, 0.03, 0.18]);
  for (const side of [-1, 1]) {
    addPart(root, boxGeo, bodyPaintMat, [side * 0.92, 0.24, -2.22], null, [0.04, 0.24, 0.42]);
    addPart(root, boxGeo, carbonMat, [side * 0.16, 0.22, -2.18], null, [0.04, 0.14, 0.18]);
  }

  // Rear wing assembly with shared endplates and pylons.
  addPart(root, boxGeo, carbonMat, [0, 0.88, 1.98], [0.1, 0, 0], [1.24, 0.05, 0.34]);
  addPart(root, boxGeo, bodyPaintMat, [0, 1.0, 2.08], [0.28, 0, 0], [1.24, 0.04, 0.22]);
  for (const side of [-1, 1]) {
    addPart(root, boxGeo, accentMat, [side * 0.62, 0.88, 1.96], null, [0.04, 0.44, 0.46]);
    addPart(root, boxGeo, carbonMat, [side * 0.18, 0.58, 1.78], [0.35, 0, 0], [0.05, 0.68, 0.14]);
  }

  // Suspension arms (shared boxGeo reused across all 8 upper/lower links).
  const suspensionLinks = [
    [-0.56, 0.38, -1.48, 0.08],
    [0.56, 0.38, -1.48, -0.08],
    [-0.56, 0.25, -1.48, -0.06],
    [0.56, 0.25, -1.48, 0.06],
    [-0.58, 0.42, 1.42, 0.1],
    [0.58, 0.42, 1.42, -0.1],
    [-0.58, 0.25, 1.42, -0.06],
    [0.58, 0.25, 1.42, 0.06],
  ];
  for (const [x, y, z, roll] of suspensionLinks) {
    addPart(root, boxGeo, carbonMat, [x, y, z], [0, 0, roll], [0.64, 0.032, 0.05]);
  }

  // Open wheels reusing tireGeo, rimGeo, and hubGeo.
  const frontPivots = [];
  const wheelSpinners = [];

  const wheelSpecs = [
    { x: -0.88, z: -1.48, radius: 0.34, width: 0.3, front: true },
    { x: 0.88, z: -1.48, radius: 0.34, width: 0.3, front: true },
    { x: -0.92, z: 1.42, radius: 0.36, width: 0.38, front: false },
    { x: 0.92, z: 1.42, radius: 0.36, width: 0.38, front: false },
  ];

  for (const spec of wheelSpecs) {
    const pivot = new THREE.Group();
    pivot.position.set(spec.x, spec.radius, spec.z);
    root.add(pivot);

    const spinner = new THREE.Group();
    pivot.add(spinner);

    // Cylinder axis is Y by default; rotate around Z so axle aligns with X.
    addPart(
      spinner,
      tireGeo,
      tireMat,
      [0, 0, 0],
      [0, 0, Math.PI / 2],
      [spec.radius, spec.width, spec.radius],
      true,
      true,
    );
    addPart(
      spinner,
      rimGeo,
      rimMat,
      [0, 0, 0],
      [0, 0, Math.PI / 2],
      [spec.radius, spec.width, spec.radius],
      false,
      true,
    );
    addPart(
      spinner,
      hubGeo,
      bodyPaintMat,
      [0, 0, 0],
      [0, 0, Math.PI / 2],
      [spec.radius, spec.width, spec.radius],
      false,
      false,
    );

    if (spec.front) {
      frontPivots.push(pivot);
    }
    wheelSpinners.push({ spinner, radius: spec.radius });
  }

  function updateVisuals(steerAngle, speed, dt) {
    for (const pivot of frontPivots) {
      pivot.rotation.y = steerAngle;
    }
    const distance = speed * dt;
    for (const wheel of wheelSpinners) {
      // Negative X rotation rolls the top of the wheel toward -Z (forward).
      wheel.spinner.rotation.x -= distance / wheel.radius;
    }
  }

  function resetVisuals() {
    for (const pivot of frontPivots) {
      pivot.rotation.y = 0;
    }
    for (const wheel of wheelSpinners) {
      wheel.spinner.rotation.x = 0;
    }
  }

  function dispose() {
    for (const geometry of geometries) {
      geometry.dispose();
    }
    for (const material of materials) {
      material.dispose();
    }
  }

  return { group: root, updateVisuals, resetVisuals, dispose };
}
