// Vaulty service worker – caches only the app itself, never your documents.
const V = 'vaulty-v55';
const SHELL = ['./', 'index.html', 'app.js', 'classify.js', 'onedrive.js', 'ai.js', 'photo.js', 'scanner.js', 'convert.js', 'reader.js', 'keys.js', 'icons.js', 'config.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method === 'POST' && u.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      const form = await e.request.formData(); const inbox = await caches.open('vaulty-inbox');
      for (const f of form.getAll('files')) await inbox.put(new Request('./inbox/' + Date.now() + Math.random()), new Response(f, { headers: { 'content-type': f.type, 'x-name': encodeURIComponent(f.name) } }));
      return Response.redirect('./#/inbox', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.search.includes('code=')) return; // Graph, Gemini, CDNs: straight to network
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(V).then((ca) => ca.put(e.request, c)); return r; }).catch(() => caches.match(e.request).then((r) => r || caches.match('./'))));
});
