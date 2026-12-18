import "server-only";
import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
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
  /** Whole workspaces to show — unions with the project picks below, so no pick can be dead. Omitted = none. */
  orgIds?: string[];
  /** Projects to show (a pick already carries its own workspace). Omitted = none. */
  projectIds?: string[];
  /** Orgs whose notices about no project to show. Omitted = none. */
  noProjectOrgIds?: string[];
  /** Event groups ("approval", "comment", …) and/or the raw kind "goal_achieved". Omitted = all; [] = nothing. */
  types?: string[];
};

function filtersWhere(viewer: Viewer, orgIds: string[], filters: NotificationFilters): SQL[] {
  const where: SQL[] = [eq(notifications.userId, viewer.userId), inArray(notifications.orgId, orgIds.length === 0 ? [""] : orgIds)];
  const scopes: SQL[] = [];
  const orgPick = (filters.orgIds ?? []).filter((id) => orgIds.includes(id));
  if (orgPick.length > 0) scopes.push(inArray(notifications.orgId, orgPick));
  if ((filters.projectIds ?? []).length > 0) scopes.push(inArray(notifications.projectId, filters.projectIds!));
  const noProjectPick = (filters.noProjectOrgIds ?? []).filter((id) => orgIds.includes(id));
  if (noProjectPick.length > 0) scopes.push(and(isNull(notifications.projectId), inArray(notifications.orgId, noProjectPick))!);
  if (filters.orgIds !== undefined || filters.projectIds !== undefined || filters.noProjectOrgIds !== undefined) {
    where.push(or(...scopes) ?? sql`false`);
  }
  if (filters.types) {
    const wanted = new Set(filters.types);
    const kinds = (Object.entries(NOTIFICATION_KIND_GROUP) as [NotificationKind, string | null][])
      .filter(([kind, group]) => (kind === "goal_achieved" ? wanted.has("goal_achieved") : group !== null && wanted.has(group)))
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
 * The viewer's notifications across every workspace they belong to, newest first — each scope pick
 * (workspace, project, a workspace's no-project notices) adds its rows: union, never intersection.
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
export async function notificationProjects(viewer: Viewer, orgIds: string[]): Promise<{ id: string; name: string; orgId: string; orgName: string }[]> {
  return db
    .selectDistinct({ id: projects.id, name: projects.name, orgId: projects.orgId, orgName: organizations.name })
    .from(notifications)
    .innerJoin(projects, eq(projects.id, notifications.projectId))
    .innerJoin(organizations, eq(organizations.id, projects.orgId))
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
