// Offline copy of the app, plus the two headers the emulator needs on any host.
const CACHE = 'pocket-gba-3';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'memory.js', 'cheats.js', 'patch.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'vendor/mgba.js', 'vendor/mgba.wasm', 'vendor/mgba.data', 'vendor/mgba.wrapper.js'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'no-cache' }))))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('pocket-gba-') && n !== CACHE).map(n => caches.delete(n)))).then(() => clients.claim())));
const isolate = r => { if (!r || r.type === 'opaque' || r.type === 'opaqueredirect') return r; const h = new Headers(r.headers); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); };
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try { const r = await fetch(e.request, { cache: 'no-cache' }); if (r.ok && r.status === 200) e.waitUntil(c.put(e.request, r.clone()).catch(() => {})); return isolate(r); }
    catch (err) { const r = await c.match(e.request, { ignoreSearch: true }); if (r) return isolate(r); throw err; }
  })());
});
