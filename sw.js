const CACHE = 'cardmax-v0.2.0';
const APP_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './src/app-v020.js',
  './src/ledger.js',
  './src/rewards.js',
  './manifest.webmanifest',
  './config/cards.json',
  './config/merchant_aliases.json',
  './config/rules.json'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(APP_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('cardmax-') && key !== CACHE).map(key => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request).then(async response => {
      const cache = await caches.open(CACHE);
      if (!response.ok) return (await cache.match(event.request)) || response;
      await cache.put(event.request, response.clone()).catch(() => {});
      return response;
    }).catch(() => caches.match(event.request))
  );
});
