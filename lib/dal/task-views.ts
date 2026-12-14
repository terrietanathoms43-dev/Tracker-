import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { taskViews } from "@/db/schema";
import type { Viewer } from "@/lib/permissions";

// When each person last opened each task (2026-12-14, the owner's ticket): the lists' "Recently viewed" grouping
// (lib/dal/task-list.ts) and the ⌘K palette's Recent list (`viewedTasks`, lib/dal/tasks.ts) read it, so both are the
// same on every device. The task page records a view after it has rendered, for readers only.

/** How many tasks each person's history keeps per workspace; older views fall into "Older" with the never-opened. */
export const TASK_VIEWS_KEPT = 100;

/** The viewer opened the task now: its row moves to the top, and the history keeps its newest TASK_VIEWS_KEPT. */
export async function recordTaskView(viewer: Viewer, taskId: string): Promise<void> {
  const now = new Date();
  await db
    .insert(taskViews)
    .values({ userId: viewer.userId, taskId, orgId: viewer.orgId, viewedAt: now })
    .onConflictDoUpdate({ target: [taskViews.userId, taskViews.taskId], set: { viewedAt: now, orgId: viewer.orgId } });
  await db.execute(sql`
    delete from task_views v
    where v.user_id = ${viewer.userId} and v.org_id = ${viewer.orgId}
      and v.task_id not in (
        select k.task_id from task_views k where k.user_id = ${viewer.userId} and k.org_id = ${viewer.orgId}
        order by k.viewed_at desc limit ${TASK_VIEWS_KEPT}
      )`);
}

/** The viewer's last view of the task in the outer query, or null: `alias` is the outer tasks table's name. */
export const viewedAtSql = (viewer: Viewer, alias = "tasks") =>
  sql`(select v.viewed_at from task_views v where v.user_id = ${viewer.userId} and v.task_id = ${sql.raw(`"${alias}"`)}.id)`;
