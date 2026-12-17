/* Ferunzi Cinema: offline-first application logic. No remote dependencies. */
(() => {
  'use strict';

  const PROJECTS_KEY = 'ferunzi-cinema.projects.v1';
  const DB_NAME = 'ferunzi-cinema';
  const DB_VERSION = 1;
  const ASSET_STORE = 'assets';
  const BACKUP_VERSION = 1;
  const MAX_BACKUP_BYTES = 250 * 1024 * 1024;
  const $ = (id) => document.getElementById(id);
  const state = { projects: [], assets: [], db: null, toastTimer: 0, longPressTimer: 0, longPressFired: false };

  function showToast(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
  }

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB is unavailable in this browser.'));
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(ASSET_STORE)) {
          const store = db.createObjectStore(ASSET_STORE, { keyPath: 'id' });
          store.createIndex('name', 'name', { unique: false });
          store.createIndex('kind', 'kind', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open local asset storage.'));
      request.onblocked = () => reject(new Error('Asset database upgrade is blocked by another open tab. Close other app tabs and retry.'));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Asset database transaction failed.'));
      transaction.onabort = () => reject(transaction.error || new Error('Asset database transaction was cancelled.'));
    });
  }

  async function getAllAssets() {
    const tx = state.db.transaction(ASSET_STORE, 'readonly');
    const done = transactionDone(tx);
    const records = await new Promise((resolve, reject) => {
      const request = tx.objectStore(ASSET_STORE).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await done;
    return records;
  }

  async function getAssetMetadata() {
    const tx = state.db.transaction(ASSET_STORE, 'readonly');
    const done = transactionDone(tx);
    const records = await new Promise((resolve, reject) => {
      const metadata = [];
      const request = tx.objectStore(ASSET_STORE).openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { resolve(metadata); return; }
        const { blob, ...record } = cursor.value;
        metadata.push(record);
        cursor.continue();
      };
      request.onerror = () => reject(request.error || new Error('Could not list local asset metadata.'));
    });
    await done;
    return records;
  }

  async function getAssetFile(id) {
    const tx = state.db.transaction(ASSET_STORE, 'readonly');
    const done = transactionDone(tx);
    const record = await new Promise((resolve, reject) => {
      const request = tx.objectStore(ASSET_STORE).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error('Could not retrieve the local asset.'));
    });
    await done;
    return record ? { name: record.name, type: record.type, blob: record.blob } : null;
  }

  async function saveAsset(record) {
    const tx = state.db.transaction(ASSET_STORE, 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(ASSET_STORE).put(record);
    await done;
  }

  async function deleteAsset(id) {
    const tx = state.db.transaction(ASSET_STORE, 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(ASSET_STORE).delete(id);
    await done;
  }

  async function replaceAssets(records) {
    const tx = state.db.transaction(ASSET_STORE, 'readwrite');
    const done = transactionDone(tx);
    const store = tx.objectStore(ASSET_STORE);
    store.clear();
    for (const record of records) store.put(record);
    await done;
  }

  function loadProjects() {
    try {
      const raw = localStorage.getItem(PROJECTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isValidProject) : [];
    } catch (error) {
      console.warn('Project data could not be read.', error);
      showToast('Saved projects could not be read. Exported backups may still be available.');
      return [];
    }
  }

  function saveProjects(projects) {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects));
    state.projects = projects;
  }

  function isValidProject(project) {
    return Boolean(project && typeof project.id === 'string' && typeof project.title === 'string' &&
      ['film', 'series'].includes(project.type) && Number.isInteger(Number(project.duration)) &&
      Number(project.duration) > 0 && (project.type !== 'series' || Number.isInteger(Number(project.episodes)) && Number(project.episodes) > 0));
  }

  function getProjectErrors(project) {
    const errors = [];
    if (!project.title.trim()) errors.push('Enter a project title.');
    if (!Number.isInteger(project.duration) || project.duration < (project.type === 'film' ? 40 : 25)) {
      errors.push(project.type === 'film' ? 'Feature films must be at least 40 minutes.' : 'Series episodes must be at least 25 minutes.');
    }
    if (project.type === 'series' && (!Number.isInteger(project.episodes) || project.episodes < 6)) {
      errors.push('Series must have at least 6 episodes.');
    }
    if (!Number.isInteger(project.progress) || project.progress < 0 || project.progress > 100) errors.push('Progress must be between 0 and 100%.');
    return errors;
  }

  function renderProjects() {
    const query = $('projectSearch').value.trim().toLocaleLowerCase();
    const filtered = state.projects.filter(project => [project.title, project.director, project.type, project.status].join(' ').toLocaleLowerCase().includes(query));
    $('projectList').innerHTML = filtered.length ? filtered.map(project => `
      <article class="card">
        <h3>${escapeHTML(project.title)}</h3>
        <div class="card-meta">${project.type === 'film' ? `Feature film · ${project.duration} min` : `Series · ${project.episodes} episodes · ${project.duration} min/episode`}${project.director ? ` · ${escapeHTML(project.director)}` : ''}</div>
        <div class="progress" role="progressbar" aria-label="Production progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${project.progress}"><span style="width:${project.progress}%"></span></div>
        <div class="card-meta">${escapeHTML(project.status)} · ${project.progress}% complete</div>
        <div class="card-actions"><button type="button" data-edit-project="${escapeHTML(project.id)}">Edit / update</button><button type="button" data-delete-project="${escapeHTML(project.id)}">Delete</button></div>
      </article>`).join('') : '<p class="empty">No projects yet. Create a project to start your slate.</p>';
  }

  function classifyAsset(file) {
    const name = file.name.toLowerCase();
    const extension = name.includes('.') ? name.split('.').pop() : '';
    if (['glb', 'gltf', 'fbx', 'obj', 'usdz'].includes(extension)) return '3d';
    if (file.type.startsWith('image/')) return 'image';
    if (file.type.startsWith('audio/')) return 'audio';
    if (file.type.startsWith('video/')) return 'video';
    return 'document';
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function renderAssets() {
    const assetCard = asset => `<article class="card"><h3>${escapeHTML(asset.name)}</h3><div class="card-meta">${escapeHTML(asset.kind.toUpperCase())} · ${formatBytes(asset.size)} · Added ${new Date(asset.addedAt).toLocaleDateString()}</div><div class="card-actions"><button type="button" data-download-asset="${escapeHTML(asset.id)}">Save a copy</button><button type="button" data-delete-asset="${escapeHTML(asset.id)}">Remove</button></div></article>`;
    $('assetList').innerHTML = state.assets.length ? state.assets.map(assetCard).join('') : '<p class="empty">No assets yet. Import files stored on this device.</p>';
    const models = state.assets.filter(asset => asset.kind === '3d');
    $('3dAssetList').innerHTML = models.length ? models.map(assetCard).join('') : '<p class="empty">No 3D files catalogued. Import GLB/glTF or other supported model files in Assets.</p>';
  }

  async function refreshAssets() {
    state.assets = (await getAssetMetadata()).sort((a, b) => b.addedAt - a.addedAt);
    renderAssets();
    window.dispatchEvent(new CustomEvent('ferunzi:assets-changed'));
  }

  function updateProjectFormFields() {
    const series = $('projectType').value === 'series';
    $('episodesLabel').hidden = !series;
    $('projectEpisodes').required = series;
    $('projectDuration').min = series ? '25' : '40';
    $('durationLabel').firstChild.textContent = series ? 'Episode duration (minutes)' : 'Running time (minutes)';
  }

  function openProjectDialog(project = null) {
    $('projectForm').reset();
    $('projectId').value = project?.id || '';
    $('projectTitle').value = project?.title || '';
    $('projectType').value = project?.type || 'film';
    $('projectDuration').value = project?.duration ?? '';
    $('projectEpisodes').value = project?.episodes ?? '';
    $('projectDirector').value = project?.director || '';
    $('projectStatus').value = project?.status || 'Development';
    $('projectProgress').value = project?.progress ?? 0;
    $('projectDialogTitle').textContent = project ? 'Update project' : 'New project';
    updateProjectFormFields();
    $('projectDialog').showModal();
    $('projectTitle').focus();
  }

  function createProjectFromForm() {
    const existing = state.projects.find(project => project.id === $('projectId').value);
    const project = {
      id: existing?.id || crypto.randomUUID(),
      title: $('projectTitle').value.trim(), type: $('projectType').value,
      duration: Number($('projectDuration').value), episodes: Number($('projectEpisodes').value),
      director: $('projectDirector').value.trim(), status: $('projectStatus').value,
      progress: Number($('projectProgress').value), updatedAt: new Date().toISOString(),
      createdAt: existing?.createdAt || new Date().toISOString()
    };
    const errors = getProjectErrors(project);
    if (errors.length) {
      showToast(errors[0]);
      return false;
    }
    const projects = existing ? state.projects.map(item => item.id === existing.id ? project : item) : [...state.projects, project];
    try {
      saveProjects(projects);
      renderProjects();
      $('projectDialog').close();
      showToast(existing ? 'Project updated.' : 'Project created.');
      return true;
    } catch (error) {
      console.error(error);
      showToast('Could not save project. Check available browser storage.');
      return false;
    }
  }

  function bytesToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
    }
    return btoa(binary);
  }

  function base64ToBlob(encoded, mimeType) {
    if (typeof encoded !== 'string' || encoded.length > Math.ceil(MAX_BACKUP_BYTES * 4 / 3) + 8 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
      throw new Error('Backup contains invalid or excessively large asset data.');
    }
    const binary = atob(encoded);
    if (binary.length > MAX_BACKUP_BYTES) throw new Error('An asset exceeds the supported backup size.');
    const bytes = new Uint8Array(binary.length);
    for (let offset = 0; offset < binary.length; offset += 0x8000) {
      const end = Math.min(offset + 0x8000, binary.length);
      for (let i = offset; i < end; i++) bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
  }

  async function exportBackup() {
    try {
      const stored = await getAllAssets();
      let totalBytes = 0;
      const assets = [];
      for (const asset of stored) {
        totalBytes += asset.size;
        if (totalBytes > MAX_BACKUP_BYTES) throw new Error('Backup exceeds the 250 MB safety limit. Export assets in smaller batches or remove large files first.');
        assets.push({ id: asset.id, name: asset.name, type: asset.type, size: asset.size, kind: asset.kind, addedAt: asset.addedAt, data: bytesToBase64(await asset.blob.arrayBuffer()) });
      }
      const backup = { format: 'ferunzi-cinema-backup', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), projects: state.projects, assets };
      const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ferunzi-cinema-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`Backup exported (${assets.length} asset${assets.length === 1 ? '' : 's'}). Store it outside this browser.`);
    } catch (error) {
      console.error(error);
      showToast(error.message || 'Backup export failed.');
    }
  }

  async function restoreBackup(file) {
    if (file.size > MAX_BACKUP_BYTES * 1.4) throw new Error('Backup file is larger than the 350 MB import safety limit.');
    const backup = JSON.parse(await file.text());
    if (!backup || backup.format !== 'ferunzi-cinema-backup' || backup.version !== BACKUP_VERSION || !Array.isArray(backup.projects) || !Array.isArray(backup.assets)) {
      throw new Error('This is not a supported Ferunzi Cinema backup.');
    }
    if (!backup.projects.every(isValidProject) || new Set(backup.projects.map(project => project.id)).size !== backup.projects.length) throw new Error('Backup contains invalid or duplicate project records.');
    const restoredAssets = [];
    const seenIds = new Set();
    let totalBytes = 0;
    for (const item of backup.assets) {
      if (!item || typeof item.id !== 'string' || !item.id || seenIds.has(item.id) || typeof item.name !== 'string' || item.name.length > 1024) throw new Error('Backup contains an invalid asset record.');
      seenIds.add(item.id);
      const blob = base64ToBlob(item.data, item.type);
      totalBytes += blob.size;
      if (totalBytes > MAX_BACKUP_BYTES) throw new Error('Imported asset data exceeds the 250 MB safety limit.');
      if (Number(item.size) !== blob.size) throw new Error(`Asset size check failed for ${item.name}.`);
      restoredAssets.push({ id: item.id, name: item.name, type: item.type || 'application/octet-stream', size: blob.size, kind: item.kind || 'document', addedAt: Number(item.addedAt) || Date.now(), blob });
    }
    if (!window.confirm('Restore this backup? It will replace all projects and assets currently stored in this browser.')) return;
    await replaceAssets(restoredAssets);
    try {
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(backup.projects));
    } catch (error) {
      console.error(error);
      showToast('Assets restored, but project storage failed. Re-import the backup if needed.');
      await refreshAssets();
      return;
    }
    state.projects = backup.projects;
    renderProjects();
    await refreshAssets();
    showToast('Backup restored successfully on this browser.');
  }

  async function importFiles(files) {
    let imported = 0;
    for (const file of files) {
      const record = { id: crypto.randomUUID(), name: file.name, type: file.type || 'application/octet-stream', size: file.size, kind: classifyAsset(file), addedAt: Date.now(), blob: file.slice(0, file.size, file.type || 'application/octet-stream') };
      try {
        await saveAsset(record);
        imported++;
      } catch (error) {
        console.error(error);
        showToast(`Could not store ${file.name}; browser storage may be full.`);
        break;
      }
    }
    await refreshAssets();
    if (imported) showToast(`${imported} asset${imported === 1 ? '' : 's'} added to this browser.`);
  }

  async function downloadAsset(id) {
    const asset = (await getAllAssets()).find(item => item.id === id);
    if (!asset) return showToast('Asset not found in local storage.');
    const url = URL.createObjectURL(asset.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = asset.name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function switchView(name) {
    document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === `${name}View`));
    document.querySelectorAll('.nav-button').forEach(button => button.classList.toggle('active', button.dataset.view === name));
    $('sidebar').classList.remove('open');
    window.dispatchEvent(new CustomEvent('ferunzi:view-changed', { detail: { name } }));
  }

  function bindEvents() {
    $('menuButton').addEventListener('click', () => $('sidebar').classList.toggle('open'));
    document.querySelectorAll('.nav-button').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));
    $('newProjectButton').addEventListener('click', () => openProjectDialog());
    $('projectType').addEventListener('change', updateProjectFormFields);
    $('projectForm').addEventListener('submit', event => { event.preventDefault(); createProjectFromForm(); });
    $('cancelProject').addEventListener('click', () => $('projectDialog').close());
    $('projectSearch').addEventListener('input', renderProjects);
    $('assetInput').addEventListener('change', async event => {
      if (event.target.files?.length) await importFiles(Array.from(event.target.files));
      event.target.value = '';
    });
    $('backupButton').addEventListener('click', () => {
      if (state.longPressFired) { state.longPressFired = false; return; }
      exportBackup();
    });
    $('backupButton').addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      state.longPressFired = false;
      state.longPressTimer = setTimeout(() => {
        state.longPressFired = true;
        $('restoreInput').click();
      }, 700);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => $('backupButton').addEventListener(type, () => clearTimeout(state.longPressTimer)));
    $('backupButton').addEventListener('contextmenu', event => { event.preventDefault(); $('restoreInput').click(); });
    $('restoreInput').addEventListener('change', async event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      try { await restoreBackup(file); } catch (error) { console.error(error); showToast(error.message || 'Could not restore this backup.'); }
    });
    document.addEventListener('click', async event => {
      const edit = event.target.closest('[data-edit-project]');
      const deleteProject = event.target.closest('[data-delete-project]');
      const download = event.target.closest('[data-download-asset]');
      const deleteAssetButton = event.target.closest('[data-delete-asset]');
      if (edit) openProjectDialog(state.projects.find(project => project.id === edit.dataset.editProject));
      if (deleteProject && window.confirm('Delete this project?')) {
        try { saveProjects(state.projects.filter(project => project.id !== deleteProject.dataset.deleteProject)); renderProjects(); showToast('Project deleted.'); }
        catch (error) { console.error(error); showToast('Could not delete project.'); }
      }
      if (download) { try { await downloadAsset(download.dataset.downloadAsset); } catch (error) { console.error(error); showToast('Could not retrieve asset.'); } }
      if (deleteAssetButton && window.confirm('Remove this asset from this browser?')) {
        try { await deleteAsset(deleteAssetButton.dataset.deleteAsset); await refreshAssets(); showToast('Asset removed.'); }
        catch (error) { console.error(error); showToast('Could not remove asset.'); }
      }
    });
  }

  async function init() {
    state.projects = loadProjects();
    bindEvents();
    renderProjects();
    try {
      state.db = await openDatabase();
      state.db.onversionchange = () => state.db.close();
      await refreshAssets();
    } catch (error) {
      console.error(error);
      $('assetList').innerHTML = '<p class="empty">Local asset storage is unavailable in this browser context.</p>';
      $('3dAssetList').innerHTML = '<p class="empty">Local asset storage is unavailable in this browser context.</p>';
      $('assetInput').disabled = true;
      showToast(error.message || 'Could not start asset storage.');
    }
    if ('serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker.register('./sw.js').catch(error => { console.warn('Service worker registration failed.', error); showToast('Offline app-shell setup could not start.'); });
    }
  }

  // Stable, read-only hooks for a future local 3D module. Unreal integration will use an explicit export/import format.
  window.FerunziAssets = Object.freeze({
    async list() { if (!state.db) return []; return getAssetMetadata(); },
    async getFile(id) { if (!state.db) return null; return getAssetFile(id); }
  });

  document.addEventListener('DOMContentLoaded', init);
})();
