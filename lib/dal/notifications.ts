import "server-only";
import { and, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { notificationPreferences, notifications, organizations, projects } from "@/db/schema";
import { DEFAULT_PREFERENCES, NOTIFICATION_KIND_GROUP, type NotificationKind, type Preferences } from "@/lib/constants";
import type { Viewer } from "@/lib/permissions";

export type NotificationItem = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  href: string;
  readAt: string | null;
  createdAt: string;
  orgId: string;
  orgName: string;
  projectId: string | null;
  projectName: string | null;
};

/** Narrowings the /notifications filter bar can ask for, all inside the viewer's own workspaces. */
export type NotificationFilters = {
  /** One workspace, or every workspace the viewer belongs to when omitted. */
  orgId?: string;
  /** One project, or the literal "none" for notices about no project. */
  projectId?: string;
  /** Event group ("approval", "comment", …) or the raw kind "goal_achieved". */
  type?: string;
};

function filtersWhere(viewer: Viewer, orgIds: string[], filters: NotificationFilters): SQL[] {
  const where: SQL[] = [eq(notifications.userId, viewer.userId), inArray(notifications.orgId, orgIds.length === 0 ? [""] : orgIds)];
  if (filters.orgId && orgIds.includes(filters.orgId)) where.push(eq(notifications.orgId, filters.orgId));
  if (filters.projectId === "none") where.push(isNull(notifications.projectId));
  else if (filters.projectId) where.push(eq(notifications.projectId, filters.projectId));
  if (filters.type) {
    const kinds = (Object.entries(NOTIFICATION_KIND_GROUP) as [NotificationKind, string | null][])
      .filter(([kind, group]) => (filters.type === "goal_achieved" ? kind === "goal_achieved" : group === filters.type))
      .map(([kind]) => kind);
    where.push(kinds.length === 0 ? sql`false` : inArray(notifications.kind, kinds));
  }
  return where;
}

const selectColumns = {
  id: notifications.id,
  kind: notifications.kind,
  title: notifications.title,
  body: notifications.body,
  href: notifications.href,
  readAt: notifications.readAt,
  createdAt: notifications.createdAt,
  orgId: notifications.orgId,
  orgName: organizations.name,
  projectId: notifications.projectId,
  projectName: projects.name,
};

/**
 * The viewer's notifications across every workspace they belong to, newest first — a workspace or
 * project filter narrows it, never the other way around.
 */
export async function listNotifications(viewer: Viewer, orgIds: string[], filters: NotificationFilters = {}, limit = 100): Promise<NotificationItem[]> {
  const rows = await db
    .select(selectColumns)
    .from(notifications)
    .innerJoin(organizations, eq(organizations.id, notifications.orgId))
    .leftJoin(projects, eq(projects.id, notifications.projectId))
    .where(and(...filtersWhere(viewer, orgIds, filters)))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}

/** The projects the viewer's notifications actually point into, for the filter bar — never wider than the rows themselves. */
export async function notificationProjects(viewer: Viewer, orgIds: string[]): Promise<{ id: string; name: string; orgId: string }[]> {
  return db
    .selectDistinct({ id: projects.id, name: projects.name, orgId: projects.orgId })
    .from(notifications)
    .innerJoin(projects, eq(projects.id, notifications.projectId))
    .where(and(eq(notifications.userId, viewer.userId), inArray(notifications.orgId, orgIds.length === 0 ? [""] : orgIds)))
    .orderBy(projects.name);
}

/** Unread across every workspace the viewer belongs to — the bell counts the whole world, not the active workspace. */
export async function unreadCount(viewer: Viewer, orgIds: string[]): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, viewer.userId), inArray(notifications.orgId, orgIds.length === 0 ? [""] : orgIds), isNull(notifications.readAt)));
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
