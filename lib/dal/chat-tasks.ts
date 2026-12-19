import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/db";
import { chatMessages, taskUpdates } from "@/db/schema";
import { GuardError } from "@/lib/action-result";
import { roomPattern } from "@/lib/chat";
import { chatTaskText, type ChatTags } from "@/lib/chat-tasks";
import { LIMITS } from "@/lib/limits";
import { canChat, type Viewer } from "@/lib/permissions";
import { cappedText, requiredText } from "@/lib/sanitize";
import { requireViewer } from "@/lib/viewer";
import { postChat, quotedMessages, referencedTasks, resolveRoom } from "./chat";

export const chatScope = z.object({ orgId: z.string().min(1), userId: z.string().min(1), room: z.string().regex(roomPattern) });
export const commentReply = chatScope.extend({ messageId: z.number().int().positive(), clientId: z.uuid() });

// Called with the task locked. Only a comment card in this exact DM can be a reply target.
// A retry of a committed send must not create another comment or send more notifications.
export async function commentReplyTarget(tx: Tx, viewer: Viewer, taskId: string, reply: z.infer<typeof commentReply>) {
  const room = await resolveRoom(viewer, reply.room, tx);
  if (!room.recipientId) throw new GuardError("forbidden");
  const [source] = await tx.select({ id: chatMessages.id }).from(chatMessages)
    .innerJoin(taskUpdates, eq(taskUpdates.id, chatMessages.commentId))
    .where(and(room.filter, eq(chatMessages.id, reply.messageId), eq(chatMessages.taskId, taskId),
      eq(taskUpdates.taskId, taskId), eq(taskUpdates.kind, "comment")));
  if (!source) throw new GuardError("not_found", "That task comment is no longer available in this chat.");
  const [sent] = await tx.select({ replyToId: chatMessages.replyToId, commentId: chatMessages.commentId }).from(chatMessages)
    .where(and(eq(chatMessages.orgId, viewer.orgId), eq(chatMessages.senderId, viewer.userId), eq(chatMessages.clientId, reply.clientId)));
  if (!sent) return room.recipientId;
  if (sent.replyToId === source.id && sent.commentId) return null;
  throw new GuardError("conflict");
}

// Recipients come from validateAssignment (new tags) or commentReplyTarget (one reply).
export async function shareComment(tx: Tx, viewer: Viewer, taskId: string, commentId: string, recipients: string[], now: Date, reply?: z.infer<typeof commentReply>) {
  const rows = recipients.filter((id) => id !== viewer.userId).map((recipientId) => ({
    orgId: viewer.orgId, senderId: viewer.userId, recipientId, taskId, commentId, body: "", createdAt: now,
    replyToId: reply?.messageId, clientId: reply?.clientId,
  }));
  if (rows.length) await tx.insert(chatMessages).values(rows);
}
export const chatPost = z.object({
  body: cappedText(LIMITS.chatMessage),
  taskId: z.string().min(1).max(100).nullable(),
  replyToId: z.number().int().positive().nullish(),
  clientId: z.uuid().optional(),
}).refine((data) => data.body || data.taskId, "Write a message or attach a task.");

export const conversion = chatScope.extend({
  source: z.union([z.object({ messageId: z.number().int().positive() }), chatPost.safeExtend({ clientId: z.uuid() })]),
  preview: z.object({ title: requiredText(1, LIMITS.taskTitle, "Give the task a title."), description: cappedText(LIMITS.taskDescription) }).optional(),
});

export async function chatViewer(input: z.infer<typeof chatScope>) {
  const viewer = await requireViewer();
  if (!canChat(viewer) || viewer.orgId !== input.orgId || viewer.userId !== input.userId) throw new GuardError("forbidden");
  return viewer;
}

// Lock the exact source message in the caller's transaction, before creating any work.
// A retry or a second participant clicking Make a task cannot create a second task.
export async function prepareConversion(tx: Tx, viewer: Viewer, input: z.infer<typeof conversion>, tags: ChatTags | null) {
  const room = await resolveRoom(viewer, input.room, tx);
  const { source, preview } = input;
  if (room.recipientId && !preview) throw new GuardError("forbidden", "Review the private message before creating a workspace task.");
  let messageId: number;
  if ("messageId" in source) messageId = source.messageId;
  else {
    if (!tags?.makeTask) throw new GuardError("conflict", "Include @task to create a task when sending.");
    messageId = (await postChat(tx, viewer, room, source, tags)).id;
  }
  const [message] = await tx.select().from(chatMessages)
    .where(and(room.filter, eq(chatMessages.id, messageId))).for("update");
  if (!message) throw new GuardError("not_found");
  if (message.commentId) throw new GuardError("conflict", "Open the comment on the task to make a task from it.");
  if (message.createdTaskId) throw new GuardError("conflict", "This message already has a task.");
  const [reply] = message.replyToId ? await quotedMessages(tx, room, [message.replyToId]) : [];
  const ids = [message.taskId, reply?.taskId].filter((id) => id != null);
  const tasks = await referencedTasks(tx, viewer, room, ids);
  const ref = (id: string | null) => tasks.find((task) => task.id === id) ?? null;
  const text = room.recipientId && preview ? preview : chatTaskText({
    ...message, task: ref(message.taskId), quote: reply ? { ...reply, task: ref(reply.taskId) } : null,
  });
  const assigned = room.recipientId ? [viewer.userId, room.recipientId] : [
    ...(message.tags?.people ?? []),
    ...tasks.flatMap((task) => task.assignees.map((p) => p.id)),
    ...(reply ? [reply.senderId] : []),
  ];
  return {
    messageId, room,
    fields: {
      ...text,
      projectId: room.projectId ?? (input.room === "workspace" ? message.tags?.projectId ?? "" : ""),
      assigneeIds: assigned.length ? [...new Set(assigned)] : [message.senderId],
      dueDate: message.tags?.dueDate ?? "", dueTime: message.tags?.dueTime ?? "",
    },
  };
}

export async function markConverted(tx: Tx, viewer: Viewer, messageId: number, taskId: string) {
  await tx.update(chatMessages).set({ createdTaskId: taskId })
    .where(and(eq(chatMessages.orgId, viewer.orgId), eq(chatMessages.id, messageId)));
}
