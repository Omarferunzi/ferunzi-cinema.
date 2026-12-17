import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModelAsset } from '../scene-builder-core.js';

test('scene model loading retrieves only the referenced existing asset file', async () => {
  const calls = [];
  const blob = new Blob(['glb-data'], { type: 'model/gltf-binary' });
  const loaded = await loadModelAsset('existing-asset-id', {
    async getFile(id) {
      calls.push(['getFile', id]);
      return { name: 'set.glb', blob };
    }
  }, async (receivedBlob, name) => {
    calls.push(['parse', name]);
    assert.equal(receivedBlob, blob);
    return { scene: 'loaded' };
  });

  assert.deepEqual(loaded, { scene: 'loaded' });
  assert.deepEqual(calls, [['getFile', 'existing-asset-id'], ['parse', 'set.glb']]);
});

test('missing local assets fail explicitly instead of dropping the scene reference', async () => {
  await assert.rejects(
    loadModelAsset('deleted-asset-id', { async getFile() { return null; } }, async () => null),
    /missing or unavailable/
  );
});
