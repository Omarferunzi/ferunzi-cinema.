export const SCENE_SCHEMA_VERSION = 1;

const isRecord = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const makeId = () => globalThis.crypto?.randomUUID?.() || `fc-scene-${Date.now()}-${Math.random().toString(16).slice(2)}`;

function vector(value, fallback) {
  if (!Array.isArray(value)) return fallback.slice();
  return fallback.map((defaultValue, index) => finite(value[index], defaultValue));
}

export function createSceneDocument({ id = makeId(), title = 'Untitled scene' } = {}) {
  return {
    schemaVersion: SCENE_SCHEMA_VERSION,
    id: String(id),
    title: String(title),
    shotId: null,
    nodes: [],
    camera: {
      position: [8, 6, 10],
      target: [0, 0, 0],
      fov: 42
    },
    updatedAt: new Date().toISOString()
  };
}

export function normalizeSceneDocument(input) {
  const source = isRecord(input) ? input : {};
  const base = createSceneDocument({
    id: typeof source.id === 'string' && source.id ? source.id : makeId(),
    title: typeof source.title === 'string' ? source.title : 'Untitled scene'
  });
  const camera = isRecord(source.camera) ? source.camera : {};

  return {
    ...source,
    schemaVersion: SCENE_SCHEMA_VERSION,
    id: base.id,
    title: base.title,
    shotId: typeof source.shotId === 'string' && source.shotId ? source.shotId : null,
    nodes: Array.isArray(source.nodes) ? source.nodes.filter(isRecord).map((node, index) => ({
      ...node,
      id: typeof node.id === 'string' && node.id ? node.id : makeId(),
      type: node.type === 'group' ? 'group' : 'model',
      name: typeof node.name === 'string' && node.name ? node.name : `Object ${index + 1}`,
      assetId: typeof node.assetId === 'string' ? node.assetId : null,
      parentId: typeof node.parentId === 'string' && node.parentId ? node.parentId : null,
      position: vector(node.position, [0, 0, 0]),
      rotation: vector(node.rotation, [0, 0, 0]),
      scale: vector(node.scale, [1, 1, 1]),
      visible: node.visible !== false,
      order: Number.isInteger(node.order) ? node.order : index
    })) : [],
    camera: {
      ...camera,
      position: vector(camera.position, base.camera.position),
      target: vector(camera.target, base.camera.target),
      fov: finite(camera.fov, base.camera.fov)
    },
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : base.updatedAt
  };
}

export function normalizeSceneCollection(scenes) {
  return Array.isArray(scenes) ? scenes.map(normalizeSceneDocument) : [];
}

export function validateSceneDocument(scene) {
  const errors = [];
  if (!isRecord(scene)) return { valid: false, errors: ['Scene must be an object.'] };
  if (typeof scene.id !== 'string' || !scene.id) errors.push('Scene ID is required.');
  if (typeof scene.title !== 'string' || !scene.title.trim()) errors.push('Scene title is required.');
  if (!Array.isArray(scene.nodes)) errors.push('Scene nodes must be an array.');

  const nodes = Array.isArray(scene.nodes) ? scene.nodes : [];
  const ids = new Set();
  for (const [index, node] of nodes.entries()) {
    if (!isRecord(node)) {
      errors.push(`Node ${index + 1} must be an object.`);
      continue;
    }
    if (typeof node.id !== 'string' || !node.id) errors.push(`Node ${index + 1} needs an ID.`);
    else if (ids.has(node.id)) errors.push(`Duplicate node ID: ${node.id}.`);
    else ids.add(node.id);
    if (!['model', 'group'].includes(node.type)) errors.push(`Node ${node.id || index + 1} has an unsupported type.`);
    if (node.type === 'model' && (typeof node.assetId !== 'string' || !node.assetId)) {
      errors.push(`Model node ${node.id || index + 1} needs an asset ID.`);
    }
    for (const key of ['position', 'rotation', 'scale']) {
      if (!Array.isArray(node[key]) || node[key].length !== 3 || !node[key].every(Number.isFinite)) {
        errors.push(`Node ${node.id || index + 1} has an invalid ${key}.`);
      }
    }
  }

  for (const node of nodes) {
    if (!isRecord(node) || typeof node.parentId !== 'string' || !node.parentId) continue;
    if (node.parentId === node.id) errors.push(`Node ${node.id} cannot parent itself.`);
    else if (!ids.has(node.parentId)) errors.push(`Node ${node.id} refers to missing parent ${node.parentId}.`);
  }

  const byId = new Map(nodes.filter(isRecord).map((node) => [node.id, node]));
  for (const node of nodes) {
    if (!isRecord(node) || typeof node.id !== 'string') continue;
    const visited = new Set([node.id]);
    let parentId = node.parentId;
    while (typeof parentId === 'string' && parentId) {
      if (visited.has(parentId)) {
        errors.push(`Node hierarchy contains a cycle at ${parentId}.`);
        break;
      }
      visited.add(parentId);
      parentId = byId.get(parentId)?.parentId;
    }
  }

  if (!isRecord(scene.camera)) errors.push('Camera settings must be an object.');
  else {
    for (const key of ['position', 'target']) {
      if (!Array.isArray(scene.camera[key]) || scene.camera[key].length !== 3 || !scene.camera[key].every(Number.isFinite)) {
        errors.push(`Camera ${key} is invalid.`);
      }
    }
    if (!Number.isFinite(scene.camera.fov) || scene.camera.fov <= 0 || scene.camera.fov >= 180) {
      errors.push('Camera field of view must be between 0 and 180 degrees.');
    }
    if (Array.isArray(scene.camera.position) && Array.isArray(scene.camera.target) &&
      scene.camera.position.every(Number.isFinite) && scene.camera.target.every(Number.isFinite) &&
      scene.camera.position.every((value, index) => value === scene.camera.target[index])) {
      errors.push('Camera position and target must not be identical.');
    }
  }
  return { valid: errors.length === 0, errors };
}

