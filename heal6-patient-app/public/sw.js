// Heal6 Patient Web Offline Edge Asset Cache Service Worker
// Caches ONNX models and WASM binaries so offline fallback inference works reliably on 4G/5G/offline devices.
const CACHE_NAME = 'heal6-edge-assets-v2';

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
      if (cached) {
        const cachedType = (cached.headers.get('content-type') || '').toLowerCase();
        if (!cachedType.includes('text/html')) {
          return cached;
        }
        await cache.delete(req);
      }
      const response = await fetch(req);
      const respType = (response?.headers?.get('content-type') || '').toLowerCase();
      // Never poison ONNX/WASM cache with an SPA HTML rewrite fallback page
      if (response && response.ok && !respType.includes('text/html')) {
        cache.put(req, response.clone()).catch(() => {});
      }
      return response;
    })
  );
});
