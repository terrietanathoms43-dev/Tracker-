import "server-only";
import { and, eq, inArray, isNull, lt, notInArray, or } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { taskAttachments, tasks } from "@/db/schema";
import type { ImageInfo } from "@/lib/attachments/image";
import { attachmentRefsIn, rewriteAttachmentRefs } from "@/lib/attachments/refs";
import { GuardError } from "@/lib/action-result";
import { LIMITS } from "@/lib/limits";
import { canCreateTask, canReadTask, canUpdateProgress, type Viewer } from "@/lib/permissions";
import { lockTask } from "./tasks";

// Images pasted into comments (2026-12-14) or into a task's description (2026-12-15). Uploaded on paste with
// nothing posted yet — a comment's rows wait on `update_id`, a description's on `task_id` (a draft until the
// task exists to claim them) — claimed when the comment posts or the task saves, served to anyone who can read
// the task. Unposted ones go after a day. A task made from a comment carries the comment's images by copying
// the rows into the new task's description.

const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/** Unposted images the workspace abandoned: unclaimed comment uploads, and description drafts never saved. */
const staleUnposted = (now: Date) =>
  and(isNull(taskAttachments.updateId), or(isNull(taskAttachments.taskId), eq(taskAttachments.kind, "comment")), lt(taskAttachments.createdAt, new Date(now.getTime() - STALE_AFTER_MS)));

/**
 * Stores one uploaded image for a task the viewer may comment on (the same check as addComment). Deletes the
 * workspace's abandoned uploads that were never posted within a day first, so abandoned pastes never pile up.
 */
export async function storeAttachment(viewer: Viewer, taskId: string, image: ImageInfo, bytes: Buffer, now = new Date()) {
  return db.transaction(async (tx) => {
    const locked = await lockTask(tx, viewer.orgId, taskId);
    if (locked === null) throw new GuardError("not_found");
    if (!canUpdateProgress(viewer, locked.scope)) throw new GuardError("forbidden");
    await tx.delete(taskAttachments).where(and(eq(taskAttachments.orgId, viewer.orgId), staleUnposted(now)));
    const [row] = await tx
      .insert(taskAttachments)
      .values({ orgId: viewer.orgId, taskId, kind: "comment", uploadedBy: viewer.userId, contentType: image.type, byteSize: bytes.length, width: image.width, height: image.height, data: bytes, createdAt: now })
      .returning({ id: taskAttachments.id, width: taskAttachments.width, height: taskAttachments.height });
    return row;
  });
}

/**
 * Stores one image for a description that has no task yet (the New task form), as the viewer's draft. Whoever may
 * create tasks may hold drafts; createTask and the description editor claim them through the refs in the text.
 */
export async function storeDraftAttachment(viewer: Viewer, image: ImageInfo, bytes: Buffer, now = new Date()) {
  if (!canCreateTask(viewer)) throw new GuardError("forbidden");
  return db.transaction(async (tx) => {
    await tx.delete(taskAttachments).where(and(eq(taskAttachments.orgId, viewer.orgId), staleUnposted(now)));
    const [row] = await tx
      .insert(taskAttachments)
      .values({ orgId: viewer.orgId, taskId: null, kind: "task", uploadedBy: viewer.userId, contentType: image.type, byteSize: bytes.length, width: image.width, height: image.height, data: bytes, createdAt: now })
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
      kind: taskAttachments.kind,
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
  // Before it is posted, a comment's image is its uploader's alone (it sits in their comment box). A task's image
  // posts with the task itself.
  if (row.updateId === null && row.kind === "comment" && row.uploadedBy !== viewer.userId) return null;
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

/**
 * Settles the `/api/attachments/<id>` refs in a task's description against the task itself (createTask and the
 * description editor, inside their transaction): the viewer's own drafts are claimed, an image referenced from
 * another task the viewer can read is copied onto this one (the ref rewrites to the copy — this is how a task
 * made from a comment carries its pictures), and task images no longer referenced are dropped. Refs that resolve
 * to nothing claimable stay as typed — who sees them still falls to the image's own read check. New claims and
 * copies stop at LIMITS.attachmentsPerTask refs; the task's own images stay as long as the text names them.
 */
export async function settleTaskImages(tx: Tx, viewer: Viewer, taskId: string, description: string, now = new Date()) {
  const refs = attachmentRefsIn(description);
  const found =
    refs.length === 0
      ? []
      : await tx
          .select()
          .from(taskAttachments)
          .where(and(inArray(taskAttachments.id, refs), eq(taskAttachments.orgId, viewer.orgId)));
  const byId = new Map(found.map((row) => [row.id, row]));

  // The task's own images stay while the text still names them — even past the cap.
  const kept = new Set(found.filter((row) => row.taskId === taskId && row.kind === "task").map((row) => row.id));
  const rename = new Map<string, string>();
  for (const ref of refs.slice(0, LIMITS.attachmentsPerTask)) {
    const row = byId.get(ref);
    if (!row || kept.has(row.id)) continue;
    // The viewer's own description draft: claim it.
    if (row.taskId === null && row.kind === "task" && row.uploadedBy === viewer.userId) {
      await tx.update(taskAttachments).set({ taskId }).where(eq(taskAttachments.id, row.id));
      kept.add(row.id);
      continue;
    }
    // An image living on another task: copy it here when the viewer may read the source (a posted comment image,
    // or another task's image). Unposted uploads and unreadable tasks refuse — the ref stays a plain link.
    if (row.taskId === null || (row.kind === "comment" && row.updateId === null)) continue;
    const [source] = await tx
      .select({ orgId: tasks.orgId, createdBy: tasks.createdBy, approverId: tasks.approverId, proposalStatus: tasks.proposalStatus })
      .from(tasks)
      .where(eq(tasks.id, row.taskId));
    if (!source || !canReadTask(viewer, { orgId: source.orgId, createdBy: source.createdBy, approverId: source.approverId, proposalStatus: source.proposalStatus, assigneeIds: [] })) continue;
    const [copy] = await tx
      .insert(taskAttachments)
      .values({
        orgId: viewer.orgId,
        taskId,
        kind: "task",
        uploadedBy: row.uploadedBy,
        contentType: row.contentType,
        byteSize: row.byteSize,
        width: row.width,
        height: row.height,
        data: row.data,
        createdAt: now,
      })
      .returning({ id: taskAttachments.id });
    rename.set(ref, copy.id);
    kept.add(copy.id);
  }
  const unreferenced = and(eq(taskAttachments.orgId, viewer.orgId), eq(taskAttachments.taskId, taskId), eq(taskAttachments.kind, "task"));
  await tx.delete(taskAttachments).where(kept.size === 0 ? unreferenced : and(unreferenced, notInArray(taskAttachments.id, [...kept])));
  return rename.size === 0 ? description : rewriteAttachmentRefs(description, (id) => rename.get(id) ?? id);
}
