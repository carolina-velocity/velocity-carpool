// Minimal service worker so phones offer "Install app". Always uses the network (no stale schedules).
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
