import "server-only";
import { inArray } from "drizzle-orm";
import { after } from "next/server";
import { db } from "@/db";
import { appOrigin } from "@/lib/app-url";
import { goals, notifications, tasks, users } from "@/db/schema";
import type { NotificationKind } from "@/lib/constants";
import { getPreferencesFor } from "@/lib/dal/notifications";
import { DEFAULT_PREFERENCES, NOTIFICATION_KIND_GROUP, preferenceKey } from "@/lib/constants";
import { log } from "@/lib/log";
import { dispatchDevicePush } from "@/lib/push/delivery";
import { sendMail } from "@/lib/mail";
import { notificationEmail } from "@/lib/mail/templates";

// In-app notifications plus an optional email, for the handful of events worth interrupting someone for.
// Actions collect notices while they run and dispatch them once the transaction has committed, so a
// rolled-back change never notifies anyone.

export type Notice = {
  orgId: string;
  actorId: string;
  recipients: string[];
  kind: NotificationKind;
  title: string;
  body?: string | null;
  /** App path the notification opens. */
  href: string;
};



/** The `/tasks/<id>` or `/goals/<id>` a notice links to (an `#anchor` is allowed). */
function hrefTarget(href: string): { table: "task" | "goal"; id: string } | null {
  const match = /^\/(tasks|goals)\/([\w-]+)/.exec(href);
  return match ? { table: match[1] === "tasks" ? "task" : "goal", id: match[2] } : null;
}

/** The project each href points into, so the row can be filtered by it; notices about nothing sit under no project. */
async function projectsForHrefs(hrefs: string[]): Promise<Map<string, string | null>> {
  const taskIds = new Set<string>();
  const goalIds = new Set<string>();
  for (const href of hrefs) {
    const target = hrefTarget(href);
    if (target?.table === "task") taskIds.add(target.id);
    if (target?.table === "goal") goalIds.add(target.id);
  }
  const projectOf = new Map<string, string | null>();
  if (taskIds.size > 0) {
    for (const row of await db.select({ id: tasks.id, projectId: tasks.projectId }).from(tasks).where(inArray(tasks.id, [...taskIds]))) {
      projectOf.set(`/tasks/${row.id}`, row.projectId);
    }
  }
  if (goalIds.size > 0) {
    for (const row of await db.select({ id: goals.id, projectId: goals.projectId }).from(goals).where(inArray(goals.id, [...goalIds]))) {
      projectOf.set(`/goals/${row.id}`, row.projectId);
    }
  }
  return projectOf;
}

/**
 * Writes the in-app rows a recipient's preferences allow and sends the emails after the response, each
 * channel according to the recipient's switches. A group with its in-app switch off writes no row, so
 * the bell, the unread count, device push and the chime all stay silent for it.
 */
export async function dispatch(notices: Notice[]): Promise<void> {
  const candidates = notices.flatMap((notice) =>
    [...new Set(notice.recipients)]
      .filter((userId) => userId !== notice.actorId)
      .map((userId) => ({ userId, orgId: notice.orgId, kind: notice.kind, title: notice.title, body: notice.body ?? null, href: notice.href })),
  );
  if (candidates.length === 0) return;
  const preferences = await getPreferencesFor([...new Set(candidates.map((row) => row.userId))]);
  const rows = candidates.filter((row) => {
    const group = NOTIFICATION_KIND_GROUP[row.kind as NotificationKind];
    return group === null || (preferences.get(row.userId) ?? DEFAULT_PREFERENCES)[preferenceKey(group, "inApp")] !== false;
  });
  if (rows.length === 0) return;
  const projects = await projectsForHrefs([...new Set(rows.map((row) => row.href))]);
  const rowsWithProject = rows.map((row) => {
    const target = hrefTarget(row.href);
    const projectId = target ? (projects.get(`/${target.table === "task" ? "tasks" : "goals"}/${target.id}`) ?? null) : null;
    return { ...row, projectId };
  });
  let inserted: { id: string; userId: string; orgId: string }[];
  try {
    inserted = await db.insert(notifications).values(rowsWithProject).returning({ id: notifications.id, userId: notifications.userId, orgId: notifications.orgId });
  } catch (error) {
    log.error("notify.insert_failed", { error: error instanceof Error ? error.message : String(error) });
    return;
  }
  after(() => dispatchDevicePush(inserted));
  after(async () => {
    try {
      const recipients = await db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(inArray(users.id, [...new Set(candidates.map((row) => row.userId))]));
      for (const row of candidates) {
        const recipient = recipients.find((each) => each.id === row.userId);
        if (!recipient?.email) continue;
        const group = NOTIFICATION_KIND_GROUP[row.kind as NotificationKind];
        if (group === null || !preferences.get(row.userId)?.[preferenceKey(group, "email")]) continue;
        await sendMail(notificationEmail({ to: recipient.email, title: row.title, body: row.body, url: `${appOrigin()}${row.href}` }));
      }
    } catch (error) {
      log.error("notify.email_failed", { error: error instanceof Error ? error.message : String(error) });
    }
  });
}
