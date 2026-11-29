const CACHE = 'nightfall-app-v1';
const APP_FILES = ['/', '/css/style.css', '/js/launch.js', '/js/install.js',
  '/js/joincode.js', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(APP_FILES)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('nightfall-app-') && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function load(request, fallback = request) {
  const cache = await caches.open(CACHE);
  let response;
  try {
    response = await fetch(request);
  } catch (error) {
    const cached = await cache.match(fallback);
    if (cached) return cached;
    throw error;
  }
  if (response.ok) {
    try {
      await cache.put(request, response.clone());
    } catch {
      // The game can still load when the browser limits disk storage.
    }
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
      event.respondWith(load(request, '/'));
    } else if (APP_FILES.includes(url.pathname) || /^\/(js|css)\//.test(url.pathname)) {
      event.respondWith(load(request));
    }
  } else if (url.origin === 'https://cdn.jsdelivr.net' && url.pathname.startsWith('/npm/three@0.160.1/')) {
    event.respondWith(load(request));
  }
});
