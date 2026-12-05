import "server-only";
import { and, eq, gt, lt, or, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { taskEditLocks, users } from "@/db/schema";
import { GuardError } from "@/lib/action-result";
import type { Viewer } from "@/lib/permissions";
import { nameOf } from "@/lib/tasks/people";

// A task's edit access (2026-12-05; table task_edit_locks). The first person able to change a task who opens its page
// claims it (components/tasks/detail/edit-lock.tsx calls actions/edit-locks.ts on arrival, then every HEARTBEAT_MS);
// it lasts LOCK_MS past the last heartbeat, so a closed tab lets it go by itself. While another person holds it,
// `assertNotEditLocked` refuses every change to the task except comments. Scoped to the viewer's workspace in SQL.

/** How long a claim lasts without a heartbeat. */
export const LOCK_MS = 60_000;
/** How often an open page renews its claim (and, when someone else holds it, asks again). */
export const HEARTBEAT_MS = 20_000;

export type EditLockHolder = { id: string; name: string };

/** Who holds the task's edit access now, if anyone does (a lapsed claim is no one's). */
export async function editLockHolder(viewer: Viewer, taskId: string, now = new Date(), tx: Tx | typeof db = db): Promise<EditLockHolder | null> {
  const [row] = await tx
    .select({ id: users.id, name: users.name, email: users.email })
    .from(taskEditLocks)
    .innerJoin(users, eq(users.id, taskEditLocks.userId))
    .where(and(eq(taskEditLocks.taskId, taskId), eq(taskEditLocks.orgId, viewer.orgId), gt(taskEditLocks.expiresAt, now)))
    .limit(1);
  return row ? { id: row.id, name: nameOf(row) } : null;
}

/**
 * Claims the task's edit access for the viewer, or renews their claim: it succeeds when no one holds it, the claim
 * has lapsed, or it is already theirs. Returns whoever holds it afterwards (the viewer, or the person before them).
 */
export async function claimEditLock(tx: Tx, viewer: Viewer, taskId: string, now = new Date()): Promise<EditLockHolder | null> {
  const expiresAt = new Date(now.getTime() + LOCK_MS);
  await tx
    .insert(taskEditLocks)
    .values({
      taskId,
      orgId: viewer.orgId,
      userId: viewer.userId,
      acquiredAt: now,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: taskEditLocks.taskId,
      set: {
        // A renewal keeps when it was first claimed; taking over a lapsed claim starts afresh.
        acquiredAt: sql`case when ${taskEditLocks.userId} = ${viewer.userId} then ${taskEditLocks.acquiredAt} else ${now} end`,
        userId: viewer.userId,
        expiresAt,
      },
      setWhere: and(eq(taskEditLocks.orgId, viewer.orgId), or(eq(taskEditLocks.userId, viewer.userId), lt(taskEditLocks.expiresAt, now))),
    });
  return editLockHolder(viewer, taskId, now, tx);
}

/** Lets the viewer's claim go (they left the page). Someone else's claim is untouched. */
export async function releaseEditLock(tx: Tx, viewer: Viewer, taskId: string): Promise<void> {
  await tx.delete(taskEditLocks).where(and(eq(taskEditLocks.taskId, taskId), eq(taskEditLocks.orgId, viewer.orgId), eq(taskEditLocks.userId, viewer.userId)));
}

/** The words for a refused change while someone else has the task open. */
export const lockedMessage = (holder: EditLockHolder) => `${holder.name} is editing this task right now. You can still comment; other changes wait until they leave it.`;

/** Refuses a change to the task while another person holds its edit access. Comments never call this. */
export async function assertNotEditLocked(tx: Tx, viewer: Viewer, taskId: string, now = new Date()): Promise<void> {
  const holder = await editLockHolder(viewer, taskId, now, tx);
  if (holder !== null && holder.id !== viewer.userId) throw new GuardError("conflict", lockedMessage(holder));
}
