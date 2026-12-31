const CACHE_NAME = 'cousincraft-v3';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './peerjs.js',
  './js/config.js',
  './js/blocks.js',
  './js/items.js',
  './js/worldgen.js',
  './js/world.js',
  './js/player.js',
  './js/mobs.js',
  './js/lighting.js',
  './js/input.js',
  './js/renderer.js',
  './js/ui.js',
  './js/net.js',
  './js/tutorial.js',
  './js/main.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // External requests (PeerJS signaling / STUN servers) — leave alone.
  if (url.origin !== location.origin) return;
  if (event.request.method !== 'GET') return;

  // NETWORK-FIRST: always try the network so a reload picks up fresh
  // code immediately; the cache is only an OFFLINE fallback. This means
  // pushes are picked up on reload even when sw.js itself didn't change.
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
