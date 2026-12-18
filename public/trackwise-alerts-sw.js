/* Push-only worker: no fetch interception and no caching of private data. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("push", (event) => {
  let id;
  try {
    const payload = event.data?.json();
    if (typeof payload?.tag === "string" && payload.tag.length <= 128) id = payload.tag;
  } catch { /* still show a visible alert */ }
  event.waitUntil((async () => {
    let title = "TrackWise";
    let body = "You have new activity. Open TrackWise to view it.";
    let href = "/notifications";
    if (id?.startsWith("test-")) {
      title = "TrackWise · Test notification";
      body = "Device notifications are working.";
    } else if (id) {
      try {
        const response = await fetch("/api/notifications/preview?id=" + encodeURIComponent(id), {
          credentials: "same-origin", cache: "no-store", redirect: "error",
          signal: AbortSignal.timeout(4000),
        });
        if (response.ok) {
          const preview = await response.json();
          if (typeof preview.title === "string" && preview.title.trim()) {
            title = "TrackWise · " + preview.title;
            body = typeof preview.body === "string" && preview.body.trim() ? preview.body : "Tap to view details.";
            if (typeof preview.href === "string") {
              const candidate = new URL(preview.href, self.location.origin);
              if (candidate.origin === self.location.origin) href = candidate.pathname + candidate.search + candidate.hash;
            }
          }
        }
      } catch { /* signed out, offline, or preview unavailable: use generic alert */ }
    }
    await self.registration.showNotification(title, {
      body,
      tag: id ? "trackwise-" + id : "trackwise",
      icon: "/icon.svg",
      data: { href },
    });
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) client.postMessage({ type: "trackwise-push" });
  })());
});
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
