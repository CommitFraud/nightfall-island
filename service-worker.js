importScripts('./js/offline-assets.js');

const root = new URL(self.registration.scope);
const prefix = `nightfall-app-${root.pathname}-`;
const cacheName = `${prefix}${self.nightfallRelease.version}-${self.nightfallRelease.revision}`;
const assets = self.nightfallRelease.assets.map((path) => new URL(path, root).href);
const assetUrls = new Set(assets);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) =>
    cache.addAll(assets.map((url) => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('message', (event) => {
  if (event.data === 'activate-on-launch') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const home = request.mode === 'navigate' && url.origin === root.origin && url.pathname === root.pathname;
  const icon = url.origin === root.origin && /^icon-(192|512)\.png$/.test(url.pathname.slice(root.pathname.length))
    && url.pathname.startsWith(root.pathname);
  const key = home ? root.href : icon ? new URL(url.pathname, root).href : url.href;
  if (!assetUrls.has(key)) return;
  event.respondWith(caches.open(cacheName).then(async (cache) => (await cache.match(key)) || fetch(request)));
});
