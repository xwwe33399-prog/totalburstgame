const SHELL_CACHE = 'totalburst-shell-v3';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('totalburst-shell-') && key !== SHELL_CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!/\.(?:html|js|css|glb|png|webp|mp3|wav|json)$/i.test(url.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    if (request.mode === 'navigate') {
      try {
        const fresh = await fetch(request);
        if (fresh.ok) await cache.put(request, fresh.clone()).catch(() => {});
        return fresh;
      } catch {
        return (await cache.match(request)) || (await cache.match('./index.html')) || Response.error();
      }
    }
    const isCode = /\.(?:js|css)$/i.test(url.pathname);
    const cached = await cache.match(request);
    if (cached && !isCode) return cached;
    const fresh = await fetch(request);
    if (fresh.ok && fresh.type === 'basic') await cache.put(request, fresh.clone()).catch(() => {});
    return fresh;
  })());
});

