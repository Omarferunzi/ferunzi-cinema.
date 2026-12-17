import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSceneDocument,
  deserializeSceneDocument,
  addSceneNode,
  deleteSceneSubtree,
  duplicateSceneSubtree,
  moveSceneNode,
  normalizeSceneCollection,
  normalizeSceneDocument,
  setSceneNodeVisibility,
  setSceneNodeTransform,
  stepSceneNodeTransform,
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
  scene.camera.fov = 58;

  const restored = deserializeSceneDocument(serializeSceneDocument(scene));
  assert.equal(restored.id, 'scene-1');
  assert.equal(restored.shotId, 'shot-7');
  assert.equal(restored.nodes[0].id, 'node-1');
  assert.equal(restored.nodes[0].assetId, 'asset-2');
  assert.equal(restored.nodes[0].visible, false);
  assert.deepEqual(restored.camera.position, [4, 5, 6]);
  assert.equal(restored.camera.fov, 58);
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

test('scene hierarchy operations preserve asset references and update only node metadata', () => {
  const scene = createSceneDocument({ id: 'scene-ops' });
  addSceneNode(scene, {
    id: 'group', type: 'group', name: 'Set', parentId: null, assetId: null,
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true, order: 0
  });
  addSceneNode(scene, {
    id: 'model', type: 'model', name: 'Chair', parentId: 'group', assetId: 'asset-chair',
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true, order: 0
  });
  addSceneNode(scene, {
    id: 'second-model', type: 'model', name: 'Lamp', parentId: 'group', assetId: 'asset-lamp',
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true, order: 1
  });

  const duplicateIds = ['group-copy', 'model-copy', 'second-model-copy'];
  let nextId = 0;
  const duplicate = duplicateSceneSubtree(scene, 'group', () => duplicateIds[nextId++]);
  assert.equal(duplicate.length, 3);
  assert.equal(duplicate[1].assetId, 'asset-chair');
  assert.equal(duplicate[1].parentId, 'group-copy');
  assert.equal(moveSceneNode(scene, 'second-model', -1), true);
  assert.equal(scene.nodes.find((node) => node.id === 'second-model').order, 0);
  assert.equal(setSceneNodeVisibility(scene, 'model', false), true);
  assert.equal(scene.nodes.find((node) => node.id === 'model').visible, false);

  const removed = deleteSceneSubtree(scene, 'group');
  assert.deepEqual(new Set(removed.map((node) => node.id)), new Set(['group', 'model', 'second-model']));
  assert.ok(scene.nodes.some((node) => node.id === 'group-copy'));
});

test('touch transform steps and direct values update stable node transforms safely', () => {
  const scene = createSceneDocument({ id: 'scene-transform' });
  addSceneNode(scene, {
    id: 'node', type: 'group', name: 'Subject', parentId: null, assetId: null,
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true, order: 0
  });

  assert.equal(stepSceneNodeTransform(scene, 'node', 'position', 'x', 1), true);
  assert.equal(stepSceneNodeTransform(scene, 'node', 'rotation', 'y', -1), true);
  assert.equal(stepSceneNodeTransform(scene, 'node', 'scale', 'z', -1), true);
  assert.deepEqual(scene.nodes[0].position, [0.25, 0, 0]);
  assert.ok(Math.abs(scene.nodes[0].rotation[1] + Math.PI / 12) < 1e-10);
  assert.equal(scene.nodes[0].scale[2], 0.9);
  assert.equal(setSceneNodeTransform(scene, 'node', 'position', 'z', 3.5), true);
  assert.equal(setSceneNodeTransform(scene, 'node', 'scale', 'x', 0), false);
  assert.equal(setSceneNodeTransform(scene, 'node', 'position', 'x', Infinity), false);
  assert.equal(scene.nodes[0].position[2], 3.5);
  assert.equal(scene.nodes[0].scale[0], 1);
});
