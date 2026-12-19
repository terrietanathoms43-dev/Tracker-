"use server";

import { attachTaskPolicies, deletePolicyChildren, materializePolicies, syncPolicyChildren } from "@/lib/dal/workflow-policies";
import { and, eq, inArray } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { LIMIT_BOUNDS, LIMITS, limitOf } from "@/lib/limits";
import { cappedText, optionalText, requiredLink, requiredText } from "@/lib/sanitize";
import { db, type Tx } from "@/db";
import { notifications, taskLinks, taskUpdates, tasks, users } from "@/db/schema";
import { fail, GuardError, guardMessage, ok, runAction, type ActionResult } from "@/lib/action-result";
import { TASK_PRIORITIES } from "@/lib/constants";
import { assignedNotice, chainForPlacement, startChain } from "@/lib/approvals/chain";
import { describeRegate, regateMovedTask } from "@/lib/approvals/move";
import { submitLocalTask } from "@/lib/approvals/submit";
import { recordActivity } from "@/lib/dal/activity";
import { chatCards, tagsForPost } from "@/lib/dal/chat";
import { chatViewer, commentReply, commentReplyTarget, conversion, markConverted, prepareConversion, shareComment } from "@/lib/dal/chat-tasks";
import { applyAssignment, snapshotAssignment, validateAssignment } from "@/lib/dal/assignments";
import { describeLinked, findSourceComment, lockSourceComment, openTasksFromComment, syncLinkedWork, type LinkedOutcome } from "@/lib/dal/comment-tasks";
import { findGoal } from "@/lib/dal/goals";
import { listHistory, lockComment } from "@/lib/dal/history";
import { findMembership, leaderIds } from "@/lib/dal/orgs";
import { findProject } from "@/lib/dal/projects";
import { applyGoalRules, describeGoalOutcome, goalAchievedNotice, reopenGoalForNewWork, type GoalOutcome } from "@/lib/dal/goal-achievement";
import { seriesAnchor, seriesHasLaterOccurrence } from "@/lib/dal/recurrence";
import { leaveGroup, reconcileGroup } from "@/lib/dal/task-groups";
import { getTaskBasics, listTasks, lockTask, openSubTasks, recentTasks, searchTasks, subTaskIds, viewedTasks, taskFormOptions, taskPeople } from "@/lib/dal/tasks";
import { assertNotEditLocked } from "@/lib/dal/edit-locks";
import { captureEngineFor } from "@/lib/capture/availability";
import { log } from "@/lib/log";
import { dispatch, type Notice } from "@/lib/notify";
import {
  canApproveTask,
  canCapture,
  canCreateTask,
  canDeleteTask,
  canEditTask,
  canManagePlanning,
  canReadTask,
  canRejectTask,
  canResolveComment,
  canUpdateProgress,
  isLive,
  isWorker,
  navFor,
  type NavKey,
  type TaskScope,
  type Viewer,
} from "@/lib/permissions";
import { projectScopeFor } from "@/lib/project-scope-server";
import { describeRecurrence, nextAfterFinishing, normalizeRecurrence, sameRecurrence, type Recurrence } from "@/lib/recurrence";
import { defaultApproverFor } from "@/lib/tasks/approver";
import { imagesNote } from "@/lib/attachments/note";
import { claimAttachments, settleTaskImages } from "@/lib/dal/attachments";
import { CODE_RED_FROZEN_MESSAGE, codeRedFrozen } from "@/lib/tasks/code-red";
import { listNames, sameIds } from "@/lib/tasks/assignees";
import { titleFromText } from "@/lib/tasks/title-from";
import { closerDeleteMessage, closerLabel, closerRepeatMessage, closerStaysMessage } from "@/lib/tasks/closer";
import { commentSubtaskBlockedReason, commentSubtaskParentId, commentWaitsMessage } from "@/lib/tasks/comment-tasks";
import { parseFilters } from "@/lib/tasks/filters";
import { catalogOf, commentStartTarget, isClosedFor, reopenTarget, requiresEditToEnter, statusDef, statusLabel, statusOf, statusToast, statusWord, type StatusCatalog, type TaskStatusDef } from "@/lib/statuses";
import { asksReason, MERGE_NEEDS_PARENT, planTransition, reasonPrompt, SUMMARY_REQUIRED, type ActivityDraft, type TransitionInput, type TransitionVia } from "@/lib/tasks/transitions";
import { directPolicyIds } from "@/lib/tasks/workflow-policies";
import { createPolicyChecklist, requiresPolicySignature } from "@/lib/tasks/policy-checklist";
import { HISTORY_FILTERS, type HistoryPage, type TaskFormOptions, type TaskListItem, type TaskPage, type UpdateContext } from "@/lib/tasks/types";
import { dayKey, formatDay } from "@/lib/time";
import { requireViewer, requireViewerContext } from "@/lib/viewer";

// Every change to a task, and the reads its client components need. Each mutation follows the action skeleton
// (apex-architecture §4): zod → requireViewer → lock the row by id and workspace → permission → one transaction
// (state + task_activity + notices collected) → dispatch after commit → refresh() → ok(data, "Toast.").
// Assignment is a set of people (lib/dal/assignments.ts). A new task where sign-off applies starts local, its
// maker's alone until they send it on (lib/approvals/chain.ts, lib/approvals/submit.ts; a stakeholder's is a
// proposal at once); a repeating task makes its next occurrence when it is completed (lib/recurrence.ts). A goal's
// "Everything completed" task (its closer, lib/dal/goal-closers.ts) is a task like any other here, except that it
// stays with its goal: it is not moved, attached under another task, repeated or deleted on its own.

// --- shared checks -----------------------------------------------------------------------------------------

const id = z.string().min(1).max(64);
const idList = z.array(id).max(50).default([]);
/** Evidence: one http(s) url + an optional label; several per save (2026-11-26), each its own task_links row. */
const evidenceItem = z.object({ url: requiredLink(), label: optionalText(LIMITS.evidenceLabel) });
/** The wire's absolute ceiling; the workspace's own cap (limitOf "evidenceLinks") is enforced in the action. */
const evidenceList = z.array(evidenceItem).max(LIMIT_BOUNDS.evidenceLinks.max).default([]);

