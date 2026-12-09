/* Refresh the read-only existing Ferunzi IndexedDB asset summary whenever
 * the Film Workspace asset tab is rendered. This uses app.js's public API;
 * it never opens or creates a database itself.
 */
(() => {
  'use strict';

  const SUMMARY_ID = 'fcExistingAssetSummary';
  const RETRIES = 6;
  const RETRY_DELAY_MS = 180;
  const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);

  async function getAssetsWhenReady() {
    const api = window.FerunziAssets;
    if (!api || typeof api.list !== 'function') throw new Error('The existing local asset library is unavailable.');

    let assets = [];
    for (let attempt = 0; attempt < RETRIES; attempt++) {
      assets = await api.list();
      if (!Array.isArray(assets)) throw new Error('The existing asset library returned an invalid response.');
      // app.js returns an empty list until its original IndexedDB connection is
      // ready. Retry briefly to distinguish that state from an empty library.
      if (assets.length > 0 || attempt === RETRIES - 1) return assets;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
    return assets;
  }

  async function refreshSummary(target) {
    if (!target || target.dataset.assetRefreshState === 'loading' || target.dataset.assetRefreshState === 'done') return;
    target.dataset.assetRefreshState = 'loading';
    try {
      const assets = await getAssetsWhenReady();
      if (!target.isConnected) return;
      target.innerHTML = assets.length
        ? `<details><summary>Existing imported asset library (${assets.length} file${assets.length === 1 ? '' : 's'} — read only)</summary><ul>${assets.map((asset) => `<li>${escapeHTML(asset.name)} · ${escapeHTML(asset.kind || 'file')}</li>`).join('')}</ul></details>`
        : '<p class="fc-help">No imported files found in the existing asset library yet. Use the existing Assets page to import files; this workspace does not alter them.</p>';
      target.dataset.assetRefreshState = 'done';
    } catch (error) {
      console.warn('Could not refresh the existing local asset summary.', error);
      if (!target.isConnected) return;
      target.textContent = 'Could not read the existing local asset library. Your imported files have not been changed.';
      target.dataset.assetRefreshState = 'done';
    }
  }

  function findSummary(node) {
    if (!(node instanceof Element)) return null;
    if (node.id === SUMMARY_ID) return node;
    return node.querySelector(`#${SUMMARY_ID}`);
  }

  function observeWorkspace() {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          const summary = findSummary(node);
          if (summary) refreshSummary(summary);
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    const existing = document.getElementById(SUMMARY_ID);
    if (existing) refreshSummary(existing);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', observeWorkspace, { once: true });
  else observeWorkspace();
})();
