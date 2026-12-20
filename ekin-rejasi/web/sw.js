// Oflayn ishlash: ilova fayllari keshlanadi. Fayllar o'zgarsa, versiyani oshiring.
const CACHE = 'ekin-rejasi-v1';
const FILES = [
  './', 'index.html', 'config.js', 'css/app.css',
  'js/data.js', 'js/engine.js', 'js/demo.js', 'js/translit.js', 'js/app.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Ilova fayllari: avval tarmoqdan (yangilanish darhol ko'rinadi), bo'lmasa keshdan.
// API so'rovlari keshlanmaydi — ularni ilovaning o'zi saqlaydi.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
