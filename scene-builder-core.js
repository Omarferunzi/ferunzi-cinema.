export async function loadModelAsset(assetId, assetsApi, parseBlob) {
  if (typeof assetId !== 'string' || !assetId) throw new TypeError('A local asset ID is required.');
  if (!assetsApi || typeof assetsApi.getFile !== 'function') {
    throw new Error('The existing local asset library is unavailable.');
  }
  if (typeof parseBlob !== 'function') throw new TypeError('A model parser is required.');

  const file = await assetsApi.getFile(assetId);
  if (!file?.blob) throw new Error(`The local model asset "${assetId}" is missing or unavailable.`);
  return parseBlob(file.blob, file.name || assetId);
}
