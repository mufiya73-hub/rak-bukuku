/* Service worker Rak bukuku: seluruh aplikasi tersimpan di perangkat agar jalan tanpa internet. */
const V = 'rakbuku-v11';
const ASSETS = ['./', 'index.html', 'shim.js', 'manifest.webmanifest', 'bunga.jpg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'favicon.png', 'apple-touch-icon.png', 'apple-touch-icon-v2.png',
  'vendor/jszip.min.js', 'vendor/epub.min.js', 'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'fonts/fonts.css'];
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(V);
  await c.addAll(ASSETS);
  try { const css = await (await fetch('fonts/fonts.css')).text(); const fs = [...css.matchAll(/url\(["']?([^)"']+)/g)].map(m => 'fonts/' + m[1].replace(/^\.?\//, '')); await c.addAll([...new Set(fs)]); } catch (err) {}
  self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== V) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== location.origin) return; // api.anthropic.com dan lainnya tidak dicegat
  if (r.mode === 'navigate') { // halaman utama: ambil yang terbaru dulu, cadangan dari simpanan
    e.respondWith((async () => {
      const c = await caches.open(V);
      try {
        const res = await Promise.race([fetch(r, {cache: 'no-cache'}), new Promise((_, j) => setTimeout(j, 3500))]);
        if (res && res.ok) { c.put('index.html', res.clone()); return res; }
      } catch (err) {}
      return (await c.match('index.html')) || (await c.match('./')) || Response.error();
    })());
    return;
  }
  e.respondWith((async () => {
    const c = await caches.open(V);
    const hit = await c.match(r, {ignoreSearch: true});
    const net = fetch(r).then(res => { if (res && res.ok) c.put(r, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net;
    if (res) return res;
    if (r.mode === 'navigate') { const i = await c.match('index.html'); if (i) return i; }
    return Response.error();
  })());
});
