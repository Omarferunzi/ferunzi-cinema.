import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three.module.js';
import { fitModelToPreview } from '../3d-preview-fit.js';

function makePreviewState(aspect = 1) {
  const camera = new THREE.PerspectiveCamera(42, aspect, 0.01, 1000);
  const controls = {
    target: new THREE.Vector3(),
    update() {}
  };
  return {
    camera,
    controls,
    grid: new THREE.GridHelper(20, 20),
    floor: new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshBasicMaterial())
  };
}

function makeOffCenterModel(dimensions, position, scale, rotation) {
  const root = new THREE.Group();
  const source = new THREE.Group();
  source.position.copy(position);
  source.scale.copy(scale);
  source.rotation.copy(rotation);
  source.add(new THREE.Mesh(new THREE.BoxGeometry(...dimensions), new THREE.MeshBasicMaterial()));
  root.add(source);
  root.position.set(50, -20, 10);
  root.scale.setScalar(3);
  return root;
}

test('fits an off-center, transformed model and places both ground surfaces beneath it', () => {
  const model = makeOffCenterModel(
    [4, 2, 6],
    new THREE.Vector3(12, 4, -8),
    new THREE.Vector3(2, 0.5, 3),
    new THREE.Euler(0.2, 0.7, 0.1)
  );
  const state = makePreviewState(0.6);

  const bounds = fitModelToPreview(model, state);

  assert.ok(bounds);
  assert.ok(Math.abs(bounds.getCenter(new THREE.Vector3()).length()) < 1e-8);
  assert.ok(Math.max(...bounds.getSize(new THREE.Vector3()).toArray()) <= 8.000001);
  assert.ok(state.grid.position.y < bounds.min.y);
  assert.ok(state.floor.position.y < state.grid.position.y);
  assert.deepEqual(state.controls.target.toArray(), [0, 0, 0]);

  const radius = bounds.getSize(new THREE.Vector3()).length() / 2;
  const limitingFov = Math.min(
    THREE.MathUtils.degToRad(state.camera.fov),
    2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(state.camera.fov) / 2) * state.camera.aspect)
  );
  assert.ok(state.camera.position.length() * Math.sin(limitingFov / 2) >= radius * 1.15 - 1e-8);
});

test('refitting does not compound scaling or shift a tall model', () => {
  const model = makeOffCenterModel(
    [1, 12, 1],
    new THREE.Vector3(-3, 40, 2),
    new THREE.Vector3(0.5, 2, 0.5),
    new THREE.Euler(0, 0, 0)
  );
  const state = makePreviewState();

  const firstBounds = fitModelToPreview(model, state);
  const firstSize = firstBounds.getSize(new THREE.Vector3()).toArray();
  const secondBounds = fitModelToPreview(model, state);
  const secondSize = secondBounds.getSize(new THREE.Vector3()).toArray();

  secondSize.forEach((value, index) => assert.ok(Math.abs(value - firstSize[index]) < 1e-8));
  assert.ok(Math.abs(secondBounds.getCenter(new THREE.Vector3()).length()) < 1e-8);
  assert.ok(state.grid.position.y < secondBounds.min.y);
});
