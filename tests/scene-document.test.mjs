import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSceneDocument,
  deserializeSceneDocument,
  normalizeSceneCollection,
  normalizeSceneDocument,
  serializeSceneDocument,
  validateSceneDocument
} from '../scene-document.js';

test('legacy workspace data normalizes without adding scenes or losing existing scene references', () => {
  assert.deepEqual(normalizeSceneCollection(undefined), []);

  const scene = normalizeSceneDocument({
    id: 'scene-1',
    title: 'Kitchen',
    nodes: [{ id: 'node-1', assetId: 'deleted-asset-id' }]
  });

  assert.equal(scene.id, 'scene-1');
  assert.equal(scene.nodes[0].assetId, 'deleted-asset-id');
  assert.equal(scene.nodes[0].visible, true);
  assert.deepEqual(scene.nodes[0].position, [0, 0, 0]);
});

test('scene documents serialize and restore stable scene, node, asset and shot IDs', () => {
  const scene = createSceneDocument({ id: 'scene-1', title: 'Kitchen' });
  scene.shotId = 'shot-7';
  scene.nodes.push({
    id: 'node-1',
    type: 'model',
    name: 'Table',
    assetId: 'asset-2',
    parentId: null,
    position: [1, 2, 3],
    rotation: [0, 0.5, 0],
    scale: [1, 2, 1],
    visible: false,
    order: 0
  });
  scene.camera.position = [4, 5, 6];
  scene.camera.target = [0, 1, 0];

  const restored = deserializeSceneDocument(serializeSceneDocument(scene));
  assert.equal(restored.id, 'scene-1');
  assert.equal(restored.shotId, 'shot-7');
  assert.equal(restored.nodes[0].id, 'node-1');
  assert.equal(restored.nodes[0].assetId, 'asset-2');
  assert.equal(restored.nodes[0].visible, false);
  assert.deepEqual(restored.camera.position, [4, 5, 6]);
});

test('scene validation rejects duplicate IDs, missing parents, cycles and invalid transforms', () => {
  const scene = createSceneDocument({ id: 'scene-1' });
  scene.nodes = [
    { id: 'a', type: 'group', parentId: 'b', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    { id: 'a', type: 'group', parentId: 'a', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    { id: 'b', type: 'model', assetId: '', parentId: 'missing', position: [0, NaN, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
  ];

  const result = validateSceneDocument(scene);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('Duplicate node ID')));
  assert.ok(result.errors.some((error) => error.includes('missing parent')));
  assert.ok(result.errors.some((error) => error.includes('cycle')));
  assert.ok(result.errors.some((error) => error.includes('invalid position')));
  assert.ok(result.errors.some((error) => error.includes('needs an asset ID')));
  assert.throws(() => serializeSceneDocument(scene), /Invalid scene document/);
});
