import { getViewerContext } from "@/lib/viewer";
import { listNotifications, unreadCount } from "@/lib/dal/notifications";
import { safePath } from "@/lib/safe-path";

const headers = { "Cache-Control": "private, no-store" };

/** The viewer's own rows across every workspace they belong to. Never accept a user or workspace from the client. */
export async function GET() {
  const context = await getViewerContext();
  if (!context) return Response.json({ error: "Sign in required" }, { status: 401, headers });
  const { viewer, orgs } = context;
  const orgIds = orgs.map((org) => org.orgId);
  const [items, unread] = await Promise.all([listNotifications(viewer, orgIds), unreadCount(viewer, orgIds)]);
  return Response.json({
    userId: viewer.userId,
    orgId: viewer.orgId,
    unread,
    items: items.map(({ id, title, body, href, readAt, orgId: itemOrgId }) => ({ id, title, body, href: safePath(href), readAt, orgId: itemOrgId })),
  }, { headers });
}
