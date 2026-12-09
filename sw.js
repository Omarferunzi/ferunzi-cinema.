const CACHE_NAME = 'ferunzi-cinema-v3';
const APP_SHELL = ['./', './index.html', './styles.css', './app.js', './production.js', './production.css', './manifest.webmanifest'];
const OWN_ORIGIN = self.location.origin;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('ferunzi-cinema-') && name !== CACHE_NAME).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== OWN_ORIGIN) return;
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) {
      if (request.mode === 'navigate') {
        event.waitUntil(fetch(request).then(response => {
          if (response.ok) return caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
        }).catch(() => {}));
      }
      return cached;
    }
    try {
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    } catch (error) {
      if (request.mode === 'navigate') {
        const fallback = await caches.match('./index.html');
        if (fallback) return fallback;
      }
      throw error;
    }
  })());
});