/** Field error when a save carries more links than the workspace allows (Settings → Workspace → Limits). */
function evidenceCapError(viewer: Viewer, count: number) {
  const cap = limitOf(viewer.limits, "evidenceLinks");
  return count > cap ? { evidence: [`Keep it to ${cap} ${cap === 1 ? "link" : "links"} at a time — an admin can raise it in Settings → Workspace.`] } : null;
}
const day = z.union([z.literal(""), z.iso.date({ error: "Pick a date." })]).default("");
const clock = z.union([z.literal(""), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time.")]).default("");
/** A repeat rule as the forms send it: null (or anything unreadable) means it doesn't repeat. */
const recurrenceInput = z.unknown().transform((value) => normalizeRecurrence(value)).default(null);

const taskHref = (taskId: string) => `/tasks/${taskId}`;

/** The task as a notice names it: a goal's closer carries its goal ("Everything completed · Ship onboarding"), so no notice says the bare title. */
const noticeTask = <T extends { title: string; goalCloser: boolean; goalTitle: string | null }>(task: T): T => (task.goalCloser ? { ...task, title: closerLabel(task.title, task.goalTitle) } : task);

/** Approvers and handover targets are workers of this workspace (never a stakeholder, never an outsider). */
async function requireWorker(tx: Tx, orgId: string, userId: string, message: string): Promise<void> {
  const membership = await findMembership(tx, orgId, userId);
  if (membership === null || membership.role === "stakeholder") throw new GuardError("forbidden", message);
}

/**
 * Where a task sits in the funnel: a goal fixes the project (a task under a goal is in that goal's project); a
 * project alone is fine; neither is a standalone task. Archived projects and inactive goals take no new work.
 */
async function resolvePlacement(tx: Tx, orgId: string, input: { projectId: string; goalId: string }): Promise<{ projectId: string | null; goalId: string | null }> {
  let projectId: string | null = input.projectId || null;
  let goalId: string | null = input.goalId || null;
  if (goalId) {
    const goal = await findGoal(tx, orgId, goalId);
    if (!goal) throw new GuardError("not_found", "That goal doesn't exist, or you can't see it.");
    if (goal.status !== "active") throw new GuardError("forbidden", "That goal isn't active. Pick another one.");
    projectId = goal.projectId;
  }
  if (projectId) {
    const project = await findProject(tx, orgId, projectId);
    if (!project) throw new GuardError("not_found", "That project doesn't exist, or you can't see it.");
    if (project.status === "archived") throw new GuardError("forbidden", "That project is archived. Pick another one.");
  } else {
    goalId = null;
  }
  return { projectId, goalId };
}

/** Adds evidence links in the caller's transaction and returns their audit rows (nothing for an empty url). */
async function insertLinks(tx: Tx, taskId: string, userId: string, links: { url: string; label: string }[], at: Date): Promise<ActivityDraft[]> {
  const drafts: ActivityDraft[] = [];
  for (const { url, label } of links) {
    if (url === "") continue;
    const clean = label === "" ? null : label;
    await tx.insert(taskLinks).values({ taskId, url, label: clean, addedBy: userId, createdAt: at });
    drafts.push({ kind: "link_added", after: { url, label: clean } });
  }
  return drafts;
}

/** Who may move a task: finishing an approval is the approver's, closing without completing needs edit rights, the rest is progress. */
function mayMove(viewer: Viewer, scope: TaskScope, from: TaskStatusDef, to: TaskStatusDef, via: TransitionVia): boolean {
  if (via !== "status" || (from.kind === "awaiting_approval" && to.kind === "completed")) return canApproveTask(viewer, scope);
  if (requiresEditToEnter(to)) return canRejectTask(viewer, scope);
  return canUpdateProgress(viewer, scope);
}

/**
 * Who hears about a status change: the approver asked, the people on work decided on, the leaders of blocked
 * work — and, under the "Status changes" preference (2026-12-11), everyone on the task plus its creator for
 * every transition, skipping whoever a more specific notice in the same action already reached.
 */
async function noticesFor(
  tx: Tx,
  viewer: Viewer,
  task: { id: string; title: string; projectId: string | null; createdBy: string | null },
  assignees: string[],
  activities: ActivityDraft[],
  approverId: string | null,
  note: string | null,
): Promise<Notice[]> {
  const base = { orgId: viewer.orgId, actorId: viewer.userId, href: taskHref(task.id) };
  const out: Notice[] = [];
  const told = new Set<string>();
  const involved = [...new Set(task.createdBy === null ? assignees : [...assignees, task.createdBy])];
  for (const activity of activities) {
    const reason = typeof activity.note === "string" ? activity.note : null;
    const entered = statusLabel(catalogOf(viewer.catalogs, task.projectId), typeof activity.after?.status === "string" ? activity.after.status : activity.kind);
    if (activity.kind === "approval_requested" && approverId) {
      out.push({ ...base, recipients: [approverId], kind: "approval_requested", title: `Approval needed: ${task.title}` });
      told.add(approverId);
    }
    if (activity.kind === "approved" && assignees.length > 0) {
      out.push({ ...base, recipients: assignees, kind: "approval_decided", title: `Approved: ${task.title}`, body: note });
      assignees.forEach((each) => told.add(each));
    }
    if (activity.kind === "sent_back" && assignees.length > 0) {
      out.push({ ...base, recipients: assignees, kind: "approval_decided", title: `Sent back: ${task.title}`, body: note });
      assignees.forEach((each) => told.add(each));
    }
    // A rejection is a decision on someone's work (apex-ux flow D): it travels as an approval decision.
    if (activity.kind === "rejected" && assignees.length > 0) {
      out.push({ ...base, recipients: assignees, kind: "approval_decided", title: `${entered}: ${task.title}`, body: reason });
      assignees.forEach((each) => told.add(each));
    }
    if (activity.kind === "blocked") {
      const leaders = await leaderIds(tx, viewer.orgId);
      if (leaders.length > 0) {
        out.push({ ...base, recipients: leaders, kind: "blocked", title: `${entered}: ${task.title}`, body: reason });
        leaders.forEach((each) => told.add(each));
      }
    }
    // Every transition tells the task's people and creator too — once each per action, only when nothing
    // above already reached them (an approver who is also assigned, a leader on the task, ...).
    const moves = typeof activity.after?.status === "string" && activity.before?.status !== activity.after.status;
    if (moves) {
      const people = involved.filter((each) => !told.has(each));
      if (people.length > 0) {
        out.push({ ...base, recipients: people, kind: "status_changed", title: `${entered}: ${task.title}`, body: reason ?? note });
        people.forEach((each) => told.add(each));
      }
    }
  }
  return out;
}

// --- repeats: the next occurrence -------------------------------------------------------------------------------

type LockedTask = NonNullable<Awaited<ReturnType<typeof lockTask>>>["task"];

/** Strict code red (2026-12-01 log): an unflagged task in the project refuses changes for anyone but a leader or admin. */
function assertCodeRedThawed(viewer: Viewer, task: LockedTask) {
  if (codeRedFrozen(task, viewer)) throw new GuardError("conflict", CODE_RED_FROZEN_MESSAGE);
}

/**
 * When a repeating task is completed, the next occurrence is made in the same transaction: the same title, people,
 * project and goal, due on the next scheduled day after today (never in the past). Only the latest occurrence
 * makes one, so completing twice, or an old reopened copy, never doubles it. Returns the new due day, or null.
 */
async function spawnNextOccurrence(tx: Tx, viewer: Viewer, task: LockedTask, assignment: string[], now: Date): Promise<string | null> {
  const rule: Recurrence | null = task.recurrence ?? null;
  // A goal's closer is done once per goal: the goal is what repeats.
  if (rule === null || task.goalCloser) return null;
  const seriesId = task.seriesId ?? task.id;
  // Only the latest occurrence makes the next one: a missed series is caught up by lib/dal/recurrence.ts instead.
  if (await seriesHasLaterOccurrence(tx, viewer.orgId, seriesId, task.dueDate)) return null;
  const today = dayKey(now, viewer.timezone);
  const anchor = (await seriesAnchor(tx, viewer.orgId, seriesId)) ?? task.dueDate;
  const due = nextAfterFinishing(rule, anchor, task.dueDate, today);
  if (due === null) return null;
  const [created] = await tx
    .insert(tasks)
    .values({
      orgId: viewer.orgId,
      projectId: task.projectId,
      goalId: task.goalId,
      title: task.title,
      description: task.description,
      createdBy: task.createdBy,
      priority: task.priority,
      dueDate: due,
      dueTime: task.dueTime,
      recurrence: rule,
      seriesId,
      policyChecklist: createPolicyChecklist((task.policyChecklist ?? []).filter((item) => !item.policyId).map((item) => item.label)),
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: tasks.id });
  await applyAssignment(tx, created.id, viewer.userId, [], assignment, now);
  await attachTaskPolicies(tx, viewer.orgId, created.id, directPolicyIds(task.policyChecklist), viewer.userId, now, true);
  await recordActivity(
    tx,
    { orgId: viewer.orgId, taskId: created.id, actorId: viewer.userId },
    [{ kind: "created", after: { title: task.title, repeatOf: task.id }, note: `Next occurrence of a repeating task (${describeRecurrence(rule, due)}).` }],
    now,
  );
  return due;
}

const withNextDue = (message: string, due: string | null, today: string) => (due ? `${message} The next one is due ${formatDay(due, today)}.` : message);

// --- sub-tasks (docs/PLAN.md, 2026-11-08 log) ---------------------------------------------------------------------

const subTasksMessage = (open: number) => `Finish the ${open} open ${open === 1 ? "sub-task" : "sub-tasks"} first, or merge them: this task waits for them.`;
const CHILD_CANNOT_MOVE = "A sub-task lives where its parent lives: move the parent, or detach it first.";

/**
 * What a status change must respect because of sub-tasks: a parent waits for its open sub-tasks before it can be
 * completed, and a merge names the parent as its reason. Returns the reason to plan with.
 */
async function subTaskRules(tx: Tx, orgId: string, task: { id: string; status: string; parentTaskId: string | null }, to: TaskStatusDef, reason: string, catalog: StatusCatalog): Promise<{ ok: true; reason: string; parentTitle: string | null } | { ok: false; error: string }> {
  if (to.kind === "completed" && statusDef(catalog, task.status).kind !== "completed") {
    const open = await openSubTasks(tx, orgId, task.id);
    if (open > 0) return { ok: false, error: subTasksMessage(open) };
  }
  if (to.kind === "merged") {
    if (task.parentTaskId === null) return { ok: false, error: MERGE_NEEDS_PARENT };
    const [parent] = await tx.select({ title: tasks.title }).from(tasks).where(eq(tasks.id, task.parentTaskId));
    const parentTitle = parent?.title ?? null;
    return { ok: true, reason: `Merged into “${parentTitle ?? "its parent"}”`, parentTitle };
  }
  return { ok: true, reason, parentTitle: null };
}

/** The history line of a merge names the parent, so the task page can say "merged it into X". */
function stampMerge(activities: ActivityDraft[], task: { parentTaskId: string | null }, parentTitle: string | null): ActivityDraft[] {
  return activities.map((activity) => (activity.kind === "merged" ? { ...activity, after: { ...activity.after, parentId: task.parentTaskId, parentTitle } } : activity));
}

/** Moves every task attached to `parentId` to the parent's new project and goal, with a history line each. */
async function moveSubTasksWith(tx: Tx, viewer: Viewer, parentId: string, placement: { projectId: string | null; goalId: string | null }, now: Date): Promise<number> {
  const ids = await subTaskIds(tx, viewer.orgId, parentId);
  for (const childId of ids) {
    await tx.update(tasks).set({ projectId: placement.projectId, goalId: placement.goalId, updatedAt: now }).where(eq(tasks.id, childId));
    await recordActivity(tx, { orgId: viewer.orgId, taskId: childId, actorId: viewer.userId }, [{ kind: "edited", after: { projectId: placement.projectId, goalId: placement.goalId }, note: "Moved with the task it is attached to." }], now);
  }
  return ids.length;
}

/**
 * A line on the PARENT's own history when a sub-task joins or leaves it (2026-12-05): made under it, attached, detached
 * or deleted, with how many sub-tasks it has afterwards. The sub-task's history keeps its own line ("attached it to
 * …"). It reuses the attached / detached kinds with the child in the payload (lib/tasks/history.ts phrases them), so
 * no new history kind and no schema change. Skipped when the parent is gone (deleted in the same batch).
 */
async function recordOnParent(tx: Tx, viewer: Viewer, parentId: string, how: "added" | "attached" | "detached" | "deleted", child: { id: string; title: string }, now: Date): Promise<void> {
  const [parent] = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, parentId), eq(tasks.orgId, viewer.orgId)));
  if (!parent) return;
  const subTasks = (await subTaskIds(tx, viewer.orgId, parentId)).length;
  const payload = { childId: child.id, childTitle: child.title, how, subTasks };
  const draft: ActivityDraft = how === "added" || how === "attached" ? { kind: "attached", after: payload } : { kind: "detached", before: payload };
  await recordActivity(tx, { orgId: viewer.orgId, taskId: parentId, actorId: viewer.userId }, [draft], now);
}

/**
 * Attaches `task` under `parent` inside the caller's transaction: one level only, both live, both editable by the
 * viewer. The child takes the parent's project and goal (a sub-task lives where its parent lives), which is why a
 * goal's closer is never a child, and why an open child makes an achieved goal it lands under active again.
 */
async function attachUnder(tx: Tx, viewer: Viewer, child: Locked, parent: Locked, now: Date): Promise<void> {
  if (child.task.id === parent.task.id) throw new GuardError("forbidden", "A task cannot be attached to itself.");
  if (child.task.goalCloser) throw new GuardError("forbidden", closerStaysMessage(child.task.goalTitle));
  if (!canEditTask(viewer, child.scope) || !canEditTask(viewer, parent.scope)) throw new GuardError("forbidden", "You need to be able to edit both tasks to attach one to the other.");
  assertCodeRedThawed(viewer, child.task);
  assertCodeRedThawed(viewer, parent.task);
  if (!isLive(child.task) || !isLive(parent.task)) throw new GuardError("forbidden", "Only live tasks can be attached: send a local task or a proposal on first.");
  if (parent.task.parentTaskId !== null) throw new GuardError("forbidden", "That task is a sub-task itself: attach to its parent instead (one level only).");
  if ((await subTaskIds(tx, viewer.orgId, child.task.id)).length > 0) throw new GuardError("forbidden", "That task has sub-tasks of its own: detach them first (one level only).");
  if (child.task.parentTaskId === parent.task.id) return;
  if (child.task.sourceCommentId !== null) {
    const source = await findSourceComment(tx, viewer.orgId, child.task.sourceCommentId);
    if (source !== null && source.taskId !== parent.task.id) throw new GuardError("conflict", "A comment sub-task must stay under the task its comment is on.");
  }
  // A sub-task goes where its parent goes, so it leaves a group of its own (2026-11-11 log).
  await leaveGroup(tx, viewer, child.task, now, { note: "It became a sub-task, which goes where its parent goes." });
  await tx.update(tasks).set({ parentTaskId: parent.task.id, projectId: parent.task.projectId, goalId: parent.task.goalId, updatedAt: now }).where(eq(tasks.id, child.task.id));
  if (!isClosedFor(viewer.catalogs, child.task)) await materializePolicies(tx, viewer.orgId, child.task.id, viewer.userId, now);
  await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, parent.task.id));
  await recordActivity(tx, { orgId: viewer.orgId, taskId: child.task.id, actorId: viewer.userId }, [{ kind: "attached", before: { parentId: child.task.parentTaskId }, after: { parentId: parent.task.id, parentTitle: parent.task.title } }], now);
  await recordOnParent(tx, viewer, parent.task.id, "attached", child.task, now);
  if (parent.task.goalId !== null && parent.task.goalId !== child.task.goalId && !isClosedFor(viewer.catalogs, child.task)) await reopenGoalForNewWork(tx, viewer, parent.task.goalId, now);
}

const attachSchema = z.object({ taskId: id, parentId: id });

/** Attaches a task under another (the row menu, the task page): it becomes a sub-task, listed under its parent. */
export async function attachTask(input: z.input<typeof attachSchema>): Promise<ActionResult> {
  return runAction("tasks.attach", attachSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const title = await db.transaction(async (tx) => {
      const [child, parent] = await Promise.all([lockTask(tx, viewer.orgId, data.taskId), lockTask(tx, viewer.orgId, data.parentId)]);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (child === null || parent === null) throw new GuardError("not_found");
      await attachUnder(tx, viewer, child, parent, now);
      return parent.task.title;
    });
    log.info("tasks.attached", { orgId: viewer.orgId, taskId: data.taskId, parentId: data.parentId, by: viewer.userId });
    refresh();
    return ok(undefined, `Attached under “${title}”.`);
  });
}

const detachSchema = z.object({ taskId: id });

/** Detaches a sub-task: it keeps its place and becomes a task of its own; a merged one is open again. */
export async function detachTask(input: z.input<typeof detachSchema>): Promise<ActionResult> {
  return runAction("tasks.detach", detachSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const notices: Notice[] = [];
    const { reopened, linked } = await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      const { task, scope } = locked;
      if (!canEditTask(viewer, scope)) throw new GuardError("forbidden");
      assertCodeRedThawed(viewer, task);
      if (task.parentTaskId === null) throw new GuardError("conflict", "This task is not attached to another.");
      if (task.sourceCommentId !== null) {
        const source = await findSourceComment(tx, viewer.orgId, task.sourceCommentId);
        if (source?.taskId === task.parentTaskId) throw new GuardError("conflict", "A comment sub-task must stay under its source task.");
      }
      const [parent] = await tx.select({ title: tasks.title }).from(tasks).where(eq(tasks.id, task.parentTaskId));
      const reopen = statusDef(catalogOf(viewer.catalogs, task.projectId), task.status).kind === "merged";
      const reopenedTo = reopenTarget(catalogOf(viewer.catalogs, task.projectId));
      await tx
        .update(tasks)
        .set({ parentTaskId: null, ...(reopen ? { status: reopenedTo, rejectionReason: null, closedAt: null, dueDateAtClose: null } : {}), updatedAt: now })
        .where(eq(tasks.id, task.id));
      if (!isClosedFor(viewer.catalogs, task) || reopen) await materializePolicies(tx, viewer.orgId, task.id, viewer.userId, now);
      const drafts: ActivityDraft[] = [{ kind: "detached", before: { parentId: task.parentTaskId, parentTitle: parent?.title ?? null }, after: { parentId: null } }];
      if (reopen) drafts.push({ kind: "reopened", before: { status: task.status }, after: { status: reopenedTo }, note: "Detached, so it is a task of its own again." });
      await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, drafts, now);
      await recordOnParent(tx, viewer, task.parentTaskId, "detached", task, now);
      // Open again, it opens the comment it was made from again (lib/dal/comment-tasks.ts).
      const linked = reopen ? await syncLinkedWork(tx, viewer, task, reopenedTo, now) : null;
      if (linked !== null) notices.push(...linked.notices);
      return { reopened: reopen, linked };
    });
    log.info("tasks.detached", { orgId: viewer.orgId, taskId: data.taskId, reopened, by: viewer.userId });
    await dispatch(notices);
    refresh();
    return ok(undefined, (reopened ? "Detached and open again." : "Detached.") + describeLinked(linked));
  });
}