export function serializeSceneDocument(scene) {
  const result = validateSceneDocument(scene);
  if (!result.valid) throw new TypeError(`Invalid scene document: ${result.errors.join(' ')}`);
  return JSON.stringify(normalizeSceneDocument(scene));
}

export function deserializeSceneDocument(serialized) {
  const parsed = JSON.parse(serialized);
  const result = validateSceneDocument(parsed);
  if (!result.valid) throw new TypeError(`Invalid scene document: ${result.errors.join(' ')}`);
  return normalizeSceneDocument(parsed);
}

export function addSceneNode(scene, node) {
  if (!isRecord(scene) || !Array.isArray(scene.nodes)) throw new TypeError('A normalized scene document is required.');
  if (!isRecord(node) || typeof node.id !== 'string' || scene.nodes.some((item) => item.id === node.id)) {
    throw new TypeError('A scene node with a unique ID is required.');
  }
  const normalized = normalizeSceneDocument({ ...createSceneDocument(), nodes: [node] }).nodes[0];
  scene.nodes.push(normalized);
  return normalized;
}

export function duplicateSceneSubtree(scene, nodeId, createId = makeId) {
  const source = scene.nodes.find((node) => node.id === nodeId);
  if (!source) return [];
  const descendants = [];
  const collect = (node, visited = new Set()) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    descendants.push(node);
    for (const child of scene.nodes.filter((item) => item.parentId === node.id)) collect(child, visited);
  };
  collect(source);
  const idMap = new Map(descendants.map((node) => [node.id, createId()]));
  const copies = descendants.map((node) => ({
    ...node,
    id: idMap.get(node.id),
    name: node === source ? `${node.name} copy` : node.name,
    parentId: node === source ? node.parentId : idMap.get(node.parentId),
    position: node === source ? [node.position[0] + 1, ...node.position.slice(1)] : [...node.position],
    rotation: [...node.rotation],
    scale: [...node.scale],
    order: node === source ? node.order + 1 : node.order
  }));
  scene.nodes.push(...copies);
  return copies;
}

export function deleteSceneSubtree(scene, nodeId) {
  const removedIds = new Set([nodeId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of scene.nodes) {
      if (node.parentId && removedIds.has(node.parentId) && !removedIds.has(node.id)) {
        removedIds.add(node.id);
        changed = true;
      }
    }
  }
  const removed = scene.nodes.filter((node) => removedIds.has(node.id));
  scene.nodes = scene.nodes.filter((node) => !removedIds.has(node.id));
  return removed;
}

export function moveSceneNode(scene, nodeId, direction) {
  const node = scene.nodes.find((item) => item.id === nodeId);
  if (!node || ![-1, 1].includes(direction)) return false;
  const siblings = scene.nodes.filter((item) => item.parentId === node.parentId).sort((a, b) => a.order - b.order);
  const index = siblings.findIndex((item) => item.id === nodeId);
  const other = siblings[index + direction];
  if (!other) return false;
  [node.order, other.order] = [other.order, node.order];
  return true;
}

export function setSceneNodeVisibility(scene, nodeId, visible) {
  const node = scene.nodes.find((item) => item.id === nodeId);
  if (!node) return false;
  node.visible = visible === true;
  return true;
}

export function setSceneNodeTransform(scene, nodeId, transform, axis, value) {
  const node = scene.nodes.find((item) => item.id === nodeId);
  const index = typeof axis === 'number' ? axis : ['x', 'y', 'z'].indexOf(axis);
  if (!node || !['position', 'rotation', 'scale'].includes(transform) || !Number.isInteger(index) || index < 0 || index > 2 || !Number.isFinite(value)) return false;
  if (transform === 'scale' && value <= 0) return false;
  node[transform][index] = value;
  return true;
}

export function stepSceneNodeTransform(scene, nodeId, transform, axis, direction) {
  const node = scene.nodes.find((item) => item.id === nodeId);
  const index = typeof axis === 'number' ? axis : ['x', 'y', 'z'].indexOf(axis);
  if (!node || !['position', 'rotation', 'scale'].includes(transform) || !Number.isInteger(index) || index < 0 || index > 2 || ![-1, 1].includes(direction)) return false;
  const step = transform === 'position' ? 0.25 : transform === 'rotation' ? Math.PI / 12 : 0.1;
  const next = node[transform][index] + step * direction;
  node[transform][index] = transform === 'scale' ? Math.max(0.01, next) : next;
  return true;
}
