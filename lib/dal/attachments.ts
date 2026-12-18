import "server-only";
import { and, eq, inArray, isNull, lt } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { taskAttachments, tasks } from "@/db/schema";
import type { ImageInfo } from "@/lib/attachments/image";
import { GuardError } from "@/lib/action-result";
import { LIMITS } from "@/lib/limits";
import { canReadTask, canUpdateProgress, type Viewer } from "@/lib/permissions";
import { lockTask } from "./tasks";

// Images pasted into comments (2026-12-14). Uploaded on paste with no comment yet (update_id null), claimed by the
// comment when it is posted, served to anyone who can read the task. Unposted ones go after a day.

const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Stores one uploaded image for a task the viewer may comment on (the same check as addComment). Deletes the
 * viewer's own uploads that were never posted within a day first, so abandoned pastes never pile up.
 */
export async function storeAttachment(viewer: Viewer, taskId: string, image: ImageInfo, bytes: Buffer, now = new Date()) {
  return db.transaction(async (tx) => {
    const locked = await lockTask(tx, viewer.orgId, taskId);
    if (locked === null) throw new GuardError("not_found");
    if (!canUpdateProgress(viewer, locked.scope)) throw new GuardError("forbidden");
    await tx
      .delete(taskAttachments)
      .where(and(eq(taskAttachments.orgId, viewer.orgId), isNull(taskAttachments.updateId), lt(taskAttachments.createdAt, new Date(now.getTime() - STALE_AFTER_MS))));
    const [row] = await tx
      .insert(taskAttachments)
      .values({ orgId: viewer.orgId, taskId, uploadedBy: viewer.userId, contentType: image.type, byteSize: bytes.length, width: image.width, height: image.height, data: bytes, createdAt: now })
      .returning({ id: taskAttachments.id, width: taskAttachments.width, height: taskAttachments.height });
    return row;
  });
}

/** One image's bytes, when the viewer can read its task (a local task stays its maker's); null otherwise. */
export async function readableAttachment(viewer: Viewer, id: string) {
  const [row] = await db
    .select({
      data: taskAttachments.data,
      contentType: taskAttachments.contentType,
      updateId: taskAttachments.updateId,
      uploadedBy: taskAttachments.uploadedBy,
      orgId: tasks.orgId,
      createdBy: tasks.createdBy,
      approverId: tasks.approverId,
      proposalStatus: tasks.proposalStatus,
    })
    .from(taskAttachments)
    .innerJoin(tasks, eq(tasks.id, taskAttachments.taskId))
    .where(and(eq(taskAttachments.id, id), eq(taskAttachments.orgId, viewer.orgId)));
  if (!row) return null;
  if (!canReadTask(viewer, { orgId: row.orgId, createdBy: row.createdBy, approverId: row.approverId, proposalStatus: row.proposalStatus, assigneeIds: [] })) return null;
  // Before it is posted, an image is its uploader's alone (it sits in their comment box).
  if (row.updateId === null && row.uploadedBy !== viewer.userId) return null;
  return { data: row.data, contentType: row.contentType };
}

/**
 * Attaches the images the viewer uploaded for this task to the comment being posted. Every id must be the viewer's
 * own, for this task, and not yet posted; anything else refuses the whole comment.
 */
export async function claimAttachments(tx: Tx, viewer: Viewer, taskId: string, updateId: string, ids: string[]) {
  if (ids.length === 0) return;
  if (ids.length > LIMITS.attachmentsPerComment) throw new GuardError("conflict", `A comment can carry ${LIMITS.attachmentsPerComment} images at most.`);
  const claimed = await tx
    .update(taskAttachments)
    .set({ updateId })
    .where(
      and(
        inArray(taskAttachments.id, ids),
        eq(taskAttachments.orgId, viewer.orgId),
        eq(taskAttachments.taskId, taskId),
        eq(taskAttachments.uploadedBy, viewer.userId),
        isNull(taskAttachments.updateId),
      ),
    )
    .returning({ id: taskAttachments.id });
  if (claimed.length !== ids.length) throw new GuardError("conflict", "An image could not be attached: paste it again.");
}
