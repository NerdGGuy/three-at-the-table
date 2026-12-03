// Offline cache for Three at the Table.
// Change the version when you upload a new build so old files are cleared out.
const CACHE = 'three-at-the-table-v1';
const SHELL = ['./', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const font = FONT_HOSTS.includes(url.hostname);
  if (url.origin !== self.location.origin && !font) return;

  if (req.mode === 'navigate') {
    // The page: try the network for up to 3 seconds so updates arrive, otherwise use the saved copy.
    const fresh = fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('./', copy)); }
      return res;
    });
    const timeout = new Promise((_, reject) => setTimeout(reject, 3000));
    e.respondWith(Promise.race([fresh, timeout])
      .catch(() => caches.match('./'))
      .then((res) => res || fresh));
    return;
  }
  // Everything else (icons, manifest, fonts): saved copy first, then the network, saving what arrives.
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  })));
});
