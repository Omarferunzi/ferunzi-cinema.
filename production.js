/* Ferunzi Cinema Film Workspace — original offline-first implementation.
 * Workflow concepts informed by Open Film Skills; no upstream code or AI service is bundled.
 */
(() => {
  'use strict';

  const STORE_KEY = 'ferunzi-cinema.production-workspaces.v1';
  const PROJECTS_KEY = 'ferunzi-cinema.projects.v1';
  const SOURCE_URL = 'https://github.com/62656456/ai-film-skills';
  const FORMAT = 'ferunzi-cinema-production-workspace';
  const VERSION = 1;
  const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
  const TAB_DEFS = [
    ['screenplay', 'Screenplay'],
    ['storyboard', 'Storyboard & camera'],
    ['assets', 'Character / scene / prop assets'],
    ['previs', 'Whitebox previs'],
    ['workflow', 'Production workflow'],
    ['skills', 'Agent skills']
  ];
  const CHECKPOINTS = [
    ['script', 'Screenplay draft and story decisions reviewed'],
    ['director', 'Director plan and locked choices reviewed'],
    ['assets', 'Character, scene, and prop references reviewed'],
    ['storyboard', 'Storyboard, timing, and camera plan reviewed'],
    ['previs', 'Blocking and camera previs checked'],
    ['production', 'Production materials created and selected'],
    ['edit', 'Picture edit and sound assembled'],
    ['playback', 'Full playback and continuity review completed']
  ];
  const state = {
    store: loadStore(), projectId: '', tab: 'screenplay', toastTimer: 0,
    canvasObserver: null, drag: null, resizeHandler: null, sceneDocuments: null
  };
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
  const makeId = () => globalThis.crypto?.randomUUID?.() || `fc-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

  function loadStore() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      if (parsed && parsed.version === VERSION && parsed.workspaces && typeof parsed.workspaces === 'object') return parsed;
      return { version: VERSION, workspaces: {} };
    } catch (error) {
      console.warn('Film Workspace storage could not be read.', error);
      return { version: VERSION, workspaces: {} };
    }
  }

  function newWorkspace() {
    return {
      screenplay: { logline: '', premise: '', draft: '' },
      director: { audience: '', intent: '', visual: '', performance: '', sound: '', assumptions: '' },
      shots: [], assets: [], scenes: [],
      previs: { actors: [{ id: makeId(), label: 'Actor A', x: -2, y: 0, z: 0 }], camera: { x: 0, y: -7, z: 2.2 } },
      workflow: { steps: {} }
    };
  }

  function normalizeWorkspace(input) {
    const base = newWorkspace();
    if (!input || typeof input !== 'object') return base;
    const textFields = (source, target) => {
      for (const key of Object.keys(target)) if (typeof source?.[key] === 'string') target[key] = source[key];
    };
    textFields(input.screenplay, base.screenplay);
    textFields(input.director, base.director);
    base.shots = Array.isArray(input.shots) ? input.shots.filter((item) => item && typeof item === 'object').map((item) => ({
      id: typeof item.id === 'string' ? item.id : makeId(),
      label: String(item.label ?? ''), duration: Math.max(0, finite(item.duration, 3)),
      framing: String(item.framing ?? ''), camera: String(item.camera ?? ''),
      action: String(item.action ?? ''), sound: String(item.sound ?? ''), continuity: String(item.continuity ?? '')
    })) : [];
    base.assets = Array.isArray(input.assets) ? input.assets.filter((item) => item && typeof item === 'object' && typeof item.name === 'string').map((item) => ({
      id: typeof item.id === 'string' ? item.id : makeId(),
      type: ['Character', 'Scene', 'Prop'].includes(item.type) ? item.type : 'Prop',
      name: item.name.slice(0, 120), description: String(item.description ?? ''),
      locked: String(item.locked ?? ''), status: ['Candidate', 'Pending review', 'Approved'].includes(item.status) ? item.status : 'Candidate'
    })) : [];
    base.scenes = state.sceneDocuments
      ? state.sceneDocuments.normalizeSceneCollection(input.scenes)
      : Array.isArray(input.scenes) ? input.scenes : [];
    const previs = input.previs && typeof input.previs === 'object' ? input.previs : {};
    base.previs.actors = Array.isArray(previs.actors) ? previs.actors.filter((actor) => actor && typeof actor === 'object').map((actor, index) => ({
      id: typeof actor.id === 'string' ? actor.id : makeId(),
      label: String(actor.label || `Actor ${String.fromCharCode(65 + index)}`).slice(0, 50),
      x: finite(actor.x), y: finite(actor.y), z: finite(actor.z)
    })) : base.previs.actors;
    if (previs.camera && typeof previs.camera === 'object') {
      base.previs.camera = { x: finite(previs.camera.x), y: finite(previs.camera.y), z: finite(previs.camera.z, 2.2) };
    }
    const steps = input.workflow?.steps;
    if (steps && typeof steps === 'object') for (const [key] of CHECKPOINTS) base.workflow.steps[key] = steps[key] === true;
    return base;
  }

  function ensureWorkspace(projectId = state.projectId || 'local-draft') {
    if (!state.store.workspaces[projectId]) state.store.workspaces[projectId] = newWorkspace();
    else state.store.workspaces[projectId] = normalizeWorkspace(state.store.workspaces[projectId]);
    return state.store.workspaces[projectId];
  }

  function saveWorkspace() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.store));
      const status = $('productionSaveStatus');
      if (status) { status.textContent = 'Saved on this device'; status.dataset.saved = 'true'; }
      return true;
    } catch (error) {
      console.error('Film Workspace save failed.', error);
      const status = $('productionSaveStatus');
      if (status) { status.textContent = 'Save failed — storage may be full'; status.dataset.saved = 'false'; }
      showToast('Could not save Film Workspace. Free browser storage or export your workspace backup.');
      return false;
    }
  }

  function installSceneWorkspaceApi() {
    window.FerunziProductionScenes = Object.freeze({
      getProjectId() { return state.projectId || 'local-draft'; },
      getProjectName() { return projectName(); },
      listScenes() { return ensureWorkspace().scenes; },
      listShots() { return ensureWorkspace().shots.map(({ id, label }) => ({ id, label })); },
      saveScene(scene) {
        const normalized = state.sceneDocuments.normalizeSceneDocument(scene);
        const result = state.sceneDocuments.validateSceneDocument(normalized);
        if (!result.valid) throw new TypeError(result.errors.join(' '));
        const workspace = ensureWorkspace();
        const index = workspace.scenes.findIndex((item) => item.id === normalized.id);
        if (index < 0) workspace.scenes.push(normalized);
        else workspace.scenes[index] = normalized;
        return saveWorkspace();
      },
      removeScene(sceneId) {
        const workspace = ensureWorkspace();
        workspace.scenes = workspace.scenes.filter((scene) => scene.id !== sceneId);
        return saveWorkspace();
      }
    });
    window.dispatchEvent(new CustomEvent('ferunzi:production-scenes-ready'));
  }

  function showToast(message) {
    const toast = $('toast');
    if (!toast) { console.info(message); return; }
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
  }

  function getProjects() {
    try {
      const parsed = JSON.parse(localStorage.getItem(PROJECTS_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((project) => project && typeof project.id === 'string') : [];
    } catch (error) {
      console.warn('Could not read the production slate for project linking.', error);
      return [];
    }
  }

  function installStylesheet() {
    if (document.querySelector('link[data-film-workspace-style]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet'; link.href = './production.css'; link.dataset.filmWorkspaceStyle = 'true';
    document.head.append(link);
  }

  function installView() {
    const sidebarNav = $('sidebar')?.querySelector('nav');
    const main = document.querySelector('main');
    if (!sidebarNav || !main || $('productionView')) return false;

    const navButton = document.createElement('button');
    navButton.type = 'button'; navButton.className = 'nav-button'; navButton.dataset.view = 'production';
    navButton.textContent = 'Film workspace'; sidebarNav.append(navButton);

    const view = document.createElement('section');
    view.id = 'productionView'; view.className = 'view production-view';
    view.setAttribute('aria-labelledby', 'productionHeading');
    view.innerHTML = `
      <div class="toolbar">
        <div><p class="eyebrow">Offline filmmaking workspace</p><h2 id="productionHeading">Film production</h2></div>
        <div class="fc-toolbar-actions">
          <label class="fc-project-picker">Project<select id="productionProject" aria-label="Select a slate project"></select></label>
          <button id="productionExport" type="button">Export workspace</button>
          <label class="fc-import-button">Import workspace<input id="productionImport" type="file" accept="application/json,.json" hidden></label>
        </div>
      </div>
      <div class="fc-tabbar" role="tablist" aria-label="Film Workspace sections">${TAB_DEFS.map(([id, label]) => `<button type="button" class="fc-tab" role="tab" id="fc-tab-${id}" aria-controls="productionPanel" data-tab="${id}">${label}</button>`).join('')}</div>
      <div class="fc-workspace-meta"><span id="productionSaveStatus" data-saved="true">Saved on this device</span><span>Project data and imported files remain in Ferunzi Cinema's existing local storage.</span></div>
      <div id="productionPanel" class="fc-panel" role="tabpanel" tabindex="0" aria-labelledby="fc-tab-screenplay"></div>
      <p class="fc-credit">Workflow concepts informed by <a href="${SOURCE_URL}" target="_blank" rel="noreferrer">Open Film Skills</a>. This offline module does not call AI services or generate finished video.</p>`;
    main.append(view);

    navButton.addEventListener('click', () => {
      document.querySelectorAll('.view').forEach((item) => item.classList.toggle('active', item.id === 'productionView'));
      document.querySelectorAll('.nav-button').forEach((item) => item.classList.toggle('active', item === navButton));
      $('sidebar')?.classList.remove('open');
      refreshProjectOptions(); render();
    });
    view.addEventListener('click', onClick);
    view.addEventListener('input', onInput);
    view.addEventListener('change', onChange);
    view.addEventListener('submit', onSubmit);
    $('productionProject').addEventListener('change', (event) => {
      window.dispatchEvent(new CustomEvent('ferunzi:production-project-changing', { detail: { projectId: state.projectId } }));
      state.projectId = event.target.value;
      ensureWorkspace(); render();
      window.dispatchEvent(new CustomEvent('ferunzi:production-project-changed', { detail: { projectId: state.projectId } }));
    });
    $('productionExport').addEventListener('click', exportWorkspace);
    $('productionImport').addEventListener('change', importWorkspace);
    refreshProjectOptions(); render();
    window.dispatchEvent(new CustomEvent('ferunzi:production-project-changed', { detail: { projectId: state.projectId } }));
    return true;
  }

  function refreshProjectOptions() {
    const select = $('productionProject');
    if (!select) return;
    const projects = getProjects();
    if (!projects.length) {
      state.projectId = 'local-draft';
      select.innerHTML = '<option value="local-draft">Local draft — create a slate project to link it</option>';
      return;
    }
    if (!projects.some((project) => project.id === state.projectId)) state.projectId = projects[0].id;
    select.innerHTML = projects.map((project) => `<option value="${esc(project.id)}"${project.id === state.projectId ? ' selected' : ''}>${esc(project.title || 'Untitled project')}</option>`).join('');
  }

  function field(label, key, value, options = {}) {
    const attrs = `data-model="${esc(options.model || 'screenplay')}" data-key="${esc(key)}"${options.id ? ` data-id="${esc(options.id)}"` : ''}`;
    const placeholder = esc(options.placeholder || '');
    if (options.textarea) return `<label class="fc-field">${label}<textarea ${attrs} rows="${options.rows || 3}" placeholder="${placeholder}">${esc(value)}</textarea></label>`;
    const type = options.type || 'text';
    return `<label class="fc-field">${label}<input type="${type}" ${attrs} value="${esc(value)}" placeholder="${placeholder}"${type === 'number' ? ' min="0" step="0.1" inputmode="decimal"' : ''}></label>`;
  }

  function render() {
    const panel = $('productionPanel');
    if (!panel) return;
    const workspace = ensureWorkspace();
    const renderers = {
      screenplay: renderScreenplay, storyboard: renderStoryboard, assets: renderAssets,
      previs: renderPrevis, workflow: renderWorkflow, skills: renderSkills
    };
    panel.innerHTML = renderers[state.tab](workspace);
    document.querySelectorAll('.fc-tab').forEach((button) => {
      const selected = button.dataset.tab === state.tab;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', `fc-tab-${state.tab}`);
    if (state.tab === 'previs') { drawPrevis(workspace); observeCanvas(); }
  }

  function renderScreenplay(workspace) {
    return `<div class="fc-grid two">
      <article class="fc-card"><h3>Screenplay development</h3><p class="fc-help">Write and revise the readable story before converting it into production instructions. This tool is local and does not include AI writing services.</p>
        ${field('Logline', 'logline', workspace.screenplay.logline, { placeholder: 'Who wants what, and what stands in their way?' })}
        ${field('Story / premise notes', 'premise', workspace.screenplay.premise, { textarea: true, rows: 5, placeholder: 'Conflict, objectives, stakes, turning points...' })}
        ${field('Screenplay draft', 'draft', workspace.screenplay.draft, { textarea: true, rows: 16, placeholder: 'Write or paste the readable screenplay here.' })}
        <button class="fc-primary" type="button" data-action="save">Save screenplay</button>
      </article>
      <article class="fc-card"><h3>Director plan</h3><p class="fc-help">Record the audience experience, performance, image, sound, and decisions still open for discussion.</p>
        ${field('Audience experience / intended endpoint', 'audience', workspace.director.audience, { model: 'director', textarea: true, rows: 3 })}
        ${field('Dramatic intent and audience information', 'intent', workspace.director.intent, { model: 'director', textarea: true, rows: 4 })}
        ${field('Visual strategy / style / space', 'visual', workspace.director.visual, { model: 'director', textarea: true, rows: 4 })}
        ${field('Performance and staging', 'performance', workspace.director.performance, { model: 'director', textarea: true, rows: 3 })}
        ${field('Sound, edit, timing', 'sound', workspace.director.sound, { model: 'director', textarea: true, rows: 3 })}
        ${field('Open questions / assumptions', 'assumptions', workspace.director.assumptions, { model: 'director', textarea: true, rows: 3 })}
        <button class="fc-primary" type="button" data-action="save">Save director plan</button>
      </article>
    </div>`;
  }

  function renderStoryboard(workspace) {
    const totalSeconds = workspace.shots.reduce((sum, shot) => sum + Math.max(0, finite(shot.duration)), 0);
    const shots = workspace.shots.map((shot, index) => `<article class="fc-shot fc-card">
      <div class="fc-shot-head"><h3>Shot ${String(index + 1).padStart(2, '0')}</h3><button type="button" class="fc-danger" data-action="delete-shot" data-id="${esc(shot.id)}">Remove</button></div>
      <div class="fc-grid two">${field('Scene / shot label', 'label', shot.label, { model: 'shot', id: shot.id, placeholder: 'INT. workshop — evening' })}${field('Duration (seconds)', 'duration', shot.duration, { model: 'shot', id: shot.id, type: 'number' })}</div>
      <div class="fc-grid two">${field('Framing / camera position', 'framing', shot.framing, { model: 'shot', id: shot.id, placeholder: 'Wide, eye level, across doorway' })}${field('Camera support / movement', 'camera', shot.camera, { model: 'shot', id: shot.id, placeholder: 'Locked off, dolly, pan...' })}</div>
      ${field('Visible action and audience focus', 'action', shot.action, { model: 'shot', id: shot.id, textarea: true, rows: 3 })}
      <div class="fc-grid two">${field('Dialogue / sound', 'sound', shot.sound, { model: 'shot', id: shot.id, placeholder: 'Dialogue, ambience, silence...' })}${field('Continuity / entry → exit state', 'continuity', shot.continuity, { model: 'shot', id: shot.id, placeholder: 'Position, prop, light, movement axis' })}</div>
      </article>`).join('');
    return `<div class="fc-section-heading"><div><h3>Storyboard & camera plan</h3><p class="fc-help">Plan what the audience sees, timing, camera, action, sound, and continuity. This does not generate video.</p></div><button class="fc-primary" type="button" data-action="add-shot">Add shot</button></div>
      <div class="fc-summary">${workspace.shots.length} shot${workspace.shots.length === 1 ? '' : 's'} · ${totalSeconds.toFixed(1)} seconds total</div>
      ${shots || '<p class="fc-empty">No shots yet. Add one to start a storyboard.</p>'}
      ${workspace.shots.length ? '<p><button type="button" data-action="save">Save storyboard</button></p>' : ''}`;
  }

  function getExistingAssets() {
    if (!window.FerunziAssets || typeof window.FerunziAssets.list !== 'function') return Promise.resolve([]);
    return window.FerunziAssets.list().catch((error) => { console.warn('Existing local asset catalogue unavailable.', error); return []; });
  }

  function renderAssets(workspace) {
    const records = workspace.assets.map((asset) => `<article class="fc-card fc-asset"><div class="fc-shot-head"><div><span class="fc-badge">${esc(asset.type)}</span><h3>${esc(asset.name)}</h3></div><button type="button" class="fc-danger" data-action="delete-asset" data-id="${esc(asset.id)}">Remove record</button></div>
      <p>${esc(asset.description || 'No description recorded.')}</p><p><strong>Confirmed / locked:</strong> ${esc(asset.locked || 'None specified')}</p><p><strong>Review status:</strong> ${esc(asset.status || 'Candidate')}</p></article>`).join('');
    return `<div class="fc-section-heading"><div><h3>Character, scene & prop assets</h3><p class="fc-help">Create design and review records. Files imported in the existing Assets page remain in its IndexedDB catalogue and are not changed here.</p></div></div>
      <form id="fcAssetForm" class="fc-card fc-form"><h3>Add production asset record</h3>
        <div class="fc-grid two"><label class="fc-field">Type<select name="type"><option>Character</option><option>Scene</option><option>Prop</option></select></label><label class="fc-field">Name<input name="name" required maxlength="120" placeholder="Natural name"></label></div>
        <label class="fc-field">Description / design basis<textarea name="description" rows="3" placeholder="Purpose, story context, visual or spatial facts..."></textarea></label>
        <label class="fc-field">Confirmed / locked features<textarea name="locked" rows="2" placeholder="Only confirmed identity, layout, materials, dimensions, and state"></textarea></label>
        <label class="fc-field">Review status<select name="status"><option>Candidate</option><option>Pending review</option><option>Approved</option></select></label>
        <button class="fc-primary" type="submit">Add asset record</button>
      </form>
      <div id="fcExistingAssetSummary" class="fc-existing-assets"><p class="fc-help">Checking existing local asset library…</p></div>
      <div class="fc-grid two">${records || '<p class="fc-empty">No production asset records yet.</p>'}</div>`;
  }

  function renderPrevis(workspace) {
    const actors = workspace.previs.actors.map((actor) => `<div class="fc-actor-row">
      <label class="fc-actor-label">Name<input type="text" maxlength="50" data-actor-label="${esc(actor.id)}" value="${esc(actor.label)}"></label>
      ${['x', 'y', 'z'].map((axis) => `<label>${axis.toUpperCase()}<input type="number" step="0.25" inputmode="decimal" data-actor="${esc(actor.id)}" data-axis="${axis}" value="${finite(actor[axis])}"></label>`).join('')}
      <button class="fc-danger" type="button" data-action="delete-actor" data-id="${esc(actor.id)}" aria-label="Remove ${esc(actor.label)}">×</button></div>`).join('');
    const camera = workspace.previs.camera;
    return `<div class="fc-section-heading"><div><h3>Whitebox previs</h3><p class="fc-help">Touch-friendly isometric blocking board. Drag an actor or camera marker, or edit metre coordinates. This is a lightweight planning view, not a full 3D renderer or motion simulation.</p></div><button class="fc-primary" type="button" data-action="add-actor">Add actor</button></div>
      <div class="fc-previs-layout"><div class="fc-card fc-canvas-card"><canvas id="fcPrevisCanvas" aria-label="Interactive isometric blocking board. Drag actor or camera markers to position them."></canvas><div class="fc-legend"><span>● Actors</span><span>▲ Camera</span><span>Grid: approximate floor plane</span></div></div>
      <div class="fc-card fc-controls"><h3>Blocking & camera</h3><div class="fc-control-heading">Actors</div>${actors || '<p class="fc-help">Add an actor to block the scene.</p>'}
        <div class="fc-control-heading">Camera position (metres)</div><div class="fc-grid three">${['x', 'y', 'z'].map((axis) => `<label class="fc-field">${axis.toUpperCase()}<input type="number" step="0.25" inputmode="decimal" data-camera-axis="${axis}" value="${finite(camera[axis])}"></label>`).join('')}</div>
        <p class="fc-help">The board saves actor and camera positions. It does not simulate lens, animated paths, collisions, or export a render.</p></div></div>`;
  }

  function renderWorkflow(workspace) {
    const done = CHECKPOINTS.filter(([key]) => workspace.workflow.steps[key]).length;
    return `<article class="fc-card"><h3>Production workflow & review gates</h3><p class="fc-help">Record handoffs from script through directing, assets, storyboard, previs, actual media, edit, sound, and full playback. A checked box records your own review; it does not assert that media was generated or independently verified.</p>
      <div class="fc-checklist">${CHECKPOINTS.map(([key, label]) => `<label class="fc-check"><input type="checkbox" data-workflow="${key}"${workspace.workflow.steps[key] ? ' checked' : ''}><span>${label}</span></label>`).join('')}</div>
      <div class="fc-summary">${done} of ${CHECKPOINTS.length} checkpoints marked complete.</div></article>`;
  }

  function renderSkills() {
    return `<div class="fc-grid two"><article class="fc-card"><h3>Open Film Skills reference</h3><p>Open Film Skills is a separate open-source collection of filmmaking agent skills. Ferunzi Cinema provides its own local planning interface informed by that workflow; this page does not execute agent skills, call an AI service, or bundle upstream skill code.</p>
      <p><a href="${SOURCE_URL}" target="_blank" rel="noreferrer">Browse source, skill catalog, and license ↗</a></p><p>Areas covered: screenplay/director planning, storyboard/cinematography, character/scene/prop assets, whitebox previs, and actual video production handoff.</p></article>
      <article class="fc-card"><h3>Agent-skill install commands (desktop only)</h3><p class="fc-help">The browser PWA cannot run local Python or install agent files. On a computer with Python and a compatible agent host configured, install from the upstream repository:</p>
      <pre class="fc-code" id="fcInstallCommands">git clone ${SOURCE_URL}.git
cd ai-film-skills
python scripts/install_skill.py --list
python scripts/install_skill.py director-agent --platform codex</pre>
      <button type="button" data-action="copy-command">Copy install commands</button><p class="fc-help">Check the upstream documentation for currently supported agents and options. The skill installer is not invoked by this PWA.</p></article></div>`;
  }

  function updateModelField(element) {
    const workspace = ensureWorkspace();
    const { model, key, id } = element.dataset;
    if (model === 'screenplay' || model === 'director') workspace[model][key] = element.value;
    else if (model === 'shot') {
      const shot = workspace.shots.find((item) => item.id === id);
      if (shot) {
        if (key === 'duration') shot.duration = Math.max(0, finite(element.value));
        else shot[key] = element.value;
      }
    }
    saveWorkspace();
  }

  function onInput(event) {
    const element = event.target;
    if (!(element instanceof HTMLElement)) return;
    if (element.matches('[data-model]')) updateModelField(element);
    else if (element.matches('[data-actor][data-axis]')) {
      const actor = ensureWorkspace().previs.actors.find((item) => item.id === element.dataset.actor);
      if (actor) actor[element.dataset.axis] = finite(element.value);
      saveWorkspace(); drawPrevis(ensureWorkspace());
    } else if (element.matches('[data-camera-axis]')) {
      ensureWorkspace().previs.camera[element.dataset.cameraAxis] = finite(element.value);
      saveWorkspace(); drawPrevis(ensureWorkspace());
    } else if (element.matches('[data-actor-label]')) {
      const actor = ensureWorkspace().previs.actors.find((item) => item.id === element.dataset.actorLabel);
      if (actor) actor.label = element.value.slice(0, 50);
      saveWorkspace(); drawPrevis(ensureWorkspace());
    }
  }

  function onChange(event) {
    const element = event.target;
    if (!(element instanceof HTMLElement)) return;
    if (element.matches('[data-workflow]')) {
      ensureWorkspace().workflow.steps[element.dataset.workflow] = element.checked;
      saveWorkspace(); render();
    } else if (element.matches('[data-model], [data-actor], [data-camera-axis], [data-actor-label]')) {
      onInput(event);
      if (element.matches('[data-model][data-key="duration"]')) render();
    }
  }

  function onSubmit(event) {
    if (event.target.id !== 'fcAssetForm') return;
    event.preventDefault();
    const form = event.target;
    const data = new FormData(form);
    const name = String(data.get('name') || '').trim();
    if (!name) { form.elements.name.focus(); return; }
    ensureWorkspace().assets.push({
      id: makeId(), type: String(data.get('type')), name,
      description: String(data.get('description') || '').trim(), locked: String(data.get('locked') || '').trim(),
      status: String(data.get('status') || 'Candidate')
    });
    if (saveWorkspace()) { render(); showToast('Production asset record added.'); }
  }

  function onClick(event) {
    const tabButton = event.target.closest('[data-tab]');
    if (tabButton) {
      if (tabButton.dataset.tab && TAB_DEFS.some(([key]) => key === tabButton.dataset.tab)) {
        state.tab = tabButton.dataset.tab; render();
      }
      return;
    }
    const action = event.target.closest('[data-action]')?.dataset.action;
    const id = event.target.closest('[data-action]')?.dataset.id;
    if (!action) return;
    const workspace = ensureWorkspace();
    if (action === 'save') { saveWorkspace(); showToast('Film Workspace saved on this device.'); }
    else if (action === 'add-shot') {
      workspace.shots.push({ id: makeId(), label: '', duration: 3, framing: '', camera: '', action: '', sound: '', continuity: '' });
      if (saveWorkspace()) render();
    } else if (action === 'delete-shot') {
      workspace.shots = workspace.shots.filter((shot) => shot.id !== id);
      if (saveWorkspace()) render();
    } else if (action === 'add-actor') {
      workspace.previs.actors.push({ id: makeId(), label: `Actor ${String.fromCharCode(65 + workspace.previs.actors.length)}`, x: 0, y: 0, z: 0 });
      if (saveWorkspace()) render();
    } else if (action === 'delete-actor') {
      workspace.previs.actors = workspace.previs.actors.filter((actor) => actor.id !== id);
      if (saveWorkspace()) render();
    } else if (action === 'delete-asset') {
      workspace.assets = workspace.assets.filter((asset) => asset.id !== id);
      if (saveWorkspace()) render();
    } else if (action === 'copy-command') copyInstallCommands();
  }

  async function copyInstallCommands() {
    const text = $('fcInstallCommands')?.textContent || '';
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(text);
      showToast('Install commands copied.');
    } catch {
      showToast('Clipboard is unavailable here. Select and copy the commands.');
    }
  }

  function projectName() {
    return getProjects().find((project) => project.id === state.projectId)?.title || 'local-draft';
  }

  function exportWorkspace() {
    const payload = {
      format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(),
      projectId: state.projectId, projectName: projectName(), workspace: ensureWorkspace(), source: SOURCE_URL
    };
    const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = blobUrl;
    link.download = `ferunzi-production-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    showToast('Production workspace backup exported. Slate projects and imported assets are not included or changed.');
  }

  async function importWorkspace(event) {
    const input = event.target;
    const file = input.files?.[0]; input.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error('Workspace backup exceeds the 20 MB import safety limit.');
      const payload = JSON.parse(await file.text());
      if (!payload || payload.format !== FORMAT || payload.version !== VERSION || !payload.workspace || !Array.isArray(payload.workspace.shots) || !Array.isArray(payload.workspace.assets)) {
        throw new Error('This is not a supported Film Workspace backup.');
      }
      const clean = normalizeWorkspace(payload.workspace);
      if (!window.confirm('Import and replace the Film Workspace for the currently selected project? Existing slate projects and imported files will not be changed.')) return;
      state.store.workspaces[state.projectId] = clean;
      if (saveWorkspace()) { render(); showToast('Film Workspace backup imported.'); }
    } catch (error) {
      console.error('Workspace import failed.', error);
      showToast(error.message || 'Could not import this workspace backup.');
    }
  }

  function projectPoint(x, y, z, width, height, scale) {
    return { x: width / 2 + (x - y) * scale, y: height * 0.66 + (x + y) * scale * 0.48 - z * scale * 0.9 };
  }

  function drawPrevis(workspace) {
    const canvas = $('fcPrevisCanvas');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    const width = Math.max(280, Math.floor(rect.width));
    const height = Math.max(280, Math.floor(Math.min(460, width * 0.62)));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#101a2d'; ctx.fillRect(0, 0, width, height);
    const scale = Math.min(34, width / 20);
    const point = (x, y, z = 0) => projectPoint(x, y, z, width, height, scale);
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(148,163,184,.24)';
    for (let n = -8; n <= 8; n++) {
      let a = point(n, -8); let b = point(n, 8);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      a = point(-8, n); b = point(8, n);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    const camera = workspace.previs.camera;
    const cp = point(finite(camera.x), finite(camera.y), finite(camera.z));
    ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cp.x, cp.y, 10, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.moveTo(cp.x, cp.y + 3); ctx.lineTo(cp.x - 12, cp.y + 22); ctx.lineTo(cp.x + 12, cp.y + 22); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fde68a'; ctx.font = '12px system-ui'; ctx.fillText('CAM', cp.x + 13, cp.y + 15);
    const colors = ['#60a5fa', '#fb7185', '#34d399', '#c084fc', '#f97316'];
    workspace.previs.actors.forEach((actor, index) => {
      const p = point(finite(actor.x), finite(actor.y), finite(actor.z));
      ctx.fillStyle = colors[index % colors.length]; ctx.beginPath(); ctx.arc(p.x, p.y - 5, 9, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(p.x, p.y + 4); ctx.lineTo(p.x, p.y + 24); ctx.stroke();
      ctx.fillStyle = '#f8fafc'; ctx.font = '12px system-ui'; ctx.fillText(actor.label, p.x + 12, p.y + 2);
    });
    ctx.fillStyle = '#94a3b8'; ctx.font = '11px system-ui'; ctx.fillText('Isometric floor plan · approximate metre grid', 12, height - 12);
    canvas.dataset.scale = String(scale); canvas.dataset.width = String(width); canvas.dataset.height = String(height);
  }

  function observeCanvas() {
    if (state.canvasObserver) state.canvasObserver.disconnect();
    const canvas = $('fcPrevisCanvas');
    if (!canvas) return;
    if (window.ResizeObserver) {
      state.canvasObserver = new ResizeObserver(() => drawPrevis(ensureWorkspace()));
      state.canvasObserver.observe(canvas);
    }
    if (!canvas.dataset.dragBound) {
      canvas.dataset.dragBound = 'true';
      canvas.addEventListener('pointerdown', onCanvasPointerDown);
      canvas.addEventListener('pointermove', onCanvasPointerMove);
      canvas.addEventListener('pointerup', onCanvasPointerUp);
      canvas.addEventListener('pointercancel', onCanvasPointerUp);
      canvas.addEventListener('keydown', onCanvasKeyDown);
      canvas.tabIndex = 0;
      canvas.setAttribute('role', 'application');
    }
  }

  function hitTestCanvas(event) {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left; const y = event.clientY - rect.top;
    const workspace = ensureWorkspace(); const scale = finite(canvas.dataset.scale, 30);
    let nearest = null; let best = 22;
    const camera = workspace.previs.camera;
    const cp = projectPoint(camera.x, camera.y, camera.z, rect.width, finite(canvas.dataset.height, rect.height), scale);
    const cameraDistance = Math.hypot(x - cp.x, y - cp.y);
    if (cameraDistance < best) { nearest = { type: 'camera' }; best = cameraDistance; }
    workspace.previs.actors.forEach((actor) => {
      const p = projectPoint(actor.x, actor.y, actor.z, rect.width, finite(canvas.dataset.height, rect.height), scale);
      const distance = Math.hypot(x - p.x, y - p.y);
      if (distance < best) { nearest = { type: 'actor', id: actor.id }; best = distance; }
    });
    return nearest;
  }

  function onCanvasPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    const target = hitTestCanvas(event);
    if (!target) return;
    state.drag = { pointerId: event.pointerId, target, lastX: event.clientX, lastY: event.clientY };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.currentTarget.classList.add('dragging');
    event.preventDefault();
  }

  function onCanvasPointerMove(event) {
    if (!state.drag || state.drag.pointerId !== event.pointerId) return;
    const canvas = event.currentTarget; const rect = canvas.getBoundingClientRect();
    const dx = event.clientX - state.drag.lastX; const dy = event.clientY - state.drag.lastY;
    state.drag.lastX = event.clientX; state.drag.lastY = event.clientY;
    const scale = finite(canvas.dataset.scale, 30);
    const dxWorld = dx / (2 * scale); const dyWorld = dy / (2 * scale * 0.48);
    const world = ensureWorkspace();
    const target = state.drag.target.type === 'camera' ? world.previs.camera : world.previs.actors.find((actor) => actor.id === state.drag.target.id);
    if (!target) return;
    target.x += dxWorld + dyWorld; target.y += dyWorld - dxWorld;
    saveWorkspace(); renderPrevisControls(world); drawPrevis(world);
    event.preventDefault();
  }

  function onCanvasPointerUp(event) {
    if (!state.drag || state.drag.pointerId !== event.pointerId) return;
    event.currentTarget.classList.remove('dragging');
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    state.drag = null;
  }

  function renderPrevisControls(workspace) {
    document.querySelectorAll('[data-actor][data-axis]').forEach((input) => {
      const actor = workspace.previs.actors.find((item) => item.id === input.dataset.actor);
      if (actor && document.activeElement !== input) input.value = String(finite(actor[input.dataset.axis]));
    });
    document.querySelectorAll('[data-camera-axis]').forEach((input) => {
      const value = workspace.previs.camera[input.dataset.cameraAxis];
      if (document.activeElement !== input) input.value = String(finite(value));
    });
  }

  function onCanvasKeyDown(event) {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const canvas = event.currentTarget; const rect = canvas.getBoundingClientRect();
    const item = hitTestCanvas({ currentTarget: canvas, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 });
    if (!item) return;
    const workspace = ensureWorkspace();
    const target = item.type === 'camera' ? workspace.previs.camera : workspace.previs.actors.find((actor) => actor.id === item.id);
    if (!target) return;
    const amount = event.shiftKey ? 1 : 0.25;
    if (event.key === 'ArrowUp') target.y += amount;
    if (event.key === 'ArrowDown') target.y -= amount;
    if (event.key === 'ArrowLeft') target.x -= amount;
    if (event.key === 'ArrowRight') target.x += amount;
    saveWorkspace(); renderPrevisControls(workspace); drawPrevis(workspace); event.preventDefault();
  }

  async function renderExistingAssetSummary() {
    const target = $('fcExistingAssetSummary');
    if (!target) return;
    const assets = await getExistingAssets();
    if (!target.isConnected) return;
    target.innerHTML = assets.length
      ? `<details><summary>Existing imported asset library (${assets.length} file${assets.length === 1 ? '' : 's'} — read only)</summary><ul>${assets.map((asset) => `<li>${esc(asset.name)} · ${esc(asset.kind || 'file')}</li>`).join('')}</ul></details>`
      : '<p class="fc-help">No imported files found in the existing asset library yet. Use the existing Assets page to import files; this workspace does not alter them.</p>';
  }

  function onTabKeyDown(event) {
    const button = event.target.closest('.fc-tab');
    if (!button) return;
    const index = TAB_DEFS.findIndex(([key]) => key === button.dataset.tab);
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % TAB_DEFS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + TAB_DEFS.length) % TAB_DEFS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TAB_DEFS.length - 1;
    else return;
    event.preventDefault(); state.tab = TAB_DEFS[next][0]; render(); $(`fc-tab-${state.tab}`)?.focus();
  }

  async function boot() {
    try {
      state.sceneDocuments = await import('./scene-document.js');
      for (const [projectId, workspace] of Object.entries(state.store.workspaces)) {
        state.store.workspaces[projectId] = normalizeWorkspace(workspace);
      }
      installSceneWorkspaceApi();
    } catch (error) {
      console.error('Scene document support could not be initialized.', error);
    }
    installStylesheet();
    if (!installView()) return;
    const view = $('productionView');
    view.addEventListener('keydown', onTabKeyDown);
    view.addEventListener('submit', onSubmit);
    view.addEventListener('input', onInput);
    view.addEventListener('change', onChange);
    view.addEventListener('click', onClick);
    view.addEventListener('pointerup', () => { if (state.tab === 'previs') drawPrevis(ensureWorkspace()); });
    view.addEventListener('click', (event) => {
      if (event.target.closest('[data-tab]') || event.target.closest('[data-action]')) return;
      if (state.tab === 'assets') renderExistingAssetSummary();
    });
    view.addEventListener('focusin', () => { if (state.tab === 'assets') renderExistingAssetSummary(); }, { once: true });
    window.addEventListener('storage', (event) => {
      if (event.key === PROJECTS_KEY && $('productionView')?.classList.contains('active')) refreshProjectOptions();
      if (event.key === STORE_KEY) { state.store = loadStore(); render(); }
    });
    ensureWorkspace();
  }

  document.addEventListener('DOMContentLoaded', boot, { once: true });
})();