// --- create ---------------------------------------------------------------------------------------------------

const createSchema = z.object({
  /** Left empty (the add bar always does), the title is taken from the description (lib/tasks/title-from.ts, 2026-11-11 log). */
  title: optionalText(LIMITS.taskTitle),
  assigneeIds: idList,
  projectId: z.string().max(64).default(""),
  goalId: z.string().max(64).default(""),
  /** A sub-task (2026-11-08 log): made attached to this task, in its project and goal, live like its parent. */
  parentId: z.string().max(64).default(""),
  /**
   * A new task made from a comment is a sub-task of the task the comment belongs to.
   * The comment waits until all live tasks made from it are closed.
   */
  sourceCommentId: z.string().max(64).default(""),
  priority: z.enum(TASK_PRIORITIES).default("normal"),
  dueDate: day,
  dueTime: clock,
  recurrence: recurrenceInput,
  nextAction: optionalText(LIMITS.nextAction),
  description: optionalText(LIMITS.taskDescription),
  policyItems: z.array(requiredText(1, 200, "Write a policy check.")).max(20).default([]),
  policyIds: z.array(id).max(0).default([]),
});

/** What a task with neither a title nor a description hears. */
const NOTHING_TO_ADD = "Say what needs doing.";

async function insertTask(tx: Tx, viewer: Viewer, data: z.infer<typeof createSchema>, title: string, notices: Notice[]) {
  const now = new Date();
  const assignment = await validateAssignment(tx, viewer.orgId, data.assigneeIds);
  // Made from a comment: a comment of this workspace, on a task the viewer may read, still open. Both are locked
  // (the task first), so the comment cannot be resolved by hand between this check and the commit.
  const source = data.sourceCommentId ? await lockSourceComment(tx, viewer.orgId, data.sourceCommentId) : null;
  if (data.sourceCommentId && (source === null || !canReadTask(viewer, source.commented.scope))) throw new GuardError("not_found", "That comment doesn't exist any more, or you can't see it.");
  if (source !== null && source.comment.resolvedAt !== null) throw new GuardError("conflict", "That comment is already resolved. Reopen it first to make a task from it.");
  // Derive the parent server-side from the locked source comment, even when older clients omit parentId.
  const parentId = commentSubtaskParentId(source?.comment.taskId ?? null, data.parentId);
  if (parentId === null) throw new GuardError("conflict", "A comment sub-task must belong to the task the comment is on.");
  if (source !== null) {
    const blocked = commentSubtaskBlockedReason({
      editable: canEditTask(viewer, source.commented.scope) && canUpdateProgress(viewer, source.commented.scope),
      live: isLive(source.commented.task),
      nested: source.commented.task.parentTaskId !== null,
      closed: isClosedFor(viewer.catalogs, source.commented.task),
      locked: false,
      frozen: codeRedFrozen(source.commented.task, viewer),
    });
    if (blocked !== null) throw new GuardError("conflict", blocked);
    await assertNotEditLocked(tx, viewer, source.commented.task.id);
    if (data.recurrence !== null) throw new GuardError("conflict", "Comment sub-tasks cannot repeat independently of their source comment.");
  }
  // Reuse the already locked source parent; the same placement is mandatory.
  const parent = source?.commented ?? (parentId ? await lockTask(tx, viewer.orgId, parentId) : null);
  if (parentId && parent === null) throw new GuardError("not_found", "That parent task does not exist, or you cannot see it.");
  if (parent !== null) {
    if (!canEditTask(viewer, parent.scope)) throw new GuardError("forbidden", "You need to be able to edit a task to add sub-tasks to it.");
    if (!isLive(parent.task)) throw new GuardError("forbidden", "Only a live task can have sub-tasks: send it on first.");
    if (parent.task.parentTaskId !== null) throw new GuardError("forbidden", "That task is a sub-task itself: add to its parent instead (one level only).");
  }
  const placement = parent !== null ? { projectId: parent.task.projectId, goalId: parent.task.goalId } : await resolvePlacement(tx, viewer.orgId, data);
  const chain = parent !== null ? null : await chainForPlacement(tx, viewer, placement);
  // A worker's task under a sign-off rule starts local; a stakeholder's goes to the chain straight away.
  const local = chain !== null && isWorker(viewer);
  const proposal = chain !== null && !local;
  const [created] = await tx
    .insert(tasks)
    .values({
      orgId: viewer.orgId,
      projectId: placement.projectId,
      goalId: placement.goalId,
      parentTaskId: parent?.task.id ?? null,
      sourceCommentId: source?.comment.id ?? null,
      title,
      description: data.description || null,
      createdBy: viewer.userId,
      priority: data.priority,
      dueDate: data.dueDate || null,
      dueTime: data.dueTime || null,
      recurrence: data.recurrence,
      policyChecklist: createPolicyChecklist(data.policyItems),
      proposalStatus: local ? "local" : proposal ? "pending" : null,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: tasks.id });
  if (data.recurrence !== null) await tx.update(tasks).set({ seriesId: created.id }).where(eq(tasks.id, created.id));
  // Images referenced in the description (pasted drafts, or a comment's pictures carried over) get claimed
  // onto the new task; copied images rewrite their refs (lib/dal/attachments.ts settleTaskImages).
  if (data.description !== "") {
    const settled = await settleTaskImages(tx, viewer, created.id, data.description, now);
    if (settled !== data.description) await tx.update(tasks).set({ description: settled }).where(eq(tasks.id, created.id));
  }
  // New work under an achieved goal makes it active again (lib/dal/goal-achievement.ts); local work waits until it is live.
  const reopened = placement.goalId !== null && !local ? await reopenGoalForNewWork(tx, viewer, placement.goalId, now) : null;
  await applyAssignment(tx, created.id, viewer.userId, [], assignment, now);
  await attachTaskPolicies(tx, viewer.orgId, created.id, data.policyIds, viewer.userId, now);
  const drafts: ActivityDraft[] = [{ kind: "created", after: { title, proposal, local, ...(source !== null ? { fromCommentId: source.comment.id, fromTaskId: source.commented.task.id } : {}) } }];
  if (parent !== null) {
    drafts.push({ kind: "attached", after: { parentId: parent.task.id, parentTitle: parent.task.title } });
    await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, parent.task.id));
  }
  // The comment's task changed too: its comment now waits for a task.
  if (source !== null && source.commented.task.id !== parent?.task.id) await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, source.commented.task.id));
  // Assigning work to yourself alone is not news worth a history line.
  const justMe = sameIds(assignment, [viewer.userId]);
  if (!justMe && assignment.length > 0) drafts.push({ kind: "assigned", after: await snapshotAssignment(tx, assignment) });
  await recordActivity(tx, { orgId: viewer.orgId, taskId: created.id, actorId: viewer.userId }, drafts, now);
  // The parent's history says so too, once the sub-task is live (a local task or a proposal is nobody else's news yet).
  if (parent !== null && !local && !proposal) await recordOnParent(tx, viewer, parent.task.id, "added", { id: created.id, title }, now);
  if (chain === null) notices.push(...assignedNotice(viewer, { id: created.id, title, nextAction: data.nextAction || null }, assignment, true));
  else if (proposal) notices.push(...(await startChain(tx, viewer, { id: created.id, title }, chain, now)));
  if (data.nextAction) await tx.update(tasks).set({ nextAction: data.nextAction }).where(eq(tasks.id, created.id));
  return { id: created.id, title, proposal, local, reopened, fromComment: source !== null };
}

// The posted message, its conversion marker, and the new task commit together. Only the description references
// existing work. There is no parent, group or source-comment relationship.
export async function createChatTask(input: z.input<typeof conversion>) {
  return runAction("chat.create-task", conversion, input, async (data) => {
    const viewer = await chatViewer(data);
    if (!canCreateTask(viewer)) throw new GuardError("forbidden");
    const tags = "body" in data.source ? await tagsForPost(viewer, data.room, data.source.body) : null;
    const notices: Notice[] = [];
    const result = await db.transaction(async (tx) => {
      const { messageId, fields, room } = await prepareConversion(tx, viewer, data, tags);
      const parsed = createSchema.safeParse(fields);
      if (!parsed.success) throw new GuardError("conflict", "Check the task text, people and due date.");
      if (!parsed.data.title) throw new GuardError("conflict", "Write what needs doing after @task.");
      const created = await insertTask(tx, viewer, parsed.data, parsed.data.title, notices);
      await markConverted(tx, viewer, messageId, created.id);
      const card = "messageId" in data.source ? (await chatCards(tx, viewer, room, [created.id])).get(created.id) : undefined;
      return { messageId, card, local: created.local };
    });
    await dispatch(notices);
    refresh();
    return ok(result, result.local ? "Saved as a local task. Send it for sign-off to share it." : "Task created.");
  });
}


/**
 * Creates a task. It needs words: a description, a title, or both. The add bar sends what was typed as the
 * description and no title, and the title is then the start of that text (2026-11-11 log); a title that is given
 * stands as given. A task in a goal is in that goal's project. Where the project or goal requires sign-off, a
 * worker's task starts local (2026-11-06 log): theirs alone, off the main board, until they send it for sign-off; a
 * stakeholder's is a proposal at once. Nobody is told they are on it until it is live. A repeat rule needs a due
 * date to count from. A task made from a comment is linked to it (2026-11-11 log): the comment must be an open
 * comment of this workspace on a task the viewer may read, and it waits for the task from then on.
 */
export async function createTask(input: z.input<typeof createSchema>): Promise<ActionResult<{ id: string; title: string; proposal: boolean; local: boolean }>> {
  return runAction("tasks.create", createSchema, input, async (data) => {
    const viewer = await requireViewer();
    if (!canCreateTask(viewer)) throw new GuardError("forbidden");
    const title = data.title || titleFromText(data.description);
    if (title === "") return fail(NOTHING_TO_ADD, { description: [NOTHING_TO_ADD] });
    if (data.recurrence !== null && data.dueDate === "") return fail("A repeating task needs a first due date.", { dueDate: ["Pick the first day it is due."] });
    const notices: Notice[] = [];
    const outcome = await db.transaction((tx) => insertTask(tx, viewer, data, title, notices));
    log.info("tasks.created", { orgId: viewer.orgId, taskId: outcome.id, proposal: outcome.proposal, local: outcome.local, fromComment: outcome.fromComment, by: viewer.userId });
    await dispatch(notices);
    refresh();
    const { reopened, fromComment, ...created } = outcome;
    return ok(
      created,
      (outcome.local
        ? "Saved as a local task: only you can see it until you send it for sign-off."
        : outcome.proposal
          ? "Proposed. It goes live once it is signed off."
          : fromComment
            ? "Sub-task created from the comment. The comment resolves when all its linked tasks are closed."
            : "Task created.") + (reopened ? ` “${reopened.title}” is active again.` : ""),
    );
  });
}

// --- assignees ------------------------------------------------------------------------------------------------

const assignSchema = z.object({ taskId: id, assigneeIds: idList });

/** Replaces who a task is assigned to. Everyone newly on it hears; the history keeps both sides. */
export async function setAssignees(input: z.input<typeof assignSchema>): Promise<ActionResult> {
  return runAction("tasks.assign", assignSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const notices: Notice[] = [];
    const changed = await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      const { task, assignment: before, scope } = locked;
      if (!canEditTask(viewer, scope)) throw new GuardError("forbidden");
      assertCodeRedThawed(viewer, task);
      const after = await validateAssignment(tx, viewer.orgId, data.assigneeIds);
      if (sameIds(before, after)) return false;
      await applyAssignment(tx, task.id, viewer.userId, before, after, now);
      await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, task.id));
      const [beforeNames, afterNames] = await Promise.all([snapshotAssignment(tx, before), snapshotAssignment(tx, after)]);
      await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, [{ kind: "assigned", before: beforeNames, after: afterNames }], now);
      // People on a proposal hear once it is approved, not before.
      if (task.proposalStatus === null || task.proposalStatus === "approved") notices.push(...assignedNotice(viewer, noticeTask(task), after.filter((userId) => !before.includes(userId)), false));
      return true;
    });
    if (!changed) return ok(undefined);
    log.info("tasks.assigned", { orgId: viewer.orgId, taskId: data.taskId, people: data.assigneeIds.length, by: viewer.userId });
    await dispatch(notices);
    refresh();
    return ok(undefined, "Assignees changed.");
  });
}

