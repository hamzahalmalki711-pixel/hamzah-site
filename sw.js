// Service worker for the admin app: notifications + a cached shell so the app opens fast.
// It never caches /api (orders and customer data always come fresh from the server).
const SHELL = 'hz-admin-v1';
const FILES = ['/admin', '/assets/data.js?v=6', '/assets/core.js?v=6', '/assets/app/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== SHELL).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api')) return;
  if (u.pathname === '/admin' || u.pathname === '/admin.html') {          // network first, cached copy when offline
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(SHELL).then(x => x.put('/admin', c)); return r; }).catch(() => caches.match('/admin')));
  }
});
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch { d = { title: 'إشعار جديد', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'طلب جديد', { body: d.body || '', icon: '/assets/app/icon-192.png', badge: '/assets/app/icon-192.png', tag: d.tag, renotify: true, dir: 'rtl', lang: 'ar', data: { url: d.url || '/admin#orders' } }),
    self.navigator && self.navigator.setAppBadge ? self.navigator.setAppBadge().catch(() => {}) : null,
    self.clients.matchAll({ type: 'window' }).then(cs => cs.forEach(c => c.postMessage({ type: 'refresh-orders' })))
  ]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/admin#orders';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const w = cs.find(c => new URL(c.url).pathname.startsWith('/admin'));
    if (w) { w.postMessage({ type: 'open', url }); return w.focus(); }
    return self.clients.openWindow(url);
  }));
});
