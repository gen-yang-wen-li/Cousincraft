const CACHE_NAME = 'cousincraft-v2';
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
  // Do not cache external requests (e.g. PeerJS signaling / STUN servers)
  if (url.origin !== location.origin) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        // Return cached response, but update cache in background
        fetch(event.request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, networkResponse);
            });
          }
        }).catch(() => {});
        return cachedResponse;
      }
      return fetch(event.request);
    })
  );
});