// --- edit fields ------------------------------------------------------------------------------------------------

const editSchema = z.discriminatedUnion("field", [
  z.object({ taskId: id, field: z.literal("title"), value: requiredText(1, LIMITS.taskTitle, "A task needs a title.") }),
  z.object({ taskId: id, field: z.literal("description"), value: cappedText(LIMITS.taskDescription) }),
  z.object({ taskId: id, field: z.literal("priority"), value: z.enum(TASK_PRIORITIES) }),
  z.object({ taskId: id, field: z.literal("dueTime"), value: clock }),
  z.object({ taskId: id, field: z.literal("projectId"), value: z.string().max(64) }),
  z.object({ taskId: id, field: z.literal("goalId"), value: z.string().max(64) }),
  z.object({ taskId: id, field: z.literal("recurrence"), value: recurrenceInput }),
]);

const EDIT_TOASTS: Record<z.infer<typeof editSchema>["field"], string> = {
  title: "Title saved.",
  description: "Description saved.",
  priority: "Priority changed.",
  dueTime: "Due time changed.",
  projectId: "Project changed.",
  goalId: "Goal changed.",
  recurrence: "Repeat changed.",
};

/**
 * One field at a time, from the task page's inline editors; each change leaves one audit row. Picking a goal puts
 * the task in that goal's project; picking a project the goal isn't in takes the goal off. The due date is not one
 * of these fields (2026-11-24 log): it changes with a reason and an admin's approval, in actions/due-changes.ts.
 */
export async function editTask(input: z.input<typeof editSchema>): Promise<ActionResult> {
  return runAction("tasks.edit", editSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const notices: Notice[] = [];
    const changed = await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      const { task, scope } = locked;
      if (!canEditTask(viewer, scope)) throw new GuardError("forbidden");
      assertCodeRedThawed(viewer, task);

      const short = (v: unknown) => (typeof v === "string" && v.length > 500 ? `${v.slice(0, 500)}…` : v);
      let draft: ActivityDraft;
      let patch: Partial<typeof task> = {};
      /** Set when the task changes project or goal: where it went, for the goal and sign-off rules below. */
      let moved: { projectId: string | null; goalId: string | null } | null = null;
      if (data.field === "recurrence") {
        const before = task.recurrence ?? null;
        if (sameRecurrence(before, data.value)) return false;
        if (data.value !== null && task.goalCloser) throw new GuardError("forbidden", closerRepeatMessage(task.goalTitle));
        if (data.value !== null && task.sourceCommentId !== null && task.parentTaskId !== null) {
          const source = await findSourceComment(tx, viewer.orgId, task.sourceCommentId);
          if (source?.taskId === task.parentTaskId) throw new GuardError("forbidden", "Comment sub-tasks cannot repeat independently of their source comment.");
        }
        if (data.value !== null && task.dueDate === null) throw new GuardError("forbidden", "Set a due date first: a repeating task counts from its first due day.");
        patch = { recurrence: data.value, seriesId: data.value === null ? task.seriesId : (task.seriesId ?? task.id) };
        draft = { kind: "edited", before: { recurrence: before ? describeRecurrence(before, task.dueDate) : null }, after: { recurrence: data.value ? describeRecurrence(data.value, task.dueDate) : null } };
      } else if (data.field === "goalId") {
        const value = data.value === "" ? null : data.value;
        if ((task.goalId ?? null) === value) return false;
        if (task.goalCloser) throw new GuardError("forbidden", closerStaysMessage(task.goalTitle));
        if (task.parentTaskId !== null) throw new GuardError("forbidden", CHILD_CANNOT_MOVE);
        const placement = await resolvePlacement(tx, viewer.orgId, { projectId: task.projectId ?? "", goalId: value ?? "" });
        const goal = value === null ? null : await findGoal(tx, viewer.orgId, value);
        patch = { goalId: placement.goalId, projectId: value === null ? task.projectId : placement.projectId };
        moved = { projectId: patch.projectId ?? null, goalId: patch.goalId ?? null };
        draft = { kind: "edited", before: { goalId: task.goalId }, after: { goalId: value, goalTitle: goal?.title ?? null } };
      } else if (data.field === "projectId") {
        const value = data.value === "" ? null : data.value;
        if ((task.projectId ?? null) === value) return false;
        if (task.goalCloser) throw new GuardError("forbidden", closerStaysMessage(task.goalTitle));
        if (task.parentTaskId !== null) throw new GuardError("forbidden", CHILD_CANNOT_MOVE);
        // Names are kept in the audit row so the history still reads right after a rename.
        const project = value === null ? null : await findProject(tx, viewer.orgId, value);
        if (value !== null && !project) throw new GuardError("not_found", "That project doesn't exist, or you can't see it.");
        if (project?.status === "archived") throw new GuardError("forbidden", "That project is archived. Pick another one.");
        const goal = task.goalId ? await findGoal(tx, viewer.orgId, task.goalId) : null;
        const keepGoal = goal !== null && goal.projectId === value;
        patch = { projectId: value, goalId: keepGoal ? task.goalId : null };
        moved = { projectId: value, goalId: keepGoal ? task.goalId : null };
        draft = { kind: "edited", before: { projectId: task.projectId }, after: { projectId: value, projectName: project?.name ?? null } };
      } else {
        const value = data.value === "" ? null : data.value;
        const before = task[data.field] ?? null;
        if (before === value) return false;
        // A description save claims pasted image drafts, copies referenced images this viewer can read, and drops
        // the task's own images the new text no longer names.
        patch =
          data.field === "description" ? { description: (await settleTaskImages(tx, viewer, task.id, data.value, now)) || null } : { [data.field]: value };
        if (data.field === "priority") draft = { kind: "priority_changed", before: { priority: before }, after: { priority: value } };
        else draft = { kind: "edited", before: { [data.field]: short(before) }, after: { [data.field]: short(value) } };
      }

      await tx
        .update(tasks)
        .set({ ...patch, updatedAt: now })
        .where(eq(tasks.id, task.id));
      await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, [draft], now);
      if (moved === null) return { reopened: null, regate: null, makerName: null };
      // Sub-tasks live where their parent lives: they move with it.
      await moveSubTasksWith(tx, viewer, task.id, moved, now);
      // Where it went decides two things (2026-11-07 log): an achieved goal there is active again, and sign-off there
      // makes it its maker's local task (or a proposal) again instead of letting it skip the queue.
      const reopened = moved.goalId !== null && moved.goalId !== task.goalId && isLive(task) ? await reopenGoalForNewWork(tx, viewer, moved.goalId, now) : null;
      const regate = await regateMovedTask(tx, viewer, task, moved, now);
      if (regate || moved.projectId !== task.projectId) await reconcileGroup(tx, viewer, task.groupId, now);
      if (!isClosedFor(viewer.catalogs, task)) await materializePolicies(tx, viewer.orgId, task.id, viewer.userId, now);
      if (regate !== null) notices.push(...regate.notices);
      const [maker] = regate !== null && regate.makerId !== viewer.userId ? await tx.select({ name: users.name }).from(users).where(eq(users.id, regate.makerId)) : [];
      return { reopened, regate, makerName: maker?.name ?? null };
    });
    if (changed === false) return ok(undefined);
    log.info("tasks.edited", { orgId: viewer.orgId, taskId: data.taskId, field: data.field, local: changed.regate?.became ?? null, by: viewer.userId });
    await dispatch(notices);
    refresh();
    return ok(undefined, `${EDIT_TOASTS[data.field]}${changed.reopened ? ` “${changed.reopened.title}” is active again.` : ""}${describeRegate(changed.regate, viewer, changed.makerName)}`);
  });
}

// --- status ---------------------------------------------------------------------------------------------------

const statusSchema = z.object({
  taskId: id,
  status: z.string().regex(/^[a-z0-9_]{1,64}$/),
  reason: optionalText(LIMITS.blockedReason),
  blockedBy: optionalText(LIMITS.blockedBy),
  approverId: z.string().max(64).default(""),
  summary: optionalText(LIMITS.completionSummary),
  note: optionalText(LIMITS.sendBackNote),
  evidence: evidenceList,
  via: z.enum(["status", "approve", "send_back"]).default("status"),
});



/** The status menu, the small transition dialogs, Approve / Send back and Mark unblocked all land here. */
export async function changeStatus(input: z.input<typeof statusSchema>): Promise<ActionResult> {
  return runAction("tasks.status", statusSchema, input, async (data) => {
    const viewer = await requireViewer();
    const overCap = evidenceCapError(viewer, data.evidence.length);
    if (overCap !== null) return fail("Check the fields below.", overCap);
    const now = new Date();
    const notices: Notice[] = [];
    let taskProjectId: string | null = null;
    const outcome = await db.transaction(async (tx): Promise<{ error: string } | { nextDue: string | null; goal: GoalOutcome | null; linked: LinkedOutcome } | null> => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      const { task, assignment, scope } = locked;
      taskProjectId = task.projectId;
      const toDef = statusDef(catalogOf(viewer.catalogs, task.projectId), data.status);
      // Completing a task that waits for approval is approving it, whichever control asked.
      const via: TransitionVia = data.via === "status" && statusDef(catalogOf(viewer.catalogs, task.projectId), task.status).kind === "awaiting_approval" && toDef.kind === "completed" ? "approve" : data.via;
      if (!mayMove(viewer, scope, statusDef(catalogOf(viewer.catalogs, task.projectId), task.status), toDef, via)) throw new GuardError("forbidden");
      assertCodeRedThawed(viewer, task);
      if (toDef.kind === "awaiting_approval" && data.approverId) {
        await requireWorker(tx, viewer.orgId, data.approverId, "The approver must be a member of this workspace.");
      }
      const rules = await subTaskRules(tx, viewer.orgId, task, toDef, data.reason, catalogOf(viewer.catalogs, task.projectId));
      if (!rules.ok) return { error: rules.error };
      const transition: TransitionInput = { reason: rules.reason, blockedBy: data.blockedBy, approverId: data.approverId || null, summary: data.summary, note: data.note };
      const plan = planTransition(task, data.status, transition, now, catalogOf(viewer.catalogs, task.projectId), via);
      if (!plan.ok) return { error: plan.error };
      // Approving names the person who did it as the task's approver, whoever it was sent to (2026-12-06).
      if (via === "approve") plan.patch.approverId = viewer.userId;
      if (plan.activities.length === 0) return null;
      plan.activities = stampMerge(plan.activities, task, rules.parentTitle);
      // The goal's closer waits for the other tasks and achieves the goal when completed; reopening a task under an
      // achieved goal reopens it (lib/dal/goal-achievement.ts).
      const goal = await applyGoalRules(tx, viewer, task, data.status, now);
      if (goal?.achieved) notices.push(...goalAchievedNotice(viewer, goal.goal, goal.notify));
      const evidence = toDef.kind === "completed" ? await insertLinks(tx, task.id, viewer.userId, data.evidence, now) : [];
      await tx.update(tasks).set({ ...plan.patch, updatedAt: now }).where(eq(tasks.id, task.id));
      if (plan.patch.policyChecklist) {
        await syncPolicyChildren(tx, viewer.orgId, task.id, plan.patch.policyChecklist, viewer.userId, now);
        await materializePolicies(tx, viewer.orgId, task.id, viewer.userId, now);
      }
      await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, [...plan.activities, ...evidence], now);
      notices.push(...(await noticesFor(tx, viewer, noticeTask(task), assignment, plan.activities, data.approverId || task.approverId, data.note || null)));
      const nextDue = toDef.kind === "completed" ? await spawnNextOccurrence(tx, viewer, task, assignment, now) : null;
      // The comment it was made from: resolved by closing it, open again by reopening it (lib/dal/comment-tasks.ts).
      const linked = await syncLinkedWork(tx, viewer, task, data.status, now);
      if (data.status !== task.status) await reconcileGroup(tx, viewer, task.groupId, now);
      notices.push(...linked.notices);
      return { nextDue, goal, linked };
    });
    if (outcome !== null && "error" in outcome) return fail(outcome.error);
    log.info("tasks.status_changed", { orgId: viewer.orgId, taskId: data.taskId, to: data.status, via: data.via, by: viewer.userId });
    await dispatch(notices);
    refresh();
    const today = dayKey(now, viewer.timezone);
    const nextDue = outcome?.nextDue ?? null;
    const achieved = describeGoalOutcome(outcome?.goal ?? null, today, formatDay) + describeLinked(outcome?.linked ?? null);
    if (data.via === "approve") return ok(undefined, withNextDue("Approved.", nextDue, today) + achieved);
    if (data.via === "send_back") return ok(undefined, "Sent back.");
    return ok(undefined, withNextDue(statusToast(statusDef(catalogOf(viewer.catalogs, taskProjectId), data.status)), nextDue, today) + achieved);
  });
}

