// Offline για την αυτόνομη έκδοση. Αλλάζεις το VERSION σε κάθε νέα έκδοση της εφαρμογής.
const VERSION = 'metrima-v5';
const FILES = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png', './vendor/supabase-2.119.2.js', './templates/greek-food-lab.json'];
const OPTIONAL = ['./fonts/manrope-greek.woff2', './fonts/manrope-latin.woff2']; // αν λείπουν, χρησιμοποιείται η γραμματοσειρά του συστήματος

self.addEventListener('install', e => e.waitUntil(caches.open(VERSION)
  .then(c => c.addAll(FILES).then(() => Promise.all(OPTIONAL.map(f => c.add(f).catch(() => {})))))
  .then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isPage = req.mode === 'navigate' || req.destination === 'document';
  if (isPage) {
    // Πρώτα το δίκτυο (για ενημερώσεις), αλλά αν αργεί πάνω από 3" ή δεν υπάρχει σύνδεση, η αποθηκευμένη σελίδα.
    e.respondWith(new Promise(resolve => {
      let done = false;
      const fromCache = () => caches.match('./index.html').then(r => { if (!done && r) { done = true; resolve(r); } });
      const t = setTimeout(fromCache, 3000);
      fetch(req).then(r => {
        clearTimeout(t);
        if (r.ok) { const cp = r.clone(); caches.open(VERSION).then(c => c.put('./index.html', cp)); }
        if (!done) { done = true; resolve(r); }
      }).catch(() => { clearTimeout(t); fromCache().then(() => { if (!done) { done = true; resolve(Response.error()); } }); });
    }));
    return;
  }
  // Αρχεία (γραμματοσειρές, εικονίδια): από την cache, αλλιώς από το δίκτυο.
  e.respondWith(caches.match(req).then(r => r || fetch(req).then(n => {
    if (n.ok) { const cp = n.clone(); caches.open(VERSION).then(c => c.put(req, cp)); }
    return n;
  })));
});
