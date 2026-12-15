import { getViewer } from "@/lib/viewer";
import { listNotifications, unreadCount } from "@/lib/dal/notifications";
import { safePath } from "@/lib/safe-path";

const headers = { "Cache-Control": "private, no-store" };

/** Same workspace and recipient scoping as the inbox. Never accept a user or workspace from the client. */
export async function GET() {
  const viewer = await getViewer();
  if (!viewer) return Response.json({ error: "Sign in required" }, { status: 401, headers });
  const [items, unread] = await Promise.all([listNotifications(viewer), unreadCount(viewer)]);
  return Response.json({
    userId: viewer.userId,
    orgId: viewer.orgId,
    unread,
    items: items.map(({ id, title, body, href, readAt }) => ({ id, title, body, href: safePath(href), readAt })),
  }, { headers });
}
