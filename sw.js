// Lets the app start without a network. With a network the newest version always comes first,
// so this file does not change with the app. It leaves everything else alone, also the 85 MB in amt/.
const CACHE = 'the-ear-1';
const FILES = ['', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];
const SLOW_MS = 4000;
const address = name => new URL('./' + name, self.registration.scope).href;

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES.map(address))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('the-ear-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const page = request.url.split(/[?#]/)[0].replace(/\/index\.html$/, '/');
  if (request.method === 'GET' && FILES.some(name => address(name) === page)) event.respondWith(answer(event, page));
});

async function answer(event, page) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(page);
  const fresh = fetch(event.request).then(response => {
    if (response.ok) event.waitUntil(cache.put(page, response.clone()));
    return response.ok ? response : saved ?? response;
  });
  if (!saved) return fresh;
  // A weak network must not keep the player waiting. The new version is then there at the next start.
  const slow = new Promise(resolve => setTimeout(resolve, SLOW_MS, saved));
  const first = Promise.race([fresh, slow]).catch(() => saved);
  event.waitUntil(fresh.catch(() => {}));
  return first;
}
