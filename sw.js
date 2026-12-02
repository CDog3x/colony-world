// Offline cache so the PWA opens instantly after the first visit.
const V = 'colony-v5';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'icon.svg', 'CREDITS', 'src/main.js', 'src/sim.js', 'src/world.js', 'src/render.js', 'src/sprites.js', 'src/noise.js', 'src/path.js', 'src/audio.js', 'src/hearing.js', 'src/sound.js', 'src/health.js', 'src/menu.js', 'src/polishart.js', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(V).then(cc => cc.put(e.request, c)); return r; }).catch(() => caches.match(e.request))));