// --- update progress --------------------------------------------------------------------------------------------

const progressSchema = z.object({
  taskId: id,
  progress: requiredText(1, LIMITS.progressNote, "Say what you got done."),
  nextAction: optionalText(LIMITS.nextAction),
  /** The status the update leaves the task in; "" keeps it as it is. The one set of statuses, as everywhere. */
  status: z.string().regex(/^[a-z0-9_]{0,64}$/).default(""),
  reason: optionalText(LIMITS.blockedReason),
  blockedBy: optionalText(LIMITS.blockedBy),
  evidence: evidenceList,
  /** Who the task is handed over to (2026-12-05: any number of people, like the assignees); a lone id is still read. */
  handOverTo: z
    .union([z.string().max(64), z.array(id).max(50)])
    .default([])
    .transform((value) => [...new Set((Array.isArray(value) ? value : [value]).filter((each) => each !== ""))]),
  approverId: z.string().max(64).default(""),
  summary: optionalText(LIMITS.completionSummary),
});

/**
 * What the picked status asks for — checked inside the action, where the workspace's catalog exists (zod
 * can't see it). The same rules planTransition enforces, raised early as field errors.
 */
function progressFieldErrors(statuses: StatusCatalog, data: z.infer<typeof progressSchema>): Record<string, string[] | undefined> | null {
  const target = data.status === "" ? null : (statusOf(statuses, data.status) ?? null);
  if (data.status !== "" && target === null) return { status: ["That status doesn't exist."] };
  const errors: Record<string, string[] | undefined> = {};
  const closing = target !== null && (target.closed || asksReason(target));
  if (!closing && data.nextAction === "") errors.nextAction = ["Say what happens next."];
  if (target !== null && asksReason(target) && target.kind !== "merged" && data.reason === "") errors.reason = [reasonPrompt(target)];
  if (target?.kind === "awaiting_approval" && data.approverId === "") errors.approverId = ["Choose who approves it."];
  if (target?.kind === "completed" && data.summary === "") errors.summary = [SUMMARY_REQUIRED];
  return Object.keys(errors).length > 0 ? errors : null;
}
/**
 * The signature action (docs/BRIEF.md §6): what got done, what happens next, and optionally evidence, a handover
 * and a new status (the same six statuses as everywhere else), written in one transaction (the update row, the
 * task's denormalised latest progress and next action, the audit rows) with the notices sent after it commits.
 * A handover makes the chosen people the task's only people. Completing a repeating task makes the next one.
 */
export async function updateProgress(input: z.input<typeof progressSchema>): Promise<ActionResult> {
  return runAction("tasks.progress", progressSchema, input, async (data) => {
    const viewer = await requireViewer();
    const [taskRow] = await db.select({ projectId: tasks.projectId }).from(tasks).where(and(eq(tasks.id, data.taskId), eq(tasks.orgId, viewer.orgId))).limit(1);
    const fieldErrors = { ...progressFieldErrors(catalogOf(viewer.catalogs, taskRow?.projectId), data), ...evidenceCapError(viewer, data.evidence.length) };
    if (Object.keys(fieldErrors).length > 0) return fail("Check the fields below.", fieldErrors);
    const now = new Date();
    const notices: Notice[] = [];
    const outcome = await db.transaction(async (tx): Promise<{ error: string } | { nextDue: string | null; goal: GoalOutcome | null; linked: LinkedOutcome | null }> => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      const { task, assignment, scope } = locked;
      if (!canUpdateProgress(viewer, scope)) throw new GuardError("forbidden");
      assertCodeRedThawed(viewer, task);

      // The people on the task after this update: the handover's people alone, or whoever is on it now.
      const handingOver = data.handOverTo.length > 0 && !sameIds(assignment, data.handOverTo);
      const after = handingOver ? data.handOverTo : assignment;

      // The status the update leaves the task in: what was picked, or no change.
      const target: string | null = data.status === "" || data.status === task.status ? null : data.status;

      const drafts: ActivityDraft[] = [{ kind: "progress_updated", after: { progress: data.progress.slice(0, 500), nextAction: data.nextAction || null } }];
      let patch: Record<string, unknown> = {};
      let goal: GoalOutcome | null = null;
      if (target !== null) {
        const currentDef = statusDef(catalogOf(viewer.catalogs, task.projectId), task.status);
        const toDef = statusDef(catalogOf(viewer.catalogs, task.projectId), target);
        const via: TransitionVia = currentDef.kind === "awaiting_approval" && toDef.kind === "completed" ? "approve" : "status";
        if (!mayMove(viewer, scope, currentDef, toDef, via)) {
          throw new GuardError("forbidden", requiresEditToEnter(toDef) ? `Only people who may edit this task can mark it ${statusWord(toDef)}.` : "Only the approver can complete a task that is waiting for approval.");
        }
        if (toDef.kind === "awaiting_approval") {
          await requireWorker(tx, viewer.orgId, data.approverId, "The approver must be a member of this workspace.");
        }
        const rules = await subTaskRules(tx, viewer.orgId, task, toDef, data.reason, catalogOf(viewer.catalogs, task.projectId));
        if (!rules.ok) return { error: rules.error };
        const plan = planTransition(task, target, { reason: rules.reason, blockedBy: data.blockedBy, approverId: data.approverId || null, summary: data.summary }, now, catalogOf(viewer.catalogs, task.projectId), via);
        if (!plan.ok) return { error: plan.error };
        // Approving names the person who did it as the task's approver, whoever it was sent to (2026-12-06).
        if (via === "approve") plan.patch.approverId = viewer.userId;
        goal = await applyGoalRules(tx, viewer, task, target, now);
        if (goal?.achieved) notices.push(...goalAchievedNotice(viewer, goal.goal, goal.notify));
        patch = plan.patch;
        if (plan.patch.policyChecklist) await syncPolicyChildren(tx, viewer.orgId, task.id, plan.patch.policyChecklist, viewer.userId, now);
        drafts.push(...stampMerge(plan.activities, task, rules.parentTitle));
      } else if (statusDef(catalogOf(viewer.catalogs, task.projectId), task.status).kind === "blocked" && statusDef(catalogOf(viewer.catalogs, task.projectId), data.status === "" ? task.status : data.status).kind === "blocked" && (data.reason !== task.blockedReason || (data.blockedBy || null) !== task.blockedBy)) {
        // Still blocked, with the reason brought up to date.
        patch = { blockedReason: data.reason, blockedBy: data.blockedBy || null };
      }

      if (handingOver) {
        for (const person of data.handOverTo) await requireWorker(tx, viewer.orgId, person, "You can only hand over to members of this workspace.");
        const [beforeNames, afterNames] = await Promise.all([snapshotAssignment(tx, assignment), snapshotAssignment(tx, after)]);
        drafts.push({ kind: "handed_over", before: beforeNames, after: afterNames });
        await applyAssignment(tx, task.id, viewer.userId, assignment, after, now);
        notices.push({
          orgId: viewer.orgId,
          actorId: viewer.userId,
          // Only the people new to it: whoever was already on the task is not "handed" it.
          recipients: data.handOverTo.filter((person) => !assignment.includes(person) && person !== viewer.userId),
          kind: "handover",
          title: `Handed over to you: ${noticeTask(task).title}`,
          body: data.nextAction ? `Next: ${data.nextAction}` : data.progress.slice(0, 200),
          href: taskHref(task.id),
        });
      }
      notices.push(...(await noticesFor(tx, viewer, noticeTask(task), after, drafts, data.approverId || task.approverId, data.progress.slice(0, 200))));
      // A plain update (no move) is a progress post; when the status moved, the status_changed notice above
      // already carries the news and one submit stays one notice (2026-12-11).
      if (target === null) {
        const people = [...new Set(task.createdBy === null ? after : [...after, task.createdBy])];
        if (people.length > 0) notices.push({ orgId: viewer.orgId, actorId: viewer.userId, recipients: people, kind: "progress", title: `Update on ${noticeTask(task).title}`, body: data.progress.slice(0, 200), href: taskHref(task.id) });
      }
      drafts.push(...(await insertLinks(tx, task.id, viewer.userId, data.evidence, now)));

      await tx.insert(taskUpdates).values({
        taskId: task.id,
        authorId: viewer.userId,
        kind: "progress",
        body: data.progress,
        nextAction: data.nextAction || null,
        blocker: statusDef(catalogOf(viewer.catalogs, task.projectId), data.status === "" ? task.status : data.status).kind === "blocked" ? data.reason : null,
        createdAt: now,
      });
      await tx
        .update(tasks)
        .set({ ...patch, latestProgress: data.progress, nextAction: data.nextAction || null, updatedAt: now })
        .where(eq(tasks.id, task.id));
      if (patch.policyChecklist) await materializePolicies(tx, viewer.orgId, task.id, viewer.userId, now);
      await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, drafts, now);
      const nextDue = target !== null && statusDef(catalogOf(viewer.catalogs, task.projectId), target).kind === "completed" ? await spawnNextOccurrence(tx, viewer, task, after, now) : null;
      // The comment it was made from (lib/dal/comment-tasks.ts).
      const linked = target !== null ? await syncLinkedWork(tx, viewer, task, target, now) : null;
      if (target !== null && target !== task.status) await reconcileGroup(tx, viewer, task.groupId, now);
      if (linked !== null) notices.push(...linked.notices);
      return { nextDue, goal, linked };
    });
    if ("error" in outcome) return fail(outcome.error);
    log.info("tasks.progress_updated", { orgId: viewer.orgId, taskId: data.taskId, by: viewer.userId, status: data.status || null });
    await dispatch(notices);
    refresh();
    const today = dayKey(now, viewer.timezone);
    return ok(undefined, withNextDue("Update saved.", outcome.nextDue, today) + describeGoalOutcome(outcome.goal, today, formatDay) + describeLinked(outcome.linked));
  });
}

// --- task policies ------------------------------------------------------------------------------------------------

const policyCheckSchema = z.object({ taskId: id, itemId: id, checked: z.boolean(), sign: z.boolean().default(false) });

/** Assignees record each required policy check before the task can be sent for independent approval. */
export async function setPolicyChecklistItem(input: z.input<typeof policyCheckSchema>): Promise<ActionResult> {
  return runAction("tasks.policy_check", policyCheckSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      const { task, scope } = locked;
      if (!canUpdateProgress(viewer, scope) || (!scope.assigneeIds.includes(viewer.userId) && !canEditTask(viewer, scope))) throw new GuardError("forbidden");
      assertCodeRedThawed(viewer, task);
      const policyDef = statusDef(catalogOf(viewer.catalogs, task.projectId), task.status);
      if (policyDef.closed || policyDef.kind === "awaiting_approval") {
        throw new GuardError("conflict", "Policy checks are locked while this task is awaiting approval or closed.");
      }
      const current = task.policyChecklist ?? [];
      const item = current.find((candidate) => candidate.id === data.itemId);
      if (!item) throw new GuardError("not_found", "That policy check is no longer on this task.");
      if (data.sign && (!requiresPolicySignature(item) || !item.checkedAt || !item.checkedBy)) throw new GuardError("conflict", "Tick the requirement before signing it.");
      if (data.sign && item.policySignoff === "independent" && item.checkedBy === viewer.userId) throw new GuardError("forbidden", "A different authorized teammate must sign this requirement.");
      const policyChecklist = current.map((candidate) => candidate.id !== data.itemId ? candidate : data.sign
        ? { ...candidate, signedAt: now.toISOString(), signedBy: viewer.userId }
        : { ...candidate, checkedAt: data.checked ? now.toISOString() : null, checkedBy: data.checked ? viewer.userId : null, ...(candidate.policyId ? { signedAt: null, signedBy: null } : {}) });
      await syncPolicyChildren(tx, viewer.orgId, task.id, policyChecklist, viewer.userId, now);
      await tx.update(tasks).set({ policyChecklist, updatedAt: now }).where(eq(tasks.id, task.id));
      await recordActivity(
        tx,
        { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId },
        [{ kind: "edited", before: { policyItemId: item.id, policyChecked: item.checkedAt !== null }, after: { policyItemId: item.id, policyChecked: data.checked, policySigned: data.sign } }],
        now,
      );
    });
    refresh();
    return ok(undefined, data.sign ? "Policy requirement signed." : data.checked ? "Policy check marked met." : "Policy check reopened.");
  });
}

