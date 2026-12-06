/* Push-only worker: no fetch interception and no caching of private data. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("push", (event) => {
  let tag = "trackwise";
  try {
    const payload = event.data?.json();
    if (typeof payload?.tag === "string") tag = "trackwise-" + payload.tag;
  } catch { /* still show a visible alert */ }
  event.waitUntil((async () => {
    await self.registration.showNotification("TrackWise", {
    body: "You have new activity. Open TrackWise to view it.",
    tag,
    icon: "/icon.svg",
    data: { href: "/notifications" },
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
