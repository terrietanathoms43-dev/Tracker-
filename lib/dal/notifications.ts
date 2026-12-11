import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { notificationPreferences, notifications } from "@/db/schema";
import { DEFAULT_PREFERENCES, type Preferences } from "@/lib/constants";
import type { Viewer } from "@/lib/permissions";

export type NotificationItem = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  href: string;
  readAt: string | null;
  createdAt: string;
};

/** The viewer's notifications in the active workspace, newest first. */
export async function listNotifications(viewer: Viewer, limit = 50): Promise<NotificationItem[]> {
  const rows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, viewer.userId), eq(notifications.orgId, viewer.orgId)))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    href: row.href,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function unreadCount(viewer: Viewer): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, viewer.userId), eq(notifications.orgId, viewer.orgId), isNull(notifications.readAt)));
  return row?.n ?? 0;
}

/** A user's notification preferences; the defaults until they change something. */
export async function getPreferences(userId: string): Promise<Preferences> {
  const [row] = await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, userId));
  return row === undefined ? DEFAULT_PREFERENCES : { ...row };
}

/** Several people's preferences at once (dispatch checks every recipient before writing or emailing). */
export async function getPreferencesFor(userIds: string[]): Promise<Map<string, Preferences>> {
  if (userIds.length === 0) return new Map();
  const rows = await db.select().from(notificationPreferences).where(inArray(notificationPreferences.userId, userIds));
  return new Map(userIds.map((userId) => [userId, rows.find((row) => row.userId === userId) ?? DEFAULT_PREFERENCES]));
}