// --- comments and evidence ----------------------------------------------------------------------------------------

// A comment may be images alone (2026-12-14): the text is required only when nothing is attached.
const commentSchema = z
  .object({
    taskId: id, body: optionalText(LIMITS.comment), mentionIds: idList, linkIds: idList,
    attachmentIds: z.array(id).max(LIMITS.attachmentsPerComment, `A comment can carry ${LIMITS.attachmentsPerComment} images at most.`).default([]),
    chatReply: commentReply.optional(),
  })
  .refine((data) => !data.chatReply || !(data.mentionIds.length || data.linkIds.length || data.attachmentIds.length), "Chat replies are text only.")
  .refine((data) => data.body.trim() !== "" || data.attachmentIds.length > 0, { message: "Write a comment first.", path: ["body"] });

/**
 * A comment joins the task's timeline (open until someone resolves it); the people on the task and its creator hear
 * about it. Members tagged in it hear that they were tagged instead, and find the task in their Needs attention
 * while the comment is open (the 2026-12-03 ticket).
 */
export async function addComment(input: z.input<typeof commentSchema>): Promise<ActionResult> {
  return runAction("tasks.comment", commentSchema, input, async (data) => {
    const viewer = data.chatReply ? await chatViewer(data.chatReply) : await requireViewer();
    const now = new Date();
    const notices = await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      const { task, assignment, scope } = locked;
      if (!canUpdateProgress(viewer, scope)) throw new GuardError("forbidden");
      const peer = data.chatReply ? await commentReplyTarget(tx, viewer, task.id, data.chatReply) : undefined;
      if (peer === null) return []; // Already posted by this send.
      const mentions = await validateAssignment(tx, viewer.orgId, data.mentionIds, "Everyone tagged must be a member of this workspace.");
      const linkRows =
        data.linkIds.length === 0
          ? []
          : await tx
              .select({ id: taskLinks.id })
              .from(taskLinks)
              .where(and(eq(taskLinks.taskId, task.id), inArray(taskLinks.id, data.linkIds)));
      if (linkRows.length !== new Set(data.linkIds).size) throw new GuardError("conflict", "Only links attached to this task can be mentioned.");
      const linkMentions = linkRows.map((row) => row.id);
      const [comment] = await tx
        .insert(taskUpdates)
        .values({ taskId: task.id, authorId: viewer.userId, kind: "comment", body: data.body, mentions: mentions.length > 0 ? mentions : null, link_mentions: linkMentions.length > 0 ? linkMentions : null, createdAt: now })
        .returning({ id: taskUpdates.id });
      const imageIds = [...new Set(data.attachmentIds)];
      await claimAttachments(tx, viewer, task.id, comment.id, imageIds);
      await shareComment(tx, viewer, task.id, comment.id, peer ? [peer] : mentions, now, data.chatReply);
      await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, task.id));
      // Notices and the audit excerpt stay text: an image-only comment reads "(1 image)".
      const excerpt = [data.body.slice(0, 200), imagesNote(imageIds.length)].filter(Boolean).join(" ");
      await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, [{ kind: "commented", after: { excerpt, commentId: comment.id } }], now);
      const out: Notice[] = [];
      // A comment is work starting (2026-12-14): untouched or closed work moves to the in-progress bearer.
      // Frozen work reads but doesn't move, and blocked stays blocked — a comment can't unblock it.
      const catalog = catalogOf(viewer.catalogs, task.projectId);
      const startTarget = commentStartTarget(catalog, task.status);
      if (startTarget !== null && !codeRedFrozen(task, viewer)) {
        const plan = planTransition(task, startTarget, {}, now, catalog);
        if (plan.ok && plan.patch.status !== undefined) {
          await tx.update(tasks).set(plan.patch).where(eq(tasks.id, task.id));
          if (plan.patch.policyChecklist) {
            await syncPolicyChildren(tx, viewer.orgId, task.id, plan.patch.policyChecklist, viewer.userId, now);
            await materializePolicies(tx, viewer.orgId, task.id, viewer.userId, now);
          }
          await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, plan.activities, now);
          // The same follow-on a hand-picked status would run: reopening can un-achieve a goal and open
          // the comment this task was made from again.
          const goal = await applyGoalRules(tx, viewer, task, startTarget, now);
          const linked = await syncLinkedWork(tx, viewer, task, startTarget, now);
          if (goal?.achieved) out.push(...goalAchievedNotice(viewer, goal.goal, goal.notify));
          out.push(...linked.notices);
        }
      }
      if (mentions.length > 0) out.push({ orgId: viewer.orgId, actorId: viewer.userId, recipients: mentions, kind: "mentioned", title: `Mentioned you on ${noticeTask(task).title}`, body: excerpt, href: `${taskHref(task.id)}#comment-${comment.id}` });
      const recipients = [...new Set([...assignment, task.createdBy])].filter((userId) => userId !== viewer.userId && !mentions.includes(userId));
      out.push({ orgId: viewer.orgId, actorId: viewer.userId, recipients, kind: "commented", title: `New comment on ${noticeTask(task).title}`, body: excerpt, href: `${taskHref(task.id)}#comment-${comment.id}` });
      return out;
    });
    log.info("tasks.commented", { orgId: viewer.orgId, taskId: data.taskId, by: viewer.userId });
    await dispatch(notices);
    refresh();
    return ok(undefined, "Comment added.");
  });
}

const resolveSchema = z.object({ taskId: id, commentId: id, resolved: z.boolean() });

/**
 * Marks a comment resolved, or open again. A task can't be completed while a comment is open (lib/tasks/transitions.ts),
 * so this is how a question on a task gets closed off. Anyone who may work on the task may do it; the audit trail
 * keeps who and when.
 */
export async function setCommentResolved(input: z.input<typeof resolveSchema>): Promise<ActionResult> {
  return runAction("tasks.comment_resolve", resolveSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const notices: Notice[] = [];
    const changed = await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      if (!canResolveComment(viewer, locked.scope)) throw new GuardError("forbidden");
      const comment = await lockComment(tx, locked.task.id, data.commentId);
      if (comment === null) throw new GuardError("not_found", "That comment doesn't exist, or you can't see it.");
      if ((comment.resolvedAt !== null) === data.resolved) return false;
      // A comment with an open task made from it waits for that task (2026-11-11 log): it resolves itself when the task is closed.
      if (data.resolved) {
        const waitingFor = await openTasksFromComment(tx, viewer.orgId, comment.id);
        if (waitingFor.length > 0) throw new GuardError("conflict", commentWaitsMessage(waitingFor.map((each) => each.title)));
      }
      await tx
        .update(taskUpdates)
        .set({ resolvedAt: data.resolved ? now : null, resolvedBy: data.resolved ? viewer.userId : null })
        .where(eq(taskUpdates.id, comment.id));
      await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, locked.task.id));
      await recordActivity(tx, { orgId: viewer.orgId, taskId: locked.task.id, actorId: viewer.userId }, [{ kind: data.resolved ? "comment_resolved" : "comment_reopened", after: { commentId: comment.id } }], now);
      // The person who asked hears that their comment was dealt with (2026-11-07 log), unless they resolved it themselves.
      if (data.resolved && comment.authorId !== viewer.userId) {
        notices.push({
          orgId: viewer.orgId,
          actorId: viewer.userId,
          recipients: [comment.authorId],
          kind: "comment_resolved",
          title: `Your comment on ${noticeTask(locked.task).title} was resolved`,
          body: comment.body.slice(0, 200),
          href: taskHref(locked.task.id),
        });
      }
      return true;
    });
    if (!changed) return ok(undefined);
    log.info("tasks.comment_resolved", { orgId: viewer.orgId, taskId: data.taskId, commentId: data.commentId, resolved: data.resolved, by: viewer.userId });
    await dispatch(notices);
    refresh();
    return ok(undefined, data.resolved ? "Comment resolved." : "Comment reopened.");
  });
}

const assignCommentSchema = z.object({ taskId: id, commentId: id, userIds: idList });

/**
 * Tags people on an already-posted comment without touching its text (the 2026-12-07 ticket): it writes the
 * same `mentions` the composer's @ writes, so a tagged person is told and finds the comment in Tagged in
 * comments while it is open. The saved list replaces the old one — unticking everyone clears the tags.
 * Anyone who may work on the task may do it, like resolving.
 */
export async function assignComment(input: z.input<typeof assignCommentSchema>): Promise<ActionResult> {
  return runAction("tasks.comment_assign", assignCommentSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const notices: Notice[] = [];
    const changed = await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      if (!canResolveComment(viewer, locked.scope)) throw new GuardError("forbidden");
      const comment = await lockComment(tx, locked.task.id, data.commentId);
      if (comment === null) throw new GuardError("not_found", "That comment doesn't exist, or you can't see it.");
      const userIds = await validateAssignment(tx, viewer.orgId, data.userIds, "Everyone tagged must be a member of this workspace.");
      const before = comment.mentions ?? [];
      if (sameIds(before, userIds)) return false;
      await tx.update(taskUpdates).set({ mentions: userIds.length > 0 ? userIds : null }).where(eq(taskUpdates.id, comment.id));
      await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, locked.task.id));
      // Names are stored in the audit row, so the line still reads right after a rename or a deletion.
      const [was, now_] = await Promise.all([snapshotAssignment(tx, before), snapshotAssignment(tx, userIds)]);
      await recordActivity(tx, { orgId: viewer.orgId, taskId: locked.task.id, actorId: viewer.userId }, [{ kind: "comment_tagged", before: { commentId: comment.id, tagged: listNames(was) }, after: { commentId: comment.id, tagged: listNames(now_) } }], now);
      // Only the newly tagged hear about it: the people already tagged were told when the comment was posted.
      const added = userIds.filter((userId) => !before.includes(userId) && userId !== viewer.userId);
      await shareComment(tx, viewer, locked.task.id, comment.id, added, now);
      if (added.length > 0)
        notices.push({ orgId: viewer.orgId, actorId: viewer.userId, recipients: added, kind: "mentioned", title: `Tagged you in a comment on ${noticeTask(locked.task).title}`, body: comment.body.slice(0, 200), href: `${taskHref(locked.task.id)}#comment-${comment.id}` });
      return true;
    });
    if (!changed) return ok(undefined);
    log.info("tasks.comment_tagged", { orgId: viewer.orgId, taskId: data.taskId, commentId: data.commentId, by: viewer.userId });
    await dispatch(notices);
    refresh();
    return ok(undefined, "Comment tags updated.");
  });
}

const linkSchema = z.object({
  taskId: id,
  links: z.array(evidenceItem).min(1, "Add a link first.").max(LIMITS.evidenceLinks),
});

/** Evidence on its own (outside an update): anyone who may update progress may add links. */
export async function addLink(input: z.input<typeof linkSchema>): Promise<ActionResult> {
  return runAction("tasks.link_add", linkSchema, input, async (data) => {
    const viewer = await requireViewer();
    const overCap = evidenceCapError(viewer, data.links.length);
    if (overCap !== null) return fail("Check the fields below.", { links: overCap.evidence });
    const now = new Date();
    await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      if (!canUpdateProgress(viewer, locked.scope)) throw new GuardError("forbidden");
      assertCodeRedThawed(viewer, locked.task);
      const drafts = await insertLinks(tx, locked.task.id, viewer.userId, data.links, now);
      await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, locked.task.id));
      await recordActivity(tx, { orgId: viewer.orgId, taskId: locked.task.id, actorId: viewer.userId }, drafts, now);
    });
    log.info("tasks.link_added", { orgId: viewer.orgId, taskId: data.taskId, by: viewer.userId });
    refresh();
    return ok(undefined, data.links.length === 1 ? "Link added." : `${data.links.length} links added.`);
  });
}

