// Zusätzliche Handler für den Service Worker (wird per importScripts eingebunden).
self.addEventListener('push', (event) => {
  let text = '';
  try { text = event.data ? event.data.text() : ''; } catch (e) { /* leer */ }
  const base = self.registration.scope;
  // iOS verlangt, dass jede Push-Nachricht sichtbar angezeigt wird.
  event.waitUntil(self.registration.showNotification('Mika', {
    body: text || 'Mika has something for you.',
    icon: new URL('icon-192.png', base).href,
    badge: new URL('icon-192.png', base).href,
    tag: 'mika',
    data: { url: base },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if (c.url.startsWith(url) && 'focus' in c) return c.focus(); }
    return self.clients.openWindow(url);
  })());
});
