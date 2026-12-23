// Heal6 Patient Web Offline App-Shell & Edge Asset Service Worker
// Caches the SPA app shell + lazy ONNX/WASM binaries while never caching PHI /api responses.
const CACHE_NAME = 'heal6-edge-assets-v3';
const SHELL_CACHE = 'heal6-shell-v3';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== SHELL_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
    if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;

  const isOnnxModel = url.pathname.endsWith('.onnx');
  if (url.origin !== self.location.origin && !isOnnxModel) return;

  const isEdgeAsset =
    isOnnxModel ||
    url.pathname.startsWith('/models/') ||
    url.pathname.startsWith('/ort-wasm/') ||
    /\.(onnx|wasm|mjs)$/i.test(url.pathname);

  if (isEdgeAsset) {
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
    return;
  }

  // Network-first cache for app shell (navigation & static /assets/*) so offline reload works
  if (req.mode === 'navigate' || url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        try {
          const networkResp = await fetch(req);
          if (networkResp && networkResp.ok) {
            cache.put(req, networkResp.clone()).catch(() => {});
          }
          return networkResp;
        } catch {
          const cached = await cache.match(req);
          if (cached) return cached;
          if (req.mode === 'navigate') {
            const rootCached = await cache.match('/');
            if (rootCached) return rootCached;
          }
          throw new Error('Offline and not cached');
        }
      })
    );
  }
});
