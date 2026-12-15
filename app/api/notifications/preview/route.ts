import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { notifications, organizationMembers } from "@/db/schema";
import { auth } from "@/lib/auth";
import { safePath } from "@/lib/safe-path";

const respond = (data: object, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "private, no-store" },
});

const preview = (value: string, limit: number) => {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > limit ? text.slice(0, limit - 1) + "…" : text;
};

/** Push carries only an opaque ID. Resolve its preview using the current browser session
 * and current membership, including for a notification in a different workspace. */
export async function GET(request: Request) {
  const session = await auth.api.getSession({
    headers: await headers(), query: { disableRefresh: true, disableCookieCache: true },
  });
  if (!session) return respond({ error: "Sign in required" }, 401);
  const id = new URL(request.url).searchParams.get("id");
  if (!id || id.length > 128) return respond({ error: "Invalid notification" }, 400);
  const [notice] = await db.select({
    title: notifications.title, body: notifications.body, href: notifications.href,
  }).from(notifications)
    .innerJoin(organizationMembers, and(
      eq(organizationMembers.orgId, notifications.orgId),
      eq(organizationMembers.userId, notifications.userId),
    ))
    .where(and(eq(notifications.id, id), eq(notifications.userId, session.user.id)))
    .limit(1);
  if (!notice) return respond({ error: "Notification not found" }, 404);
  return respond({
    title: preview(notice.title, 120),
    body: notice.body ? preview(notice.body, 180) : "",
    href: safePath(notice.href, "/notifications"),
  });
}
