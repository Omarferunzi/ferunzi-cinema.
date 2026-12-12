import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { OrbitControls } from './vendor/OrbitControls.js';

(() => {
  'use strict';

  const state = {
    renderer: null,
    scene: null,
    camera: null,
    controls: null,
    model: null,
    grid: null,
    hemi: null,
    key: null,
    fill: null,
    resizeObserver: null,
    assets: [],
    objectUrl: '',
    animationFrame: 0,
    modelBounds: null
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
    state.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    state.renderer.outputColorSpace = THREE.SRGBColorSpace;
    state.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    state.renderer.toneMappingExposure = 1;
    state.renderer.shadowMap.enabled = true;
    state.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    state.scene = new THREE.Scene();
    state.scene.background = new THREE.Color(0x101827);
    state.camera = new THREE.PerspectiveCamera(42, 1, 0.01, 1000);
    state.camera.position.set(8, 6, 10);

    state.controls = new OrbitControls(state.camera, canvas);
    state.controls.enableDamping = true;
    state.controls.dampingFactor = 0.08;
    state.controls.enablePan = true;
    state.controls.screenSpacePanning = true;
    state.controls.touches.ONE = THREE.TOUCH.ROTATE;
    state.controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;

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

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(20, 20),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9, metalness: 0 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = true;
    floor.name = 'Ferunzi preview floor';
    state.scene.add(floor);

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
    if (state.controls) state.controls.update();
    if (state.renderer && state.scene && state.camera) state.renderer.render(state.scene, state.camera);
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

  function getModelBounds(object) {
    const bounds = new THREE.Box3().setFromObject(object);
    if (!Number.isFinite(bounds.min.x) || bounds.isEmpty()) return null;
    return bounds;
  }

  function fitCameraToObject(object) {
    const bounds = getModelBounds(object);
    if (!bounds) return;
    state.modelBounds = bounds;
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const maxSize = Math.max(size.x, size.y, size.z, 0.001);
    const scale = 8 / maxSize;
    object.scale.multiplyScalar(scale);

    const scaledBounds = new THREE.Box3().setFromObject(object);
    const scaledCenter = scaledBounds.getCenter(new THREE.Vector3());
    const scaledSize = scaledBounds.getSize(new THREE.Vector3());
    object.position.sub(scaledCenter);
    const centeredBounds = new THREE.Box3().setFromObject(object);
    state.grid.position.y = centeredBounds.min.y - 0.03;

    const radius = Math.max(scaledSize.x, scaledSize.y, scaledSize.z) * 0.75 + 2;
    state.camera.position.set(radius, radius * 0.72, radius);
    state.controls.target.set(0, scaledSize.y * 0.25, 0);
    state.controls.update();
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
      if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
      state.objectUrl = URL.createObjectURL(file.blob);
      const loader = new GLTFLoader();
      const result = await loader.loadAsync(state.objectUrl);

      if (state.model) {
        state.scene.remove(state.model);
        disposeObject(state.model);
      }
      state.model = result.scene || result.scenes?.[0];
      if (!state.model) throw new Error('The file did not contain a renderable scene.');
      state.scene.add(state.model);
      state.model.traverse((node) => {
        if (node.isMesh) {
          node.castShadow = true;
          node.receiveShadow = true;
        }
      });
      fitCameraToObject(state.model);
      setStatus(`Loaded ${asset.name}. Drag to orbit; pinch or scroll to zoom.`);
    } catch (error) {
      console.error(error);
      setStatus(`Could not load ${asset.name}. The file may be a glTF with external resources or an unsupported model.`, true);
    }
  }

  function setCameraPreset(preset) {
    if (!state.camera || !state.controls) return;
    const target = state.controls.target.clone();
    const distance = Math.max(state.camera.position.distanceTo(target), 8);
    if (preset === 'front') state.camera.position.set(target.x, target.y, target.z + distance);
    else if (preset === 'side') state.camera.position.set(target.x + distance, target.y, target.z);
    else if (preset === 'top') state.camera.position.set(target.x, target.y + distance, target.z + 0.01);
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
    document.querySelectorAll('[data-camera-preset]').forEach((button) => {
      button.addEventListener('click', () => setCameraPreset(button.dataset.cameraPreset));
    });
    $('fc3dLighting')?.addEventListener('change', (event) => setLighting(event.target.value));
    window.addEventListener('ferunzi:view-changed', (event) => {
      if (event.detail?.name === '3d') {
        refreshAssets();
        requestAnimationFrame(resizeRenderer);
      }
    });
  }

  function boot() {
    if (!$('fc3dCanvas')) return;
    bindEvents();
    refreshAssets();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
