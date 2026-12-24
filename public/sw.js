const SHELL = 'shell-v2', DATA = 'data-v1'
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(['/', '/icon.svg', '/icon-192.png', '/manifest.webmanifest']))); self.skipWaiting() })
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== SHELL && k !== DATA) await caches.delete(k)
  await self.clients.claim()
})()))
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then(r => { if (r.ok && u.pathname === '/') { const copy = r.clone(); e.waitUntil(caches.open(SHELL).then(c => c.put('/', copy))) } return r }).catch(() => caches.match('/')))
    return
  }
  if (u.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(e.request).then(hit => hit ?? fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(SHELL).then(c => c.put(e.request, copy))) } return r })))
  } else if (u.pathname.startsWith('/data/')) {
    // Show saved places at once and refresh them behind the scenes
    e.respondWith(caches.open(DATA).then(async c => {
      const hit = await c.match(e.request), net = fetch(e.request).then(async r => { if (r.ok) await c.put(e.request, r.clone()); return r })
      if (hit) { e.waitUntil(net.catch(() => {})); return hit }
      return net
    }))
  }
})
self.addEventListener('push', e => {
  const d = e.data?.json() ?? { title: 'Trip update', body: 'Open to see the latest.' }
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: '/icon-192.png', tag: d.tag, renotify: !!d.tag, requireInteraction: d.urgent, vibrate: d.urgent ? [400, 150, 400, 150, 400] : [150], data: d.url }))
})
self.addEventListener('notificationclick', e => {
  e.notification.close()
  const url = new URL(e.notification.data ?? '/', location.origin).href
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(w => { const open = w.find(x => x.url === url); return open ? open.focus() : self.clients.openWindow(url) }))
})
