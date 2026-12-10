// Caches the app shell so BrickSnap opens offline. Scans still need a connection (Brickognize).
// Bump VERSION whenever you change any file, so phones pick up the update.
const VERSION = 'v8';
const CACHE = 'bricksnap-' + VERSION;
const SHELL = ['./', 'index.html', 'styles.css', 'js/app.js', 'js/core.js', 'js/colors-data.js', 'colors.csv', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return; // never touch API calls or part images
  e.respondWith(
    fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; })
      .catch(() => caches.match(req).then((r) => r || caches.match('index.html')))
  );
});
