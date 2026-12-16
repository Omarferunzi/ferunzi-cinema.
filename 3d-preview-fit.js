import * as THREE from './vendor/three.module.js';

export function getModelBounds(object) {
  const bounds = new THREE.Box3().setFromObject(object);
  if (!Number.isFinite(bounds.min.x) || bounds.isEmpty()) return null;
  return bounds;
}

export function fitModelToPreview(object, { camera, controls, grid, floor }) {
  object.position.set(0, 0, 0);
  object.rotation.set(0, 0, 0);
  object.scale.set(1, 1, 1);
  object.updateMatrixWorld(true);

  const originalBounds = getModelBounds(object);
  if (!originalBounds) return null;

  const originalSize = originalBounds.getSize(new THREE.Vector3());
  const scale = 8 / Math.max(originalSize.x, originalSize.y, originalSize.z, 0.001);
  object.scale.setScalar(scale);
  object.updateMatrixWorld(true);

  const scaledBounds = getModelBounds(object);
  const center = scaledBounds.getCenter(new THREE.Vector3());
  object.position.sub(center);
  object.updateMatrixWorld(true);

  const bounds = getModelBounds(object);
  const size = bounds.getSize(new THREE.Vector3());
  const groundOffset = Math.max(size.y * 0.005, 0.03);
  grid.position.y = bounds.min.y - groundOffset;
  floor.position.y = grid.position.y - groundOffset * 0.25;

  const radius = size.length() / 2;
  const verticalFov = THREE.MathUtils.degToRad(camera.fov);
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * camera.aspect);
  const distance = radius / Math.sin(Math.min(verticalFov, horizontalFov) / 2) * 1.15;
  camera.position.copy(new THREE.Vector3(1, 0.72, 1).normalize().multiplyScalar(distance));
  camera.near = Math.max((distance - radius) * 0.1, 0.001);
  camera.far = Math.max(distance + radius * 10, 100);
  camera.updateProjectionMatrix();
  controls.target.set(0, 0, 0);
  controls.update();

  return bounds;
}
