// Only the offline page is cached. API answers and pages with user data are never stored.
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open('aw-offline-v1').then((c) => c.add('/offline.html')))
})
self.addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('/offline.html')))
  }
})