const removeLinkSchema = z.object({ taskId: id, linkId: id });

/** Removes an evidence link: people who may edit the task, or whoever added the link. The removal is audited. */
export async function removeLink(input: z.input<typeof removeLinkSchema>): Promise<ActionResult> {
  return runAction("tasks.link_remove", removeLinkSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      const [link] = await tx
        .select({ id: taskLinks.id, url: taskLinks.url, label: taskLinks.label, addedBy: taskLinks.addedBy })
        .from(taskLinks)
        .where(and(eq(taskLinks.id, data.linkId), eq(taskLinks.taskId, locked.task.id)));
      if (!link) throw new GuardError("not_found");
      if (!canEditTask(viewer, locked.scope) && !(link.addedBy === viewer.userId && canUpdateProgress(viewer, locked.scope))) throw new GuardError("forbidden");
      assertCodeRedThawed(viewer, locked.task);
      await tx.delete(taskLinks).where(eq(taskLinks.id, link.id));
      await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, locked.task.id));
      await recordActivity(tx, { orgId: viewer.orgId, taskId: locked.task.id, actorId: viewer.userId }, [{ kind: "link_removed", before: { url: link.url, label: link.label } }], now);
    });
    log.info("tasks.link_removed", { orgId: viewer.orgId, taskId: data.taskId, by: viewer.userId });
    refresh();
    return ok(undefined, "Link removed.");
  });
}

// --- code red (2026-12-01 log) --------------------------------------------------------------------------------------

const codeRedFlagSchema = z.object({ taskId: id, codeRed: z.boolean() });

/**
 * Flags a task as its project's critical work while the code red is on, or clears the flag. A leader or admin
 * decides what is critical — members can't flag their own work to step around a strict freeze (flagging itself is
 * never frozen: it is the way a task is brought into the incident).
 */
export async function setTaskCodeRed(input: z.input<typeof codeRedFlagSchema>): Promise<ActionResult> {
  return runAction("tasks.code_red", codeRedFlagSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const changed = await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      if (!canManagePlanning(viewer)) throw new GuardError("forbidden", "Only leaders and admins flag code-red tasks.");
      await assertNotEditLocked(tx, viewer, data.taskId);
      const { task } = locked;
      if (task.codeRed === data.codeRed) return false;
      await tx.update(tasks).set({ codeRed: data.codeRed, updatedAt: now }).where(eq(tasks.id, task.id));
      await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, [{ kind: "edited", before: { codeRed: task.codeRed }, after: { codeRed: data.codeRed } }], now);
      return true;
    });
    if (!changed) return ok(undefined);
    log.info("tasks.code_red", { orgId: viewer.orgId, taskId: data.taskId, codeRed: data.codeRed, by: viewer.userId });
    refresh();
    return ok(undefined, data.codeRed ? "Flagged as code red." : "Code red flag removed.");
  });
}

// --- reads for client components ----------------------------------------------------------------------------------

const moreSchema = z.object({ query: z.record(z.string(), z.string()), cursor: id });

/** The next page of the task list for the same filters (the list's "Load more"); the project comes from the navigation's scope. */
export async function loadMoreTasks(input: z.input<typeof moreSchema>): Promise<ActionResult<TaskPage>> {
  return runAction("tasks.more", moreSchema, input, async ({ query, cursor }) => {
    const viewer = await requireViewer();
    const project = await projectScopeFor(viewer);
    return ok(await listTasks(viewer, parseFilters(query, project), { today: dayKey(new Date(), viewer.timezone), cursor }));
  });
}

const historySchema = z.object({ taskId: id, cursor: id.nullable(), show: z.enum(HISTORY_FILTERS).default("all") });

/** A page of a task's comments and history: the first (no cursor) or the next one, of everything or of one kind. */
export async function loadHistory(input: z.input<typeof historySchema>): Promise<ActionResult<HistoryPage>> {
  return runAction("tasks.history", historySchema, input, async ({ taskId, cursor, show }) => {
    const viewer = await requireViewer();
    const task = await getTaskBasics(viewer, taskId);
    if (task === null || !canReadTask(viewer, task.scope)) throw new GuardError("not_found");
    return ok(await listHistory(viewer, taskId, cursor, new Date(), show));
  });
}

const searchSchema = z.object({ q: z.string().max(LIMITS.search) });

/** Tasks for the command palette: a title and description search, or the most recently touched ones when nothing is typed. */
export async function paletteSearch(input: z.input<typeof searchSchema>): Promise<ActionResult<TaskListItem[]>> {
  return runAction("tasks.search", searchSchema, input, async ({ q }) => {
    const viewer = await requireViewer();
    return ok(q.trim() === "" ? await recentTasks(viewer) : await searchTasks(viewer, q));
  });
}

/** The palette's Recent list: the tasks this person opened last, on any device (2026-12-14). */
export async function paletteViewed(): Promise<ActionResult<TaskListItem[]>> {
  return runAction("tasks.viewed", z.object({}), {}, async () => {
    const viewer = await requireViewer();
    return ok(await viewedTasks(viewer));
  });
}

/** Whether this person gets "From a meeting": the role allows it and the workspace has an engine for them. */
const offersCapture = async (viewer: Viewer, email: string | null) => canCapture(viewer) && (await captureEngineFor(email, viewer.orgId)) !== null;

/** What the palette may offer this viewer: their navigation, whether they can create tasks, and capture. */
export async function getPaletteContext(): Promise<ActionResult<{ nav: NavKey[]; canCreate: boolean; canCapture: boolean; worker: boolean }>> {
  return runAction("tasks.palette_context", z.object({}), {}, async () => {
    const { viewer, user } = await requireViewerContext();
    return ok({ nav: navFor(viewer), canCreate: canCreateTask(viewer), canCapture: await offersCapture(viewer, user.email), worker: viewer.orgRole !== "stakeholder" });
  });
}

/** The New task form's pickers. */
export async function getTaskFormOptions(): Promise<ActionResult<TaskFormOptions>> {
  return runAction("tasks.form_options", z.object({}), {}, async () => {
    const { viewer, user } = await requireViewerContext();
    if (!canCreateTask(viewer)) throw new GuardError("forbidden");
    return ok({ ...(await taskFormOptions(viewer)), canCapture: await offersCapture(viewer, user.email) });
  });
}

/** What the Update progress dialog and the status dialogs need about one task. */
export async function getUpdateContext(input: { taskId: string }): Promise<ActionResult<UpdateContext>> {
  return runAction("tasks.update_context", z.object({ taskId: id }), input, async ({ taskId }) => {
    const viewer = await requireViewer();
    const [task, people] = await Promise.all([getTaskBasics(viewer, taskId), taskPeople(viewer)]);
    if (task === null || !canReadTask(viewer, task.scope)) throw new GuardError("not_found");
    return ok({
      task: {
        id: task.id,
        // The dialogs name a goal's closer by its goal, as the lists do.
        title: task.closer ? closerLabel(task.title, task.closer.goalTitle) : task.title,
        status: task.status,
        assigneeIds: task.assigneeIds,
        policyChecklist: task.policyChecklist,
        startedAt: task.startedAt?.toISOString() ?? null,
        nextAction: task.nextAction,
        blockedReason: task.blockedReason,
        blockedBy: task.blockedBy,
        openComments: task.openComments,
        commentsWaitingOnTasks: task.commentsWaiting,
        fromComment: task.fromComment,
        repeats: task.recurrence ? describeRecurrence(task.recurrence, task.dueDate) : null,
        parent: task.parent,
        openSubTasks: task.openSubTasks,
        closer: task.closer,
        codeRed: task.codeRed,
        projectCodeRedMode: task.projectCodeRedMode,
        requireStarted: task.requireStarted,
      },
      people,
      defaultApprover: defaultApproverFor(people, task.approverId, task.assigneeIds),
      statuses: catalogOf(viewer.catalogs, task.projectId),
      evidenceLimit: limitOf(viewer.limits, "evidenceLinks"),
      frozen: codeRedFrozen(task, viewer),
      abilities: {
        edit: canEditTask(viewer, task.scope),
        progress: canUpdateProgress(viewer, task.scope),
        approve: canApproveTask(viewer, task.scope),
        reject: canRejectTask(viewer, task.scope),
        decideProposal: false,
      },
    });
  });
}

// --- delete ----------------------------------------------------------------------------------------------------

const deleteSchema = z.object({ taskId: id });

/** Removes the task and everything hanging off it (assignees, updates, links, history — all cascade). A proposer may withdraw their own open proposal; a maker their local task. */
export async function deleteTask(input: z.input<typeof deleteSchema>): Promise<ActionResult> {
  return runAction("tasks.delete", deleteSchema, input, async (data) => {
    const viewer = await requireViewer();
    const was = await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      if (!canDeleteTask(viewer, locked.scope)) throw new GuardError("forbidden", "Only leaders and admins can delete tasks.");
      assertCodeRedThawed(viewer, locked.task);
      if (locked.task.goalCloser) throw new GuardError("forbidden", closerDeleteMessage(locked.task.goalTitle));
      // A group it leaves with one task is not a group any more (2026-11-11 log).
      await leaveGroup(tx, viewer, locked.task, new Date(), { record: false });
      await deletePolicyChildren(tx, viewer.orgId, data.taskId);
      await tx.delete(tasks).where(and(eq(tasks.id, data.taskId), eq(tasks.orgId, viewer.orgId)));
      if (locked.task.parentTaskId !== null && isLive(locked.task)) await recordOnParent(tx, viewer, locked.task.parentTaskId, "deleted", locked.task, new Date());
      await tx.delete(notifications).where(and(eq(notifications.orgId, viewer.orgId), eq(notifications.href, `/tasks/${data.taskId}`)));
      return locked.task.proposalStatus;
    });
    log.info("tasks.deleted", { orgId: viewer.orgId, taskId: data.taskId, by: viewer.userId });
    refresh();
    return ok(undefined, was === "pending" || was === "declined" ? "Proposal withdrawn." : was === "local" ? "Local task deleted." : "Task deleted.");
  });
}

// --- several tasks at once (docs/PLAN.md, 2026-11-04 log) ---------------------------------------------------------

const bulkIds = z.array(id).min(1, "Pick at least one task.").max(100, "Pick at most 100 tasks at a time.");

export type BulkOutcome = { done: number; failed: { id: string; title: string; error: string }[] };
type Locked = NonNullable<Awaited<ReturnType<typeof lockTask>>>;

/**
 * Runs `each` for every task in a transaction of its own, so one refusal never undoes the others. A refusal is
 * named with the task's title and the reason, in the words the task's own page would use.
 */
async function runBulk(viewer: Viewer, taskIds: string[], each: (tx: Tx, locked: Locked) => Promise<Notice[]>): Promise<{ outcome: BulkOutcome; notices: Notice[] }> {
  const outcome: BulkOutcome = { done: 0, failed: [] };
  const notices: Notice[] = [];
  for (const taskId of [...new Set(taskIds)]) {
    let title = "A task";
    try {
      notices.push(
        ...(await db.transaction(async (tx) => {
          const locked = await lockTask(tx, viewer.orgId, taskId);
          // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
          await assertNotEditLocked(tx, viewer, taskId);
          if (locked === null) throw new GuardError("not_found", "That task doesn't exist, or you can't see it.");
          title = locked.task.title;
          return each(tx, locked);
        })),
      );
      outcome.done += 1;
    } catch (error) {
      if (!(error instanceof GuardError)) throw error;
      outcome.failed.push({ id: taskId, title, error: guardMessage(error) });
    }
  }
  return { outcome, notices };
}

/** "3 tasks marked completed. 1 couldn't: “Fix the digest” (Resolve the 2 open comments…)." Nothing done is a failure. */
function bulkResult<T extends BulkOutcome>(outcome: T, did: string, headline?: string): ActionResult<T> {
  const head = outcome.done > 0 ? (headline ?? `${outcome.done} ${outcome.done === 1 ? "task" : "tasks"} ${did}.`) : "";
  if (outcome.failed.length === 0) return ok(outcome, head);
  const tail = `${outcome.failed.length} couldn't: ${outcome.failed.map((each) => `“${each.title}” (${each.error})`).join("; ")}`;
  if (outcome.done === 0) return fail(`Nothing changed. ${tail}`);
  return ok(outcome, `${head} ${tail}`);
}

