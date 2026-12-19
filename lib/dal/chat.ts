import "server-only";
import { and, asc, count, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { chatMessages as messages, chatReads, goals, projects, tasks, users } from "@/db/schema";
import { GuardError } from "@/lib/action-result";
import { ALL_FEED_KINDS } from "@/lib/activity/types";
import { CHAT_PAGE, TRAY_PAGE, roomPattern, roomTarget, type ChatActivity, type ChatComment, type ChatSummary, type Thread } from "@/lib/chat";
import { canChat, canChatWith, canEditTask, canUpdateProgress, type Viewer } from "@/lib/permissions";
import { chatTargets, parseChatTags, type ChatTags } from "@/lib/chat-tasks";
import { codeRedFrozen } from "@/lib/tasks/code-red";
import { projectOptions } from "./projects";
import { DEFAULT_FILTERS } from "@/lib/tasks/filters";
import { nameOf } from "@/lib/tasks/people";
import { dayKey } from "@/lib/time";
import { findMembership } from "./orgs";
import { commentReferences } from "./history";
import { taskOpenSql } from "./statuses";
import { populateGroupControls } from "./task-groups";
import { assigneesJson, filterConditions, liveOnly, localOnly, recentActivity, selectList, taskLabelSql, taskPeople, toListItem } from "./tasks";

// Direct keys are relative to the current viewer. Never accept the sender or workspace from a room URL.
export async function resolveRoom(viewer: Viewer, key: string, handle: Tx | typeof db = db) {
  if (!canChat(viewer) || !roomPattern.test(key)) throw new GuardError("forbidden");
  const projectId = key.startsWith("project:") ? roomTarget(key) : null;
  const recipientId = key.startsWith("direct:") ? roomTarget(key) : null;
  if (projectId) {
    const [project] = await handle.select({ id: projects.id }).from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.orgId, viewer.orgId)));
    if (!project) throw new GuardError("not_found");
  }
  if (recipientId) {
    const member = await findMembership(handle, viewer.orgId, recipientId);
    if (!member || !canChatWith(viewer, { orgId: viewer.orgId, userId: recipientId, role: member.role })) {
      throw new GuardError("not_found");
    }
  }
  const filter = and(eq(messages.orgId, viewer.orgId), recipientId ? or(
    and(eq(messages.senderId, viewer.userId), eq(messages.recipientId, recipientId)),
    and(eq(messages.senderId, recipientId), eq(messages.recipientId, viewer.userId)),
  ) : and(isNull(messages.recipientId), projectId ? eq(messages.projectId, projectId) : isNull(messages.projectId)));
  return { projectId, recipientId, filter };
}
export type ResolvedRoom = Awaited<ReturnType<typeof resolveRoom>>;

export async function chatSummaries(viewer: Viewer): Promise<ChatSummary[]> {
  if (!canChat(viewer)) throw new GuardError("forbidden");
  const me = viewer.userId;
  // Scope before ranking so neither unread counts nor previews reveal another pair's messages.
  const rows = await db.execute<ChatSummary>(sql`
    with visible as (
      select m.id, m.sender_id, m.created_at,
        case when m.comment_id is null then m.body
             when m.reply_to_id is not null then 'Replied on a task'
             when m.sender_id=${me} then 'Tagged in a task comment'
             else 'Tagged you in a task comment' end as body,
        case when m.recipient_id is not null then 'direct:' || peer.user_id
             when m.project_id is not null then 'project:' || m.project_id
             else 'workspace' end as room
      from chat_messages m
      left join organization_members peer on peer.org_id=m.org_id and peer.role <> 'stakeholder'
        and peer.user_id=case when m.sender_id=${me} then m.recipient_id else m.sender_id end
      where m.org_id=${viewer.orgId} and (m.recipient_id is null or
        (peer.user_id is not null and (m.recipient_id=${me} or m.sender_id=${me})))
    ), latest as (
      select distinct on (v.room) v.room, v.id, v.sender_id, v.created_at, left(v.body, 120) as preview,
        (count(*) filter (where v.sender_id <> ${me} and v.id > coalesce(r.last_id, 0))
          over (partition by v.room))::int as unread
      from visible v left join chat_reads r on r.org_id=${viewer.orgId} and r.user_id=${me} and r.room=v.room
      order by v.room, v.id desc
    )
    select l.room, l.id, l.sender_id as "senderId", coalesce(u.name, u.email) as author,
      coalesce(nullif(l.preview, ''), 'Shared a task') as preview, l.created_at as "sentAt", l.unread
    from latest l join users u on u.id=l.sender_id order by l.id desc`);
  return rows.rows;
}

