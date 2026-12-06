/* A deliberately narrow scope: this worker does not intercept app requests or cache private data. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let destination = new URL("/notifications", self.location.origin);
  try {
    const candidate = new URL(event.notification.data?.href || "/notifications", self.location.origin);
    if (candidate.origin === self.location.origin) destination = candidate;
  } catch { /* use inbox */ }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((client) => client.url === destination.href);
    if (existing) return existing.focus();
    return self.clients.openWindow(destination.href);
  })());
});
