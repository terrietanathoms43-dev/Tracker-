"use server";

import { z } from "zod";
import { db } from "@/db";
import { GuardError, ok, runAction, type ActionResult } from "@/lib/action-result";
import { claimEditLock, releaseEditLock, type EditLockHolder } from "@/lib/dal/edit-locks";
import { getTask } from "@/lib/dal/tasks";
import { canEditTask, canReadTask, canUpdateProgress } from "@/lib/permissions";
import { requireViewer } from "@/lib/viewer";

// A task page claiming, renewing and letting go of the task's edit access (lib/dal/edit-locks.ts, 2026-12-05). Only a
// person who could change the task claims it; the answer says who holds it afterwards, so the page knows whether its
// fields are open to this person. Nothing here refreshes the page: the page decides when it needs to.

const schema = z.object({ taskId: z.string().min(1).max(64) });

/** Claims (or renews) the task's edit access; returns whoever holds it now. */
export async function claimTaskEdit(input: z.input<typeof schema>): Promise<ActionResult<{ holder: EditLockHolder | null }>> {
  return runAction("tasks.edit_lock", schema, input, async (data) => {
    const viewer = await requireViewer();
    const found = await getTask(viewer, data.taskId);
    if (found === null || !canReadTask(viewer, found.scope)) throw new GuardError("not_found");
    if (!canEditTask(viewer, found.scope) && !canUpdateProgress(viewer, found.scope)) throw new GuardError("forbidden");
    const holder = await db.transaction((tx) => claimEditLock(tx, viewer, data.taskId));
    return ok({ holder });
  });
}

/** Lets the viewer's edit access go, when they leave the page. */
export async function releaseTaskEdit(input: z.input<typeof schema>): Promise<ActionResult> {
  return runAction("tasks.edit_unlock", schema, input, async (data) => {
    const viewer = await requireViewer();
    await db.transaction((tx) => releaseEditLock(tx, viewer, data.taskId));
    return ok(undefined);
  });
}
