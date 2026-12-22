// تطبيق منصة الاعتراض: يفتح بسرعة وبدون نت، ولا يخزن أي بيانات من الخادم.
const N = 'obj-v1', F = ['/objection', '/objection/fonts.css', '/objection/host.js', '/objection/icons/192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(N).then(c => c.addAll(F)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('obj-') && x !== N).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/objection')) return;
  const key = /^\/objection\/?$/.test(u.pathname) ? '/objection' : u.pathname;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(N).then(x => x.put(key, c))); } return r; }).catch(() => caches.match(key)));
});
