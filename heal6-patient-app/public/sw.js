// Heal6 Patient Web Offline Edge Asset Cache Service Worker
// Caches ONNX models and WASM binaries so offline fallback inference works reliably on 4G/5G/offline devices.
const CACHE_NAME = 'heal6-edge-assets-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isEdgeAsset =
    url.pathname.startsWith('/models/') ||
    url.pathname.startsWith('/ort-wasm/') ||
    /\.(onnx|wasm|mjs)$/i.test(url.pathname);
  if (!isEdgeAsset) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      if (cached) return cached;
      const response = await fetch(req);
      if (response && response.ok) {
        cache.put(req, response.clone()).catch(() => {});
      }
      return response;
    })
  );
});
