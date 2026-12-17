import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import { clone as cloneSkeleton } from './vendor/utils/SkeletonUtils.js';
import { fitModelToPreview } from './3d-preview-fit.js';
import {
  addSceneNode,
  createSceneDocument,
  deleteSceneSubtree,
  duplicateSceneSubtree,
  moveSceneNode as reorderSceneNode,
  setSceneNodeTransform,
  setSceneNodeVisibility,
  stepSceneNodeTransform
} from './scene-document.js';
import { loadModelAsset } from './scene-builder-core.js';

(() => {
  'use strict';

  const state = {
    renderer: null,
    scene: null,
    camera: null,
    controls: null,
    model: null,
    grid: null,
    floor: null,
    hemi: null,
    key: null,
    fill: null,
    resizeObserver: null,
    assets: [],
    sceneRoot: null,
    sceneNodes: new Map(),
    modelCache: new Map(),
    selectionHelper: null,
    sceneDocument: null,
    renderedSceneDocument: null,
    renderedSceneId: '',
    transformMode: 'position',
    selectedNodeId: '',
    productionScenes: null,
    sceneLoadToken: 0,
    cameraSaveTimer: 0,
    restoringCamera: false,
    animationFrame: 0
  };

  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);

  function setStatus(message, isError = false) {
    const status = $('fc3dStatus');
    if (!status) return;
    status.textContent = message;
    status.dataset.error = String(isError);
  }

  function disposeObject(object) {
    if (!object) return;
    object.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      if (Array.isArray(node.material)) node.material.forEach((material) => disposeMaterial(material));
      else if (node.material) disposeMaterial(node.material);
    });
  }

  function disposeMaterial(material) {
    for (const value of Object.values(material)) {
      if (value && typeof value === 'object' && value.isTexture) value.dispose();
    }
    material.dispose();
  }

  function initRenderer() {
    const canvas = $('fc3dCanvas');
    if (!canvas || state.renderer) return;
    try {
      state.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    } catch (error) {
      setStatus('3D preview requires WebGL, which is unavailable in this browser context.', true);
      console.warn(error);
      return;
    }
    state.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    state.renderer.outputColorSpace = THREE.SRGBColorSpace;
    state.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    state.renderer.toneMappingExposure = 1;
    state.renderer.shadowMap.enabled = true;
    state.renderer.shadowMap.type = THREE.PCFShadowMap;

    state.scene = new THREE.Scene();
    state.scene.background = new THREE.Color(0x101827);
    state.sceneRoot = new THREE.Group();
    state.sceneRoot.name = 'Ferunzi scene builder';
    state.sceneRoot.visible = false;
    state.scene.add(state.sceneRoot);
    state.camera = new THREE.PerspectiveCamera(42, 1, 0.01, 1000);
    state.camera.position.set(8, 6, 10);

    state.controls = new OrbitControls(state.camera, canvas);
    state.controls.enableDamping = true;
    state.controls.dampingFactor = 0.08;
    state.controls.enablePan = true;
    state.controls.screenSpacePanning = true;
    state.controls.touches.ONE = THREE.TOUCH.ROTATE;
    state.controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
    state.controls.addEventListener('change', scheduleSceneCameraSave);

    state.grid = new THREE.GridHelper(20, 20, 0x64748b, 0x334155);
    state.grid.position.y = -0.01;
    state.scene.add(state.grid);

    state.hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.25);
    state.scene.add(state.hemi);

    state.key = new THREE.DirectionalLight(0xfff7ed, 2.2);
    state.key.position.set(5, 8, 7);
    state.key.castShadow = true;
    state.scene.add(state.key);

    state.fill = new THREE.DirectionalLight(0x93c5fd, 0.8);
    state.fill.position.set(-7, 4, -5);
    state.scene.add(state.fill);

    state.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(20, 20),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9, metalness: 0 })
    );
    state.floor.rotation.x = -Math.PI / 2;
    state.floor.position.y = -0.02;
    state.floor.receiveShadow = true;
    state.floor.name = 'Ferunzi preview floor';
    state.scene.add(state.floor);

    resizeRenderer();
    state.resizeObserver = new ResizeObserver(resizeRenderer);
    state.resizeObserver.observe(canvas);
    window.addEventListener('resize', resizeRenderer, { passive: true });
    animate();
  }

  function resizeRenderer() {
    if (!state.renderer || !state.camera) return;
    const canvas = $('fc3dCanvas');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const width = Math.floor(rect.width);
    const height = Math.floor(rect.height);
    const pixelWidth = Math.floor(width * state.renderer.getPixelRatio());
    const pixelHeight = Math.floor(height * state.renderer.getPixelRatio());
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      state.renderer.setSize(width, height, false);
      state.camera.aspect = width / height;
      state.camera.updateProjectionMatrix();
    }
  }

  function animate() {
    state.animationFrame = requestAnimationFrame(animate);
    if (!$('3dView')?.classList.contains('active')) return;
    if (state.controls) state.controls.update();
    if (state.renderer && state.scene && state.camera) state.renderer.render(state.scene, state.camera);
  }

  function disposeStandaloneModel() {
    if (!state.model) return;
    state.scene.remove(state.model);
    disposeObject(state.model);
    state.model = null;
  }

  function captureSceneCamera() {
    if (!state.sceneDocument || !state.camera || !state.controls) return;
    state.sceneDocument.camera = {
      ...state.sceneDocument.camera,
      position: state.camera.position.toArray(),
      target: state.controls.target.toArray(),
      fov: state.camera.fov
    };
  }

  function scheduleSceneCameraSave() {
    if (state.restoringCamera || !state.sceneRoot?.visible || !state.sceneDocument) return;
    clearTimeout(state.cameraSaveTimer);
    state.cameraSaveTimer = setTimeout(() => {
      state.cameraSaveTimer = 0;
      if (saveSceneState()) setStatus('Scene composition saved on this device.');
    }, 350);
  }

  function flushSceneCameraSave() {
    if (!state.cameraSaveTimer) return;
    clearTimeout(state.cameraSaveTimer);
    state.cameraSaveTimer = 0;
    saveSceneState();
  }

  function applySceneCamera(sceneDocument) {
    if (!state.camera || !state.controls) return;
    state.restoringCamera = true;
    state.camera.position.fromArray(sceneDocument.camera.position);
    state.controls.target.fromArray(sceneDocument.camera.target);
    state.camera.fov = sceneDocument.camera.fov;
    state.camera.updateProjectionMatrix();
    state.controls.update();
    state.restoringCamera = false;
  }

  function fitCameraToScene() {
    const bounds = new THREE.Box3().setFromObject(state.sceneRoot);
    if (bounds.isEmpty()) return;
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const radius = Math.max(size.length() / 2, 0.1);
    const verticalFov = THREE.MathUtils.degToRad(state.camera.fov);
    const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * state.camera.aspect);
    const distance = radius / Math.sin(Math.min(verticalFov, horizontalFov) / 2) * 1.2;
    state.controls.target.copy(center);
    state.camera.position.copy(center.clone().add(new THREE.Vector3(1, 0.72, 1).normalize().multiplyScalar(distance)));
    state.camera.near = Math.max((distance - radius) * 0.1, 0.001);
    state.camera.far = Math.max(distance + radius * 10, 100);
    state.camera.updateProjectionMatrix();
    state.controls.update();
  }

  async function refreshAssets() {
    const select = $('fc3dModelSelect');
    const loadButton = $('fc3dLoad');
    const oldValue = select?.value || '';
    if (!select || !loadButton) return;
    if (!window.FerunziAssets || typeof window.FerunziAssets.list !== 'function') {
      select.innerHTML = '<option value="">Local asset library unavailable</option>';
      loadButton.disabled = true;
      return;
    }
    try {
      const allAssets = await window.FerunziAssets.list();
      state.assets = allAssets.filter((asset) => {
        const name = String(asset.name || '').toLowerCase();
        return asset.kind === '3d' || /\.(glb|gltf)$/i.test(name);
      });
      refreshSceneBuilder();
      if (!state.assets.length) {
        select.innerHTML = '<option value="">No GLB/glTF assets imported</option>';
        loadButton.disabled = true;
        setStatus('No GLB/glTF assets found in the existing asset library.');
        return;
      }
      select.innerHTML = state.assets.map((asset) => `<option value="${esc(asset.id)}">${esc(asset.name)}</option>`).join('');
      if (state.assets.some((asset) => asset.id === oldValue)) select.value = oldValue;
      loadButton.disabled = false;
      setStatus(`${state.assets.length} local 3D asset${state.assets.length === 1 ? '' : 's'} available.`);
    } catch (error) {
      console.warn(error);
      select.innerHTML = '<option value="">Could not read local assets</option>';
      loadButton.disabled = true;
      setStatus('Could not read the existing local asset library.', true);
    }
  }

  function fitCameraToObject(object) {
    fitModelToPreview(object, state);
  }

  async function loadSelectedModel() {
    const select = $('fc3dModelSelect');
    if (!select?.value) return;
    const asset = state.assets.find((item) => item.id === select.value);
    if (!asset) return;
    setStatus(`Loading ${asset.name}…`);
    initRenderer();
    if (!state.renderer) return;

    try {
      const file = await window.FerunziAssets.getFile(asset.id);
      if (!file?.blob) throw new Error('The selected asset blob could not be retrieved.');
      const objectUrl = URL.createObjectURL(file.blob);
      const loader = new GLTFLoader();
      let result;
      try {
        result = await loader.loadAsync(objectUrl);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }

      if (state.model) {
        state.scene.remove(state.model);
        disposeObject(state.model);
      }
      const loadedScene = result.scene || result.scenes?.[0];
      if (!loadedScene) throw new Error('The file did not contain a renderable scene.');
      if (state.renderedSceneDocument) {
        clearSceneObjects();
        state.renderedSceneDocument = null;
        state.renderedSceneId = '';
      }
      disposeStandaloneModel();
      state.model = new THREE.Group();
      state.model.add(loadedScene);
      state.scene.add(state.model);
      state.model.traverse((node) => {
        if (node.isMesh) {
          node.castShadow = true;
          node.receiveShadow = true;
        }
      });
      state.model.visible = true;
      if (state.sceneRoot) state.sceneRoot.visible = false;
      fitCameraToObject(state.model);
      setStatus(`Loaded ${asset.name}. Drag to orbit; pinch or scroll to zoom.`);
    } catch (error) {
      console.error(error);
      setStatus(`Could not load ${asset.name}. The file may be a glTF with external resources or an unsupported model.`, true);
    }
  }

  function findAsset(assetId) {
    return state.assets.find((asset) => asset.id === assetId);
  }

  async function getCachedModel(assetId) {
    let entry = state.modelCache.get(assetId);
    if (!entry) {
      entry = { refs: 0, pending: 0, scene: null, promise: null };
      entry.promise = loadModelAsset(assetId, window.FerunziAssets, async (blob) => {
        const url = URL.createObjectURL(blob);
        try {
          const result = await new GLTFLoader().loadAsync(url);
          const loadedScene = result.scene || result.scenes?.[0];
          if (!loadedScene) throw new Error('The file did not contain a renderable scene.');
          loadedScene.traverse((node) => {
            if (node.isMesh) {
              node.castShadow = false;
              node.receiveShadow = false;
            }
          });
          return loadedScene;
        } finally {
          URL.revokeObjectURL(url);
        }
      }).then((model) => {
        entry.scene = model;
        return model;
      }).catch((error) => {
        state.modelCache.delete(assetId);
        throw error;
      });
      state.modelCache.set(assetId, entry);
    }
    entry.pending++;
    try {
      await entry.promise;
    } catch (error) {
      entry.pending--;
      throw error;
    }
    return entry;
  }

  function disposeCachedModelIfUnused(assetId, entry) {
    if (entry.refs === 0 && entry.pending === 0 && entry.scene) {
      disposeObject(entry.scene);
      state.modelCache.delete(assetId);
    }
  }

  function releaseModelReference(assetId) {
    const entry = state.modelCache.get(assetId);
    if (!entry) return;
    entry.refs = Math.max(0, entry.refs - 1);
    disposeCachedModelIfUnused(assetId, entry);
  }

  function clearSceneObjects() {
    for (const [nodeId, object] of state.sceneNodes) {
      const node = state.renderedSceneDocument?.nodes.find((item) => item.id === nodeId);
      if (node?.type === 'model') releaseModelReference(node.assetId);
      state.sceneRoot.remove(object);
    }
    state.sceneNodes.clear();
    for (const child of [...state.sceneRoot.children]) state.sceneRoot.remove(child);
  }

  async function renderSceneDocument(sceneDocument) {
    if (state.cameraSaveTimer && sceneDocument?.id !== state.sceneDocument?.id) flushSceneCameraSave();
    if (!sceneDocument) {
      state.sceneLoadToken++;
      if (state.sceneRoot) {
        clearSceneObjects();
        state.sceneRoot.visible = false;
      }
      state.renderedSceneDocument = null;
      state.renderedSceneId = '';
      state.sceneDocument = null;
      state.selectedNodeId = '';
      if (state.model) state.model.visible = true;
      renderSceneBuilder();
      return;
    }
    if (!$('3dView')?.classList.contains('active')) {
      state.sceneDocument = sceneDocument;
      renderSceneBuilder();
      return;
    }
    initRenderer();
    if (!state.sceneRoot) return;
    const token = ++state.sceneLoadToken;
    disposeStandaloneModel();
    clearSceneObjects();
    state.sceneDocument = sceneDocument;
    state.renderedSceneDocument = sceneDocument;
    state.renderedSceneId = sceneDocument.id;
    state.selectedNodeId = '';
    if (!sceneDocument) {
      state.sceneRoot.visible = false;
      if (state.model) state.model.visible = true;
      renderSceneBuilder();
      return;
    }

    state.sceneRoot.visible = true;
    applySceneCamera(sceneDocument);
    for (const node of sceneDocument.nodes) {
      const object = new THREE.Group();
      object.name = node.name;
      object.position.fromArray(node.position);
      object.rotation.set(...node.rotation);
      object.scale.fromArray(node.scale);
      object.visible = node.visible;
      object.userData.sceneNodeId = node.id;
      state.sceneNodes.set(node.id, object);
    }
    for (const node of sceneDocument.nodes) {
      const object = state.sceneNodes.get(node.id);
      const parent = node.parentId ? state.sceneNodes.get(node.parentId) : null;
      (parent || state.sceneRoot).add(object);
    }

    let loaded = 0;
    let unresolved = 0;
    for (const node of sceneDocument.nodes) {
      if (token !== state.sceneLoadToken) return;
      if (node.type !== 'model') continue;
      const object = state.sceneNodes.get(node.id);
      if (!findAsset(node.assetId)) {
        unresolved++;
        continue;
      }
      try {
        const entry = await getCachedModel(node.assetId);
        if (token !== state.sceneLoadToken) {
          entry.pending--;
          disposeCachedModelIfUnused(node.assetId, entry);
          return;
        }
        entry.pending--;
        entry.refs++;
        object.add(cloneSkeleton(entry.scene));
        loaded++;
      } catch (error) {
        console.warn(`Could not load scene model ${node.name}.`, error);
        unresolved++;
      }
    }
    if (token !== state.sceneLoadToken) return;
    renderSceneBuilder();
    setStatus(
      `${loaded} scene model${loaded === 1 ? '' : 's'} loaded${unresolved ? `; ${unresolved} unresolved model reference${unresolved === 1 ? '' : 's'}` : ''}.`,
      unresolved > 0
    );
  }

  function renderSceneBuilder() {
    const sceneSelect = $('fcSceneSelect');
    const assetSelect = $('fcSceneAssetSelect');
    const shotSelect = $('fcSceneShotSelect');
    const fovInput = $('fcSceneFov');
    const hierarchy = $('fcSceneHierarchy');
    const api = state.productionScenes;
    if (!sceneSelect || !assetSelect || !shotSelect || !hierarchy) return;

    $('fcSceneProjectLabel').textContent = api?.getProjectName?.() || 'Film Workspace';
    const scenes = api ? api.listScenes() : [];
    const shots = api ? api.listShots() : [];
    const sceneId = state.sceneDocument?.id || '';
    sceneSelect.innerHTML = scenes.length
      ? scenes.map((scene) => `<option value="${esc(scene.id)}"${scene.id === sceneId ? ' selected' : ''}>${esc(scene.title)}</option>`).join('')
      : '<option value="">No scenes yet</option>';
    assetSelect.innerHTML = state.assets.length
      ? state.assets.map((asset) => `<option value="${esc(asset.id)}">${esc(asset.name)}</option>`).join('')
      : '<option value="">No GLB/glTF assets imported</option>';
    $('fcSceneAddModel').disabled = !sceneId || !state.assets.length;
    $('fcSceneAddGroup').disabled = !sceneId;
    fovInput.disabled = !sceneId;
    fovInput.value = String(state.sceneDocument?.camera.fov || 42);
    $('fcSceneFovValue').textContent = `${fovInput.value}°`;
    $('fcSceneShow').disabled = !sceneId;
    shotSelect.innerHTML = `<option value="">No shot linked</option>${shots.map((shot) => `<option value="${esc(shot.id)}"${shot.id === state.sceneDocument?.shotId ? ' selected' : ''}>${esc(shot.label || 'Untitled shot')}</option>`).join('')}`;
    if (!sceneId) {
      hierarchy.innerHTML = '<p class="fc-empty">Create a scene to begin.</p>';
      $('fcSceneProperties').innerHTML = '<p class="fc-help">Select a scene object to edit its properties.</p>';
      return;
    }
    hierarchy.innerHTML = renderSceneHierarchy(state.sceneDocument);
    renderSceneProperties();
  }

  function renderSceneHierarchy(scene) {
    if (!scene.nodes.length) return '<p class="fc-empty">This scene has no objects yet.</p>';
    const nodes = [...scene.nodes].sort((a, b) => a.order - b.order);
    const byParent = new Map();
    for (const node of nodes) {
      const parentId = scene.nodes.some((candidate) => candidate.id === node.parentId) ? node.parentId : '';
      if (!byParent.has(parentId)) byParent.set(parentId, []);
      byParent.get(parentId).push(node);
    }
    const visited = new Set();
    const rows = [];
    const visit = (node, depth) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      const siblings = byParent.get(node.parentId && byParent.has(node.parentId) ? node.parentId : '') || [];
      const index = siblings.findIndex((item) => item.id === node.id);
      const missing = node.type === 'model' && !findAsset(node.assetId);
      rows.push(`<div class="fc-scene-node${node.id === state.selectedNodeId ? ' selected' : ''}" role="treeitem" aria-level="${depth + 1}" aria-selected="${node.id === state.selectedNodeId}" style="margin-left:${Math.min(depth, 8) * 12}px">
        <button type="button" data-node-select="${esc(node.id)}" aria-label="Select ${esc(node.name)}">${esc(node.name)}${missing ? ' · missing asset' : ''}</button>
        <button type="button" data-node-visibility="${esc(node.id)}" aria-label="${node.visible ? 'Hide' : 'Show'} ${esc(node.name)}">${node.visible ? 'Hide' : 'Show'}</button>
        <button type="button" data-node-move="${esc(node.id)}" data-direction="-1" aria-label="Move ${esc(node.name)} up"${index <= 0 ? ' disabled' : ''}>↑</button>
        <button type="button" data-node-move="${esc(node.id)}" data-direction="1" aria-label="Move ${esc(node.name)} down"${index < 0 || index >= siblings.length - 1 ? ' disabled' : ''}>↓</button>
        <button type="button" data-node-duplicate="${esc(node.id)}" aria-label="Duplicate ${esc(node.name)}">+</button>
        <button type="button" data-node-delete="${esc(node.id)}" aria-label="Delete ${esc(node.name)}">×</button>
      </div>`);
      for (const child of byParent.get(node.id) || []) visit(child, depth + 1);
    };
    for (const node of byParent.get('') || []) visit(node, 0);
    for (const node of nodes) visit(node, 0);
    return rows.join('');
  }

  function renderSceneProperties() {
    const target = $('fcSceneProperties');
    const node = state.sceneDocument?.nodes.find((item) => item.id === state.selectedNodeId);
    if (!target) return;
    if (!node) {
      target.innerHTML = '<p class="fc-help">Select a scene object to edit its properties.</p>';
      return;
    }
    const asset = node.type === 'model' ? findAsset(node.assetId) : null;
    const axes = ['x', 'y', 'z'];
    const values = node[state.transformMode].map((value) => state.transformMode === 'rotation'
      ? (value * 180 / Math.PI).toFixed(1)
      : Number(value).toFixed(2));
    target.innerHTML = `<p><strong>${esc(node.type === 'group' ? 'Group' : 'Model')}</strong>${node.type === 'model' ? ` · ${esc(asset?.name || 'Missing asset')}` : ''}</p>
      <label class="fc-field">Name<input type="text" maxlength="120" data-node-name="${esc(node.id)}" value="${esc(node.name)}"></label>
      <div class="fc-transform-modes" role="group" aria-label="Transform mode">
        ${[['position', 'Move'], ['rotation', 'Rotate'], ['scale', 'Scale']].map(([mode, label]) => `<button type="button" data-transform-mode="${mode}" aria-pressed="${state.transformMode === mode}">${label}</button>`).join('')}
      </div>
      <div class="fc-transform-axis-controls">${axes.map((axis, index) => `<div class="fc-transform-axis">
        <strong>${axis.toUpperCase()}</strong>
        <button type="button" data-transform-step="${state.transformMode}" data-axis="${axis}" data-direction="-1" aria-label="Decrease ${axis} ${state.transformMode}">−</button>
        <input type="number" step="${state.transformMode === 'rotation' ? '1' : '0.1'}" inputmode="decimal" data-node-transform="${node.id}" data-transform="${state.transformMode}" data-axis="${axis}" value="${values[index]}" aria-label="${axis.toUpperCase()} ${state.transformMode}${state.transformMode === 'rotation' ? ' in degrees' : ''}">
        <button type="button" data-transform-step="${state.transformMode}" data-axis="${axis}" data-direction="1" aria-label="Increase ${axis} ${state.transformMode}">+</button>
      </div>`).join('')}</div>
      <p class="fc-help">${state.transformMode === 'position' ? 'Move: 0.25 scene units per tap.' : state.transformMode === 'rotation' ? 'Rotate: 15° per tap.' : 'Scale: 0.1 per tap; scaling stays positive.'} Drag the viewport to orbit; these controls remain usable on touchscreens.</p>
      ${node.type === 'model' && !asset ? `<p class="fc-help">Asset reference ${esc(node.assetId)} is unresolved. The scene keeps this reference; restore or re-import that asset to load it.</p>` : ''}`;
  }

  function saveSceneState() {
    if (!state.sceneDocument || !state.productionScenes) return false;
    captureSceneCamera();
    state.sceneDocument.updatedAt = new Date().toISOString();
    try {
      const saved = state.productionScenes.saveScene(state.sceneDocument);
      if (!saved) setStatus('Scene changes could not be saved.', true);
      return saved;
    } catch (error) {
      console.error('Scene save failed.', error);
      setStatus(error.message || 'Scene changes could not be saved.', true);
      return false;
    }
  }

  function addSceneGroup() {
    const scene = state.sceneDocument;
    if (!scene) return;
    const selected = scene.nodes.find((node) => node.id === state.selectedNodeId);
    const group = {
      id: crypto.randomUUID(), type: 'group', name: `Group ${scene.nodes.filter((node) => node.type === 'group').length + 1}`,
      assetId: null, parentId: selected?.parentId || null,
      position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true,
      order: selected?.order ?? scene.nodes.length
    };
    const object = new THREE.Group();
    object.name = group.name;
    state.sceneNodes.set(group.id, object);
    if (selected) {
      const selectedObject = state.sceneNodes.get(selected.id);
      selected.parentId = group.id;
      object.add(selectedObject);
      const parent = group.parentId ? state.sceneNodes.get(group.parentId) : null;
      (parent || state.sceneRoot).add(object);
    } else state.sceneRoot.add(object);
    scene.nodes.push(group);
    state.selectedNodeId = group.id;
    if (saveSceneState()) renderSceneBuilder();
  }

  async function duplicateSceneNode(nodeId) {
    const scene = state.sceneDocument;
    if (!scene) return;
    const source = scene.nodes.find((node) => node.id === nodeId);
    if (!source) return;
    const copies = duplicateSceneSubtree(scene, nodeId, () => crypto.randomUUID());
    if (!copies.length) return;
    if (!saveSceneState()) {
      const copyIds = new Set(copies.map((node) => node.id));
      scene.nodes = scene.nodes.filter((node) => !copyIds.has(node.id));
      return;
    }
    await renderSceneDocument(scene);
    state.selectedNodeId = copies[0].id;
    renderSceneBuilder();
  }

  function deleteSceneNode(nodeId) {
    const scene = state.sceneDocument;
    if (!scene) return;
    const removedNodes = deleteSceneSubtree(scene, nodeId);
    const removedIds = new Set(removedNodes.map((node) => node.id));
    for (const node of removedNodes) {
      const object = state.sceneNodes.get(node.id);
      if (node?.type === 'model') releaseModelReference(node.assetId);
      object?.parent?.remove(object);
      state.sceneNodes.delete(node.id);
    }
    if (removedIds.has(state.selectedNodeId)) state.selectedNodeId = '';
    if (saveSceneState()) renderSceneBuilder();
  }

  function moveSceneNode(nodeId, direction) {
    const scene = state.sceneDocument;
    if (!scene) return;
    if (!reorderSceneNode(scene, nodeId, direction)) return;
    if (saveSceneState()) renderSceneBuilder();
  }

  function onSceneHierarchyClick(event) {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.dataset.nodeSelect) {
      state.selectedNodeId = target.dataset.nodeSelect;
      renderSceneBuilder();
    } else if (target.dataset.nodeVisibility) {
      const node = state.sceneDocument?.nodes.find((item) => item.id === target.dataset.nodeVisibility);
      const object = state.sceneNodes.get(target.dataset.nodeVisibility);
      if (node && object) {
        setSceneNodeVisibility(state.sceneDocument, node.id, !node.visible);
        object.visible = node.visible;
        if (saveSceneState()) renderSceneBuilder();
      }
    } else if (target.dataset.nodeMove) {
      moveSceneNode(target.dataset.nodeMove, Number(target.dataset.direction));
    } else if (target.dataset.nodeDuplicate) {
      duplicateSceneNode(target.dataset.nodeDuplicate);
    } else if (target.dataset.nodeDelete) {
      deleteSceneNode(target.dataset.nodeDelete);
    }
  }

  function onScenePropertyChange(event) {
    if (event.target.id === 'fcSceneFov') {
      if (!state.sceneDocument || !state.camera) return;
      state.sceneDocument.camera.fov = Number(event.target.value);
      state.camera.fov = state.sceneDocument.camera.fov;
      state.camera.updateProjectionMatrix();
      $('fcSceneFovValue').textContent = `${event.target.value}°`;
      saveSceneState();
      return;
    }
    const nameInput = event.target.closest('[data-node-name]');
    if (nameInput) {
      const node = state.sceneDocument?.nodes.find((item) => item.id === nameInput.dataset.nodeName);
      const object = state.sceneNodes.get(nameInput.dataset.nodeName);
      if (!node || !object) return;
      node.name = nameInput.value.trim() || node.name;
      object.name = node.name;
      if (saveSceneState()) renderSceneBuilder();
      return;
    }

    const transformInput = event.target.closest('[data-node-transform]');
    if (!transformInput) return;
    const nodeId = transformInput.dataset.nodeTransform;
    const key = transformInput.dataset.transform;
    let value = Number(transformInput.value);
    if (key === 'rotation') value *= Math.PI / 180;
    if (!setSceneNodeTransform(state.sceneDocument, nodeId, key, transformInput.dataset.axis, value)) {
      setStatus('Enter a finite transform value; scale must be greater than zero.', true);
      renderSceneBuilder();
      return;
    }
    const node = state.sceneDocument.nodes.find((item) => item.id === nodeId);
    const object = state.sceneNodes.get(nodeId);
    if (object && node) {
      object.position.fromArray(node.position);
      object.rotation.set(...node.rotation);
      object.scale.fromArray(node.scale);
    }
    saveSceneState();
  }

  function onScenePropertiesClick(event) {
    const modeButton = event.target.closest('[data-transform-mode]');
    if (modeButton) {
      state.transformMode = modeButton.dataset.transformMode;
      renderSceneProperties();
      return;
    }
    const stepButton = event.target.closest('[data-transform-step]');
    if (!stepButton || !state.sceneDocument) return;
    const node = state.sceneDocument.nodes.find((item) => item.id === state.selectedNodeId);
    if (!node) return;
    stepSceneNodeTransform(state.sceneDocument, node.id, stepButton.dataset.transformStep, stepButton.dataset.axis, Number(stepButton.dataset.direction));
    const object = state.sceneNodes.get(node.id);
    if (object) {
      object.position.fromArray(node.position);
      object.rotation.set(...node.rotation);
      object.scale.fromArray(node.scale);
    }
    if (saveSceneState()) renderSceneBuilder();
  }

  function onViewportSelect(event) {
    if (!state.sceneRoot?.visible || !state.renderer || !state.camera) return;
    const rect = $('fc3dCanvas').getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, state.camera);
    const hit = raycaster.intersectObject(state.sceneRoot, true)[0];
    if (!hit) return;
    let object = hit.object;
    while (object && !object.userData.sceneNodeId) object = object.parent;
    if (!object) return;
    state.selectedNodeId = object.userData.sceneNodeId;
    renderSceneBuilder();
  }

  function refreshSceneBuilder() {
    if (!window.FerunziProductionScenes) return;
    state.productionScenes = window.FerunziProductionScenes;
    const scenes = state.productionScenes.listScenes();
    const currentId = state.sceneDocument?.id;
    const selected = scenes.find((scene) => scene.id === currentId) || scenes[0] || null;
    renderSceneBuilder();
    const viewActive = $('3dView')?.classList.contains('active');
    if (selected?.id !== state.renderedSceneId || (selected && viewActive && !state.sceneRoot?.visible)) renderSceneDocument(selected);
    else if (!selected && state.sceneDocument) renderSceneDocument(null);
  }

  function createScene() {
    if (!state.productionScenes) return setStatus('Open Film Workspace first to initialize local scene storage.', true);
    const scene = createSceneDocument({ title: `Scene ${state.productionScenes.listScenes().length + 1}` });
    if (!state.productionScenes.saveScene(scene)) return;
    renderSceneDocument(scene);
  }

  async function addSceneModel() {
    const assetId = $('fcSceneAssetSelect')?.value;
    if (!assetId || !state.productionScenes) return;
    const asset = findAsset(assetId);
    if (!asset) return setStatus('The selected model is no longer in the local asset library.', true);
    const scene = state.sceneDocument || createSceneDocument();
    addSceneNode(scene, {
      id: crypto.randomUUID(),
      type: 'model',
      name: asset.name,
      assetId: asset.id,
      parentId: null,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      visible: true,
      order: scene.nodes.length
    });
    scene.updatedAt = new Date().toISOString();
    if (!state.productionScenes.saveScene(scene)) return;
    await renderSceneDocument(scene);
  }

  function setCameraPreset(preset) {
    if (!state.camera || !state.controls) return;
    const target = state.controls.target.clone();
    const distance = Math.max(state.camera.position.distanceTo(target), 8);
    if (preset === 'front') state.camera.position.set(target.x, target.y, target.z + distance);
    else if (preset === 'side') state.camera.position.set(target.x + distance, target.y, target.z);
    else if (preset === 'top') state.camera.position.set(target.x, target.y + distance, target.z + 0.01);
    else if (state.sceneRoot?.visible && state.sceneDocument) fitCameraToScene();
    else if (state.model) fitCameraToObject(state.model);
    state.controls.update();
  }

  function setLighting(preset) {
    if (!state.hemi || !state.key || !state.fill) return;
    if (preset === 'day') {
      state.hemi.color.set(0xe0f2fe); state.hemi.groundColor.set(0x64748b); state.hemi.intensity = 1.6;
      state.key.color.set(0xffffff); state.key.intensity = 3;
      state.fill.color.set(0xfef3c7); state.fill.intensity = 0.7;
      state.renderer.toneMappingExposure = 1.05;
    } else if (preset === 'night') {
      state.hemi.color.set(0x818cf8); state.hemi.groundColor.set(0x111827); state.hemi.intensity = 0.55;
      state.key.color.set(0xa5b4fc); state.key.intensity = 1.4;
      state.fill.color.set(0x38bdf8); state.fill.intensity = 0.35;
      state.renderer.toneMappingExposure = 0.75;
    } else {
      state.hemi.color.set(0xdbeafe); state.hemi.groundColor.set(0x1e293b); state.hemi.intensity = 1.25;
      state.key.color.set(0xfff7ed); state.key.intensity = 2.2;
      state.fill.color.set(0x93c5fd); state.fill.intensity = 0.8;
      state.renderer.toneMappingExposure = 1;
    }
  }

  function bindEvents() {
    $('fc3dLoad')?.addEventListener('click', loadSelectedModel);
    $('fcSceneNew')?.addEventListener('click', createScene);
    $('fcSceneAddModel')?.addEventListener('click', addSceneModel);
    $('fcSceneAddGroup')?.addEventListener('click', addSceneGroup);
    $('fcSceneHierarchy')?.addEventListener('click', onSceneHierarchyClick);
    $('fcSceneProperties')?.addEventListener('change', onScenePropertyChange);
    $('fcSceneProperties')?.addEventListener('click', onScenePropertiesClick);
    $('fcSceneFov')?.addEventListener('change', onScenePropertyChange);
    $('fc3dCanvas')?.addEventListener('click', onViewportSelect);
    $('fcSceneSelect')?.addEventListener('change', (event) => {
      const selected = state.productionScenes?.listScenes().find((scene) => scene.id === event.target.value);
      renderSceneDocument(selected || null);
    });
    $('fcSceneShow')?.addEventListener('click', () => renderSceneDocument(state.sceneDocument));
    $('fcSceneShotSelect')?.addEventListener('change', (event) => {
      if (!state.sceneDocument) return;
      state.sceneDocument.shotId = event.target.value || null;
      if (saveSceneState()) renderSceneBuilder();
    });
    $('fcSceneFov')?.addEventListener('input', (event) => {
      $('fcSceneFovValue').textContent = `${event.target.value}°`;
      if (state.sceneDocument && state.camera) {
        state.camera.fov = Number(event.target.value);
        state.camera.updateProjectionMatrix();
      }
    });
    window.addEventListener('ferunzi:production-scenes-ready', refreshSceneBuilder);
    window.addEventListener('ferunzi:production-project-changing', flushSceneCameraSave);
    window.addEventListener('ferunzi:production-project-changed', () => {
      renderSceneDocument(null);
      state.selectedNodeId = '';
      refreshSceneBuilder();
    });
    window.addEventListener('ferunzi:assets-changed', async () => {
      await refreshAssets();
      if (state.sceneDocument) await renderSceneDocument(state.sceneDocument);
    });
    document.querySelectorAll('[data-camera-preset]').forEach((button) => {
      button.addEventListener('click', () => setCameraPreset(button.dataset.cameraPreset));
    });
    $('fc3dLighting')?.addEventListener('change', (event) => setLighting(event.target.value));
    window.addEventListener('ferunzi:view-changed', (event) => {
      if (event.detail?.name === '3d') {
        refreshAssets();
        refreshSceneBuilder();
        requestAnimationFrame(resizeRenderer);
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushSceneCameraSave();
    });
    window.addEventListener('pagehide', flushSceneCameraSave);
  }

  function boot() {
    if (!$('fc3dCanvas')) return;
    bindEvents();
    refreshAssets();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