const card = {
  id: tasks.id, title: taskLabelSql, status: tasks.status, projectId: tasks.projectId, project: projects.name,
  due: tasks.dueDate, dueTime: tasks.dueTime, priority: tasks.priority,
};

function taskScope(viewer: Viewer, room: ResolvedRoom) {
  return and(eq(tasks.orgId, viewer.orgId), liveOnly, room.projectId ? eq(tasks.projectId, room.projectId) : undefined);
}

// Both the timeline and conversion read quotes through the same room predicate, including the DM pair.
export async function quotedMessages(handle: Tx | typeof db, room: ResolvedRoom, ids: number[]) {
  if (!ids.length) return [];
  return handle.select({
    id: messages.id, senderId: messages.senderId, author: sql<string>`coalesce(${users.name}, ${users.email})`,
    body: messages.body, taskId: messages.taskId, commentId: messages.commentId,
  }).from(messages).innerJoin(users, eq(users.id, messages.senderId))
    .where(and(room.filter, inArray(messages.id, ids)));
}

export async function referencedTasks(handle: Tx | typeof db, viewer: Viewer, room: ResolvedRoom, ids: string[], includeLocal = false) {
  if (!ids.length) return [];
  return handle.select({
    ...card, assignees: assigneesJson, createdBy: tasks.createdBy, proposalStatus: tasks.proposalStatus,
    codeRed: tasks.codeRed, projectCodeRedMode: projects.codeRedMode, workflowPolicyId: tasks.workflowPolicyId,
  }).from(tasks).leftJoin(projects, and(eq(projects.id, tasks.projectId), eq(projects.orgId, viewer.orgId)))
    .where(and(eq(tasks.orgId, viewer.orgId), inArray(tasks.id, ids),
      includeLocal ? or(liveOnly, localOnly(viewer)) : liveOnly,
      room.projectId ? eq(tasks.projectId, room.projectId) : undefined));
}

export async function chatCards(handle: Tx | typeof db, viewer: Viewer, room: ResolvedRoom, ids: string[]) {
  const cards = await referencedTasks(handle, viewer, room, ids, true);
  return new Map(cards.map(({ assignees, createdBy, proposalStatus, workflowPolicyId, ...task }) => {
    const scope = {
      orgId: viewer.orgId, createdBy, proposalStatus, generatedPolicyChild: !!workflowPolicyId, assigneeIds: assignees.map((a) => a.id),
    };
    const editable = !codeRedFrozen(task, viewer) && canEditTask(viewer, scope);
    return [task.id, { ...task, assigned: assignees.map((a) => nameOf(a)), editable, canComment: canUpdateProgress(viewer, scope), local: proposalStatus === "local" }];
  }));
}

