// Hält die App-Dateien für Verbindungsabbrüche vor. Der Katalog läuft bewusst
// nicht über diesen Speicher, damit nie unbemerkt alte Daten gezeigt werden:
// Um ihn kümmert sich js/store/katalog.js.
const BUILD = '__BUILD__';
const FILES = ['__FILES__'];
const CACHE = `mixtape-app-${BUILD}`;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mixtape-app-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => { if (e.data === 'aktivieren') e.waitUntil(self.skipWaiting()); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/katalog/')) return;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const key = e.request.mode === 'navigate' && url.pathname.endsWith('/') ? 'index.html' : e.request;
    return (await c.match(key, { ignoreSearch: true })) ?? fetch(e.request);
  }));
});
