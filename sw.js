/* Service worker: เก็บไฟล์แอป/โมเดล OCR ไว้ในเครื่อง ใช้งานออฟไลน์ได้หลังเปิดครั้งแรก */
const CACHE = 'parking-log-R2.3';
const SHELL = ['./', 'index.html', 'css/style.css', 'js/config.js', 'js/cloud.js', 'js/core.js', 'js/ocr.js', 'js/app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'vendor/ort.wasm.min.js', 'vendor/qrcode.js', 'vendor/jsQR.js', 'vendor/ort-wasm-simd-threaded.mjs'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  })));
});