const bulkStatusSchema = z.object({
  taskIds: bulkIds,
  status: z.string().regex(/^[a-z0-9_]{1,64}$/),
  reason: optionalText(LIMITS.blockedReason),
  blockedBy: optionalText(LIMITS.blockedBy),
  approverId: z.string().max(64).default(""),
  summary: optionalText(LIMITS.completionSummary),
});

/** The same status change as the row menu makes, for every ticked task, with one reason / approver / summary. */
export async function bulkChangeStatus(input: z.input<typeof bulkStatusSchema>): Promise<ActionResult<BulkOutcome>> {
  return runAction("tasks.bulk_status", bulkStatusSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const { outcome, notices } = await runBulk(viewer, data.taskIds, async (tx, { task, assignment, scope }) => {
      const toDef = statusDef(catalogOf(viewer.catalogs, task.projectId), data.status);
      const via: TransitionVia = statusDef(catalogOf(viewer.catalogs, task.projectId), task.status).kind === "awaiting_approval" && toDef.kind === "completed" ? "approve" : "status";
      if (!mayMove(viewer, scope, statusDef(catalogOf(viewer.catalogs, task.projectId), task.status), toDef, via)) throw new GuardError("forbidden", "you can't change its status");
      assertCodeRedThawed(viewer, task);
      if (toDef.kind === "awaiting_approval" && data.approverId) {
        await requireWorker(tx, viewer.orgId, data.approverId, "The approver must be a member of this workspace.");
      }
      const rules = await subTaskRules(tx, viewer.orgId, task, toDef, data.reason, catalogOf(viewer.catalogs, task.projectId));
      if (!rules.ok) throw new GuardError("conflict", rules.error);
      const plan = planTransition(task, data.status, { reason: rules.reason, blockedBy: data.blockedBy, approverId: data.approverId || null, summary: data.summary }, now, catalogOf(viewer.catalogs, task.projectId), via);
      if (!plan.ok) throw new GuardError("conflict", plan.error);
      // Approving names the person who did it as the task's approver, whoever it was sent to (2026-12-06).
      if (via === "approve") plan.patch.approverId = viewer.userId;
      if (plan.activities.length === 0) return [];
      const goal = await applyGoalRules(tx, viewer, task, data.status, now);
      await tx.update(tasks).set({ ...plan.patch, updatedAt: now }).where(eq(tasks.id, task.id));
      if (plan.patch.policyChecklist) {
        await syncPolicyChildren(tx, viewer.orgId, task.id, plan.patch.policyChecklist, viewer.userId, now);
        await materializePolicies(tx, viewer.orgId, task.id, viewer.userId, now);
      }
      await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, stampMerge(plan.activities, task, rules.parentTitle), now);
      const sent = await noticesFor(tx, viewer, noticeTask(task), assignment, plan.activities, data.approverId || task.approverId, null);
      if (toDef.kind === "completed") await spawnNextOccurrence(tx, viewer, task, assignment, now);
      // The comment it was made from (lib/dal/comment-tasks.ts).
      sent.push(...(await syncLinkedWork(tx, viewer, task, data.status, now)).notices);
      if (data.status !== task.status) await reconcileGroup(tx, viewer, task.groupId, now);
      return goal?.achieved ? [...sent, ...goalAchievedNotice(viewer, goal.goal, goal.notify)] : sent;
    });
    log.info("tasks.bulk_status", { orgId: viewer.orgId, to: data.status, done: outcome.done, failed: outcome.failed.length, by: viewer.userId });
    await dispatch(notices);
    refresh();
    return bulkResult(outcome, `marked ${statusWord(statusDef(viewer.statuses, data.status))}`);
  });
}

const bulkAssignSchema = z.object({ taskIds: bulkIds, assigneeIds: idList, mode: z.enum(["replace", "add"]).default("replace") });

/** Puts these people on every ticked task (replacing whoever is on it, or adding to them). */
export async function bulkAssign(input: z.input<typeof bulkAssignSchema>): Promise<ActionResult<BulkOutcome>> {
  return runAction("tasks.bulk_assign", bulkAssignSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const { outcome, notices } = await runBulk(viewer, data.taskIds, async (tx, { task, assignment: before, scope }) => {
      if (!canEditTask(viewer, scope)) throw new GuardError("forbidden", "you can't edit it");
      assertCodeRedThawed(viewer, task);
      const wanted = data.mode === "add" ? [...new Set([...before, ...data.assigneeIds])] : data.assigneeIds;
      const after = await validateAssignment(tx, viewer.orgId, wanted);
      if (sameIds(before, after)) return [];
      await applyAssignment(tx, task.id, viewer.userId, before, after, now);
      await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, task.id));
      const [beforeNames, afterNames] = await Promise.all([snapshotAssignment(tx, before), snapshotAssignment(tx, after)]);
      await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, [{ kind: "assigned", before: beforeNames, after: afterNames }], now);
      return task.proposalStatus === null || task.proposalStatus === "approved" ? assignedNotice(viewer, noticeTask(task), after.filter((userId) => !before.includes(userId)), false) : [];
    });
    log.info("tasks.bulk_assign", { orgId: viewer.orgId, mode: data.mode, people: data.assigneeIds.length, done: outcome.done, failed: outcome.failed.length, by: viewer.userId });
    await dispatch(notices);
    refresh();
    return bulkResult(outcome, data.mode === "add" ? "given more people" : data.assigneeIds.length === 0 ? "unassigned" : "assigned");
  });
}

const bulkMoveSchema = z.object({ taskIds: bulkIds, projectId: z.string().max(64).default(""), goalId: z.string().max(64).default("") });

/** Puts every ticked task in a project and, if given, a goal; neither makes them standalone tasks. */
export async function bulkMove(input: z.input<typeof bulkMoveSchema>): Promise<ActionResult<BulkOutcome>> {
  return runAction("tasks.bulk_move", bulkMoveSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    let localAgain = 0;
    const { outcome, notices } = await runBulk(viewer, data.taskIds, async (tx, { task, scope }) => {
      if (!canEditTask(viewer, scope)) throw new GuardError("forbidden", "you can't edit it");
      assertCodeRedThawed(viewer, task);
      const placement = await resolvePlacement(tx, viewer.orgId, data);
      if ((task.projectId ?? null) === placement.projectId && (task.goalId ?? null) === placement.goalId) return [];
      if (task.goalCloser) throw new GuardError("forbidden", "it marks its goal achieved and stays with it");
      if (task.parentTaskId !== null) throw new GuardError("forbidden", "it is a sub-task: move its parent");
      const project = placement.projectId ? await findProject(tx, viewer.orgId, placement.projectId) : null;
      const goal = placement.goalId ? await findGoal(tx, viewer.orgId, placement.goalId) : null;
      await tx.update(tasks).set({ projectId: placement.projectId, goalId: placement.goalId, updatedAt: now }).where(eq(tasks.id, task.id));
      await recordActivity(
        tx,
        { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId },
        [{ kind: "edited", before: { projectId: task.projectId, goalId: task.goalId }, after: { projectId: placement.projectId, projectName: project?.name ?? null, goalId: placement.goalId, goalTitle: goal?.title ?? null } }],
        now,
      );
      await moveSubTasksWith(tx, viewer, task.id, placement, now);
      // The same two rules as a single move (editTask): an achieved goal there is active again; sign-off there re-gates it.
      if (placement.goalId !== null && placement.goalId !== task.goalId && isLive(task)) await reopenGoalForNewWork(tx, viewer, placement.goalId, now);
      const regate = await regateMovedTask(tx, viewer, task, placement, now);
      if (regate || placement.projectId !== task.projectId) await reconcileGroup(tx, viewer, task.groupId, now);
      if (!isClosedFor(viewer.catalogs, task)) await materializePolicies(tx, viewer.orgId, task.id, viewer.userId, now);
      if (regate?.became === "local") localAgain += 1;
      return regate?.notices ?? [];
    });
    log.info("tasks.bulk_move", { orgId: viewer.orgId, projectId: data.projectId || null, goalId: data.goalId || null, done: outcome.done, failed: outcome.failed.length, localAgain, by: viewer.userId });
    await dispatch(notices);
    refresh();
    const result = bulkResult(outcome, data.projectId || data.goalId ? "moved" : "made standalone");
    if (!result.ok || localAgain === 0) return result;
    return ok(result.data, `${result.message ?? ""} Sign-off applies there, so ${localAgain === 1 ? "one of them is" : `${localAgain} of them are`} local again until sent for sign-off.`.trim());
  });
}

const bulkAttachSchema = z.object({ taskIds: bulkIds, parentId: id });

/**
 * Makes the ticked tasks sub-tasks of one task (the selection bar's "Make sub-tasks of…"): each is attached under
 * it; the parent itself, if ticked, is skipped. Not grouping: tasks grouped together stay equals (actions/task-groups.ts).
 */
export async function bulkAttach(input: z.input<typeof bulkAttachSchema>): Promise<ActionResult<BulkOutcome>> {
  return runAction("tasks.bulk_attach", bulkAttachSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const { outcome } = await runBulk(
      viewer,
      data.taskIds.filter((taskId) => taskId !== data.parentId),
      async (tx, child) => {
        const parent = await lockTask(tx, viewer.orgId, data.parentId);
        if (parent === null) throw new GuardError("not_found", "the parent task was not found");
        await attachUnder(tx, viewer, child, parent, now);
        return [];
      },
    );
    log.info("tasks.bulk_attach", { orgId: viewer.orgId, parentId: data.parentId, done: outcome.done, failed: outcome.failed.length, by: viewer.userId });
    refresh();
    return bulkResult(outcome, "attached");
  });
}

const bulkSendSchema = z.object({ taskIds: bulkIds });

/**
 * Sends every ticked local task on (docs/PLAN.md, 2026-11-06 log): for sign-off where its goal or project still asks
 * for it, published at once where none applies any more. Each in its own transaction; the toast says how many went
 * each way, and names the ones that couldn't (someone else's, or not local any more).
 */
export async function bulkSendLocal(input: z.input<typeof bulkSendSchema>): Promise<ActionResult<BulkOutcome & { sent: number; published: number }>> {
  return runAction("tasks.bulk_send", bulkSendSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    let published = 0;
    const { outcome, notices } = await runBulk(viewer, data.taskIds, async (tx, locked) => {
      const result = await submitLocalTask(tx, viewer, locked, now);
      if (result.live) published += 1;
      return result.notices;
    });
    const sent = outcome.done - published;
    log.info("tasks.bulk_send", { orgId: viewer.orgId, sent, published, failed: outcome.failed.length, by: viewer.userId });
    await dispatch(notices);
    refresh();
    const parts = [sent > 0 ? `${sent} ${sent === 1 ? "task" : "tasks"} sent for sign-off` : null, published > 0 ? `${published} ${published === 1 ? "task" : "tasks"} published` : null].filter(Boolean);
    return bulkResult({ ...outcome, sent, published }, "sent on", parts.length > 0 ? `${parts.join(", ")}.` : undefined);
  });
}

const bulkDeleteSchema = z.object({ taskIds: bulkIds });

/** Deletes every ticked task the person may delete (leaders and admins; a proposer their own open proposal). */
export async function bulkDelete(input: z.input<typeof bulkDeleteSchema>): Promise<ActionResult<BulkOutcome>> {
  return runAction("tasks.bulk_delete", bulkDeleteSchema, input, async (data) => {
    const viewer = await requireViewer();
    const { outcome } = await runBulk(viewer, data.taskIds, async (tx, { task, scope }) => {
      if (!canDeleteTask(viewer, scope)) throw new GuardError("forbidden", "only leaders and admins delete tasks");
      assertCodeRedThawed(viewer, task);
      if (task.goalCloser) throw new GuardError("forbidden", "it marks its goal achieved and goes when the goal is deleted");
      await leaveGroup(tx, viewer, task, new Date(), { record: false });
      await deletePolicyChildren(tx, viewer.orgId, task.id);
      await tx.delete(tasks).where(and(eq(tasks.id, task.id), eq(tasks.orgId, viewer.orgId)));
      if (task.parentTaskId !== null && isLive(task)) await recordOnParent(tx, viewer, task.parentTaskId, "deleted", task, new Date());
      await tx.delete(notifications).where(and(eq(notifications.orgId, viewer.orgId), eq(notifications.href, `/tasks/${task.id}`)));
      return [];
    });
    log.info("tasks.bulk_delete", { orgId: viewer.orgId, done: outcome.done, failed: outcome.failed.length, by: viewer.userId });
    refresh();
    return bulkResult(outcome, "deleted");
  });
}
