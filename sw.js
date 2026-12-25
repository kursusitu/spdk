var CACHE = 'spdk-cache-v1.0.18';
var OFFLINE_URL = 'offline.html';

self.addEventListener('install', function(e) {
  e.waitUntil(
    caches.open(CACHE).then(function(c) { return c.addAll([OFFLINE_URL, 'icon-192.png']); })
  );
});

self.addEventListener('activate', function(e) {
  e.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(keys.map(function(key) {
        // Hanya cache SPDK: origin github.io ini mungkin dikongsi projek lain.
        if (key !== CACHE && key.indexOf('spdk-cache-') === 0) return caches.delete(key);
      }));
    }).then(function() {
      return self.clients.claim();
    })
  );
});

self.addEventListener('message', function(e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', function(e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/version.json')) {
    e.respondWith(fetch(e.request, { cache: 'no-store' }));
    return;
  }
  // Halaman sentiasa dari network dahulu supaya versi baharu tidak tersekat.
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).catch(function() { return caches.match(OFFLINE_URL); })
    );
    return;
  }
  // Imej: cache dahulu. Cache bertukar setiap kali versi dinaikkan.
  if (/\.(?:png|webp)$/.test(url.pathname)) {
    e.respondWith(
      caches.open(CACHE).then(function(c) {
        return c.match(e.request).then(function(hit) {
          return hit || fetch(e.request).then(function(res) {
            if (!res.ok) return res;
            return c.put(e.request, res.clone()).catch(function() {}).then(function() { return res; });
          });
        });
      })
    );
  }
});
