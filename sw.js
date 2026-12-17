const CACHE_VERSION = 10;
const SCOPE = self.registration.scope;
const CACHE_PREFIX = `ferunzi-cinema-pwa:${SCOPE}::`;
const CACHE_NAME = `${CACHE_PREFIX}v${CACHE_VERSION}`;
const LEGACY_APP_CACHES = new Set([
  'ferunzi-cinema-v2',
  'ferunzi-cinema-v3'
]);
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './production.js',
  './production.css',
  './workspace-asset-refresh.js',
  './3d-preview.js',
  './3d-preview-fit.js',
  './scene-document.js',
  './scene-builder-core.js',
  './vendor/three.module.js',
  './vendor/three.core.js',
  './vendor/GLTFLoader.js',
  './vendor/OrbitControls.js',
  './vendor/utils/BufferGeometryUtils.js',
  './vendor/utils/SkeletonUtils.js',
  './manifest.webmanifest'
];
const OWN_ORIGIN = self.location.origin;

function isObsoleteAppCache(name) {
  if (LEGACY_APP_CACHES.has(name)) return true;
  if (!name.startsWith(CACHE_PREFIX)) return false;
  return /^v\d+$/.test(name.slice(CACHE_PREFIX.length)) && name !== CACHE_NAME;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL);
    // Activate a successful update immediately; subsequent app navigation
    // uses this new versioned, app-owned cache.
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(isObsoleteAppCache).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (request.method !== 'GET' || requestUrl.origin !== OWN_ORIGIN) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) {
      if (request.mode === 'navigate') {
        event.waitUntil(fetch(request).then((response) => {
          if (response.ok) return cache.put(request, response.clone());
          return undefined;
        }).catch(() => {}));
      }
      return cached;
    }

    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    } catch (error) {
      if (request.mode === 'navigate') {
        const fallback = await cache.match('./index.html');
        if (fallback) return fallback;
      }
      throw error;
    }
  })());
});
