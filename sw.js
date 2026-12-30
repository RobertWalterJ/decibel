const OWN = 'decibel-v17';
const SHELL = ['./', './index.html', './icon.svg', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png',
  './fonts/doto.woff2', './fonts/space-grotesk.woff2', './fonts/space-mono-400.woff2', './fonts/space-mono-700.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(OWN).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(k => k.startsWith('decibel-') && k !== OWN).map(k => caches.delete(k))
  )).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;

  if (url.origin !== location.origin) return;
  if (url.pathname.endsWith('manifest.webmanifest')) return; // network only, never cached

  // Navigations and same-origin files: network first. After 3 s on a slow connection the cached copy is used instead,
  // and the network reply still refreshes the cache for next time.
  const net = fetch(req);
  e.waitUntil(net.then(res => {
    if (!res.ok) return;
    const copy = res.clone();
    return caches.open(OWN).then(c => c.put(req, copy));
  }).catch(() => {}));
  const cached = () => caches.open(OWN).then(c => c.match(req).then(r => r || (req.mode === 'navigate' ? c.match('./index.html') : undefined)));
  const slow = new Promise(done => setTimeout(done, 3000)).then(cached).then(r => r || net); // nothing cached: keep waiting for the network
  e.respondWith(Promise.race([net, slow]).catch(() => cached().then(r => r || Response.error())));
});