// Only ids from messages and quotes already scoped to this pair. Recheck task visibility on every read.
async function linkedComments(viewer: Viewer, room: ResolvedRoom, ids: string[]) {
  const comments = new Map<string, { taskId: string; body: string; detail: ChatComment }>();
  if (!room.recipientId || !ids.length) return comments;
  const rows = await db.execute<{
    id: string; task_id: string; body: string; author: string; resolved: boolean; waiting: boolean;
    mentions: ChatComment["mentions"] | null; link_mentions: ChatComment["links"] | null; images: ChatComment["images"] | null;
  }>(sql`
    select u.id, u.task_id, u.body, coalesce(a.name, a.email) as author, u.resolved_at is not null as resolved,
      exists(select 1 from tasks lt where lt.source_comment_id = u.id and lt.org_id = t.org_id
        and (lt.proposal_status is null or lt.proposal_status = 'approved') and ${taskOpenSql("lt")}) as waiting,
      ${commentReferences}
    from task_updates u join tasks t on t.id = u.task_id join users a on a.id = u.author_id
    where t.org_id = ${viewer.orgId} and (t.proposal_status is null or t.proposal_status = 'approved')
      and u.kind = 'comment' and u.id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
  for (const { id, task_id, body, author, resolved, waiting, mentions, link_mentions, images } of rows.rows) {
    comments.set(id, { taskId: task_id, body, detail: {
      id, author, resolved, waiting, mentions: mentions ?? [], links: link_mentions ?? [], images: images ?? [],
    } });
  }
  return comments;
}

export async function chatThread(viewer: Viewer, room: ResolvedRoom, activity: boolean, before?: { at: string; id: string | number }): Promise<Thread> {
  // Newest first, messages before activity on ties. Both cursors use the precision of the ISO timestamps.
  const at = sql`date_trunc('milliseconds', ${messages.createdAt})`;
  const previous = before && sql`(${at}, ${messages.id}) < (${before.at}::timestamptz, ${typeof before.id === "number" ? before.id : 0})`;
  const [rows, events] = await Promise.all([
    db.select({
      id: messages.id, senderId: messages.senderId, author: sql<string>`coalesce(${users.name}, ${users.email})`,
      image: users.image, body: messages.body, sentAt: messages.createdAt, taskId: messages.taskId,
      tags: messages.tags, replyToId: messages.replyToId, createdTaskId: messages.createdTaskId, commentId: messages.commentId,
    }).from(messages).innerJoin(users, eq(users.id, messages.senderId))
      .where(and(room.filter, previous))
      .orderBy(desc(at), desc(messages.id)).limit(CHAT_PAGE + 1),
    activity ? recentActivity(viewer, CHAT_PAGE + 1, undefined, room.projectId ?? "", {
      kinds: ALL_FEED_KINDS,
      directPeer: room.recipientId ?? undefined,
      before: before && { at: before.at, id: typeof before.id === "string" ? before.id : null },
    }) : [],
  ]);
  const changes = events.map((event): ChatActivity => ({
    type: "activity", id: event.id, kind: event.kind, sentAt: event.at, actorId: event.actor.id,
    author: nameOf(event.actor), verb: event.verb, title: event.task.title, href: event.href,
  }));
  // A stable merge preserves each source's id order. Fetch task cards only for messages on this page.
  const entries = [
    ...rows.map((row) => ({ ...row, type: "message" as const, sentAt: row.sentAt.toISOString() })),
    ...changes,
  ].sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  const batch = entries.slice(0, CHAT_PAGE).reverse();
  const posts = batch.filter((row) => row.type === "message");
  const quotes = await quotedMessages(db, room, posts.flatMap((row) => row.replyToId ? [row.replyToId] : []));
  const ids = [...posts.flatMap((row) => [row.taskId, row.createdTaskId]), ...quotes.map((row) => row.taskId)];
  const commentIds = [...new Set([...posts, ...quotes].map((row) => row.commentId).filter((id) => id !== null))];
  const [byId, comments] = await Promise.all([
    chatCards(db, viewer, room, ids.filter((id) => id !== null)),
    linkedComments(viewer, room, commentIds),
  ]);
  const reference = (id: string | null) => {
    const task = id && byId.get(id);
    return task && !task.local ? task : null;
  };
  const linked = (commentId: string | null, taskId: string | null) => {
    const comment = commentId ? comments.get(commentId) : null;
    return comment && comment.taskId === taskId && reference(taskId) ? comment : null;
  };
  const replies = new Map(quotes.map(({ id, author, body, taskId, commentId }) => {
    const comment = linked(commentId, taskId);
    return [id, { id, author: comment?.detail.author ?? author, body: comment ? comment.body || "Image" : body, task: reference(taskId) }];
  }));
  return {
    activity,
    more: entries.length > CHAT_PAGE,
    items: batch.map((entry) => {
      if (entry.type === "activity") return entry;
      const { replyToId, createdTaskId, commentId, ...row } = entry;
      const comment = linked(commentId, row.taskId);
      return { ...row, body: comment?.body ?? row.body, comment: commentId ? comment?.detail ?? "unavailable" : null,
        task: reference(row.taskId), quote: replyToId ? replies.get(replyToId) ?? null : null,
        converted: !!createdTaskId, createdTask: createdTaskId ? byId.get(createdTaskId) ?? null : null };
    }),
  };
}

export async function trayTasks(viewer: Viewer, room: ResolvedRoom, mine: boolean, search: string, offset: number) {
  // Use the List's search and assignment rules, but only show shareable work in this conversation.
  const where = and(...filterConditions(viewer, {
    ...DEFAULT_FILTERS, q: search.trim(), project: room.projectId ?? "",
    assignee: room.recipientId ? (mine ? "me" : room.recipientId) : "",
  }, dayKey(new Date(), viewer.timezone), liveOnly));
  const [rows, [summary]] = await Promise.all([
    selectList().where(where).orderBy(desc(tasks.createdAt), asc(tasks.id)).limit(TRAY_PAGE).offset(offset),
    db.select({ total: count() }).from(tasks).leftJoin(goals, eq(goals.id, tasks.goalId)).where(where),
  ]);
  const items = rows.map((row) => toListItem(row, viewer));
  await populateGroupControls(viewer, items.map((task) => task.group));
  return { items, total: summary.total };
}

export async function tagsForPost(viewer: Viewer, key: string, body: string): Promise<ChatTags> {
  const [people, projects] = await Promise.all([
    !key.startsWith("direct:") && body.includes("@") ? taskPeople(viewer) : [],
    key === "workspace" && body.includes("#") ? projectOptions(viewer) : [],
  ]);
  return parseChatTags(body, chatTargets(people, projects), dayKey(new Date(), viewer.timezone));
}

export async function postChat(tx: Tx, viewer: Viewer, room: ResolvedRoom, post: {
  body: string; taskId: string | null; replyToId?: number | null; clientId?: string;
}, tags: ChatTags) {
  const { body, taskId, replyToId, clientId } = post;
  if (replyToId && !(await quotedMessages(tx, room, [replyToId])).length) throw new GuardError("not_found", "That message is unavailable.");
  if (taskId) {
    const [row] = await tx.select({ id: tasks.id }).from(tasks)
      .where(and(taskScope(viewer, room), eq(tasks.id, taskId))).for("share");
    if (!row) throw new GuardError("conflict", "Only live tasks in this conversation’s scope can be shared.");
  }
  const [sent] = await tx.insert(messages).values({
    orgId: viewer.orgId, senderId: viewer.userId, recipientId: room.recipientId, projectId: room.projectId, taskId, body, tags, replyToId, clientId,
  }).onConflictDoNothing().returning({ id: messages.id });
  if (sent) return sent;
  if (clientId) {
    const [existing] = await tx.select({ id: messages.id }).from(messages)
      .where(and(room.filter, eq(messages.senderId, viewer.userId), eq(messages.clientId, clientId)));
    if (existing) return existing;
  }
  throw new GuardError("conflict");
}

export async function markChatRead(tx: Tx, viewer: Viewer, room: ResolvedRoom, key: string, lastId: number) {
  const [row] = await tx.select({ id: messages.id }).from(messages).where(and(room.filter, eq(messages.id, lastId)));
  if (!row) throw new GuardError("not_found");
  await tx.insert(chatReads).values({ userId: viewer.userId, orgId: viewer.orgId, room: key, lastId })
    .onConflictDoUpdate({
      target: [chatReads.orgId, chatReads.userId, chatReads.room],
      set: { lastId: sql`greatest(${chatReads.lastId}, ${lastId})` },
    });
}
