"use server";

import { and, eq, gt, inArray, ne } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db, type Tx } from "@/db";
import { taskActivity, taskEditLocks, taskGroups, tasks } from "@/db/schema";
import { fail, GuardError, ok, runAction, type ActionResult } from "@/lib/action-result";
import { recordActivity } from "@/lib/dal/activity";
import { groupCatalogProject, groupMembers, leaveGroup, membershipQuery, reconcileGroup, type GroupMember } from "@/lib/dal/task-groups";
import { lockTask } from "@/lib/dal/tasks";
import { assertNotEditLocked } from "@/lib/dal/edit-locks";
import { LIMITS } from "@/lib/limits";
import { log } from "@/lib/log";
import { canGroupTask, canManageTaskGroup, canReadTask, isLive, isWorker, type Viewer } from "@/lib/permissions";
import { catalogOf, statusOf } from "@/lib/statuses";
import { optionalText } from "@/lib/sanitize";
import { CODE_RED_FROZEN_MESSAGE, codeRedFrozen } from "@/lib/tasks/code-red";
import { GROUP_REFUSALS, groupLabel } from "@/lib/tasks/groups";
import { requireViewer } from "@/lib/viewer";
import { bulkChangeStatus } from "@/actions/tasks";

// Tasks grouped together (docs/PLAN.md, 2026-11-11 log): equals that every list draws side by side inside one
// border. Not parent and child: that is a sub-task (actions/tasks.ts `attachTask`). A task is in one group at most;
// a sub-task goes where its parent goes and a goal's closer stays last under its goal, so neither is grouped. Each
// action is one transaction (the group and its members change together), with a history line on every task.

const id = z.string().min(1).max(64);

type Outcome = { done: number; failed: { id: string; title: string; error: string }[] };
function refusal(viewer: Viewer, task: GroupMember): string | null {
  if (!isLive(task)) return GROUP_REFUSALS.notLive;
  if (task.parentTaskId !== null) return GROUP_REFUSALS.subTask;
  if (task.goalCloser) return GROUP_REFUSALS.closer;
  if (!canGroupTask(viewer, task)) return GROUP_REFUSALS.edit;
  if (codeRedFrozen(task, viewer)) return "code red is on for its project";
  return null;
}

const groupSchema = z.object({
  taskIds: z.array(id).max(100, "Pick at most 100 tasks at a time."),
  withTaskId: id.optional(),
  name: optionalText(LIMITS.groupName),
  destinationId: id.optional(),
  sourceGroupIds: z.array(id).max(100).default([]),
});

const stale = () => new GuardError("conflict", "The group changed. Refresh the list and try again.");

/** Lock tasks first, then groups, both in stable order. Recheck whole groups after waiting for locks. */
async function lockSelection(tx: Tx, viewer: Viewer, groupIds: string[], taskIds: string[] = []) {
  const rows = await membershipQuery(tx, viewer.orgId, groupIds, taskIds).for("update", { of: tasks });
  const all = [...new Set([...groupIds, ...rows.flatMap((row) => row.groupId ? [row.groupId] : [])])];
  const groups = await tx.select().from(taskGroups)
    .where(and(eq(taskGroups.orgId, viewer.orgId), inArray(taskGroups.id, all))).orderBy(taskGroups.id).for("update");
  if (groups.length !== all.length) throw stale();
  if (groupIds.length) {
    const expected = new Set(rows.filter((row) => row.groupId && groupIds.includes(row.groupId)).map((row) => row.id));
    const current = await tx.select({ id: tasks.id }).from(tasks)
      .where(and(eq(tasks.orgId, viewer.orgId), inArray(tasks.groupId, groupIds)));
    if (expected.size !== current.length || current.some((row) => !expected.has(row.id))) throw stale();
  }
  return { rows, groups };
}

async function busyTasks(tx: Tx, viewer: Viewer, ids: string[], now: Date) {
  const locks = await tx.select({ id: taskEditLocks.taskId }).from(taskEditLocks).where(and(
    eq(taskEditLocks.orgId, viewer.orgId), ne(taskEditLocks.userId, viewer.userId), gt(taskEditLocks.expiresAt, now),
    inArray(taskEditLocks.taskId, ids),
  ));
  return new Set(locks.map((row) => row.id));
}

/** Explicit destinations take precedence. A task picker can still target one existing member.
 * Never pick a winner using database order, or rename a destination as a side effect. */
export async function groupTasks(input: z.input<typeof groupSchema>): Promise<ActionResult<Outcome & { groupId: string }>> {
  return runAction("tasks.group", groupSchema, input, async (data) => {
    const viewer = await requireViewer();
    if (!isWorker(viewer)) throw new GuardError("forbidden");
    const { destinationId, withTaskId } = data;
    const sources = new Set(data.sourceGroupIds);
    if ((!destinationId && sources.size) || (destinationId && (sources.has(destinationId) || withTaskId))) return fail("Select a destination and a different source.");
    const ids = [...new Set([...data.taskIds, ...(withTaskId ? [withTaskId] : [])])];
    if (!destinationId && ids.length < 2) return fail("Pick at least two tasks to group together.");
    const now = new Date();
    const { orgId, userId: actorId } = viewer;
    const result = await db.transaction(async (tx) => {
      const whole = destinationId ? [destinationId, ...sources] : [];
      const { rows, groups } = await lockSelection(tx, viewer, whole, ids);
      const picked = rows.find((row) => row.id === withTaskId);
      if (withTaskId && (!picked || !canReadTask(viewer, picked) || refusal(viewer, picked))) throw stale();
      const existing = groups.find((group) => group.id === (destinationId ?? picked?.groupId));
      if (destinationId && (!existing || !canManageTaskGroup(viewer, existing, rows.filter((row) => row.groupId === destinationId)))) {
        throw new GuardError("forbidden", "You can't manage that destination group.");
      }
      // Without a header or a picked member, grouping only creates a new group. Don't guess a destination.
      if (!withTaskId && !destinationId && rows.some((row) => row.groupId)) {
        throw new GuardError("conflict", "Tick the destination group's checkbox first, then choose Add to group.");
      }
      const candidates = rows.filter((row) => !existing || row.groupId !== existing.id);
      const busy = await busyTasks(tx, viewer, candidates.map((row) => row.id), now);
      const failed: Outcome["failed"] = [];
      const missing = (id: string) => failed.push({ id, title: "A task", error: "it doesn't exist, or you can't see it" });
      for (const id of ids) if (!rows.some((row) => row.id === id)) missing(id);
      const moved = candidates.filter((row) => {
        if (!isLive(row) && !ids.includes(row.id)) {
          failed.push({ id: "", title: "A group member", error: GROUP_REFUSALS.notLive });
          return false;
        }
        if (!canReadTask(viewer, row)) { missing(row.id); return false; }
        const why = busy.has(row.id) ? "someone else is editing it" : refusal(viewer, row);
        if (why) failed.push({ id: row.id, title: row.title, error: why });
        return !why;
      });
      const tail = failed.length ? " " + failed.map(({ title, error }) => `“${title}” (${error})`).join("; ") : "";
      if (!moved.length || (!existing && moved.length < 2)) {
        throw new GuardError("conflict", (failed.length ? "Nothing was grouped." : "Choose tasks outside the destination group.") + tail);
      }
      const target = existing ?? (await tx.insert(taskGroups).values({
        orgId, name: data.name || null, createdBy: actorId, createdAt: now, updatedAt: now,
      }).returning())[0];
      await tx.update(tasks).set({ groupId: target.id, updatedAt: now })
        .where(and(eq(tasks.orgId, orgId), inArray(tasks.id, moved.map((row) => row.id))));
      const members = await groupMembers(tx, orgId, target.id);
      await tx.insert(taskActivity).values(moved.map((row) => ({
        orgId, actorId, taskId: row.id, kind: "grouped" as const, before: { groupId: row.groupId },
        after: { groupId: target.id, groupName: target.name, size: members.length,
          with: members.slice(0, 6).filter((member) => member.id !== row.id).slice(0, 5).map((member) => member.title) },
        createdAt: now,
      })));
      const touched = new Set([target.id, ...moved.flatMap((row) => row.groupId ? [row.groupId] : [])]);
      for (const id of touched) await reconcileGroup(tx, viewer, id, now);
      return { done: moved.length, failed, groupId: target.id, name: target.name, created: !existing, tail };
    });
    const { done, failed, groupId, name, created, tail } = result;
    log.info("tasks.grouped", { orgId, groupId, created, done, failed: failed.length, by: actorId });
    refresh();
    const message = created ? `Grouped ${done} tasks` : `Added ${done} ${done === 1 ? "task" : "tasks"} to ${name ? "“" + name + "”" : "the group"}`;
    return ok({ done, failed, groupId }, `${message}.${tail}`);
  });
}

const removeSchema = z.object({
  members: z.array(z.object({ taskId: id, groupId: id })).min(1).max(100, "Pick at most 100 grouped tasks at a time."),
});

/** Validate the memberships that were actually selected. A concurrent move must never
 * remove a task from its new group. Reconcile each source only after all its removals. */
export async function removeFromGroups(input: z.input<typeof removeSchema>): Promise<ActionResult<Outcome>> {
  return runAction("tasks.remove_from_groups", removeSchema, input, async ({ members }) => {
    const viewer = await requireViewer();
    if (!isWorker(viewer)) throw new GuardError("forbidden");
    const { orgId, userId: actorId } = viewer;
    const expected = new Map(members.map((member) => [member.taskId, member.groupId]));
    const ids = [...expected.keys()];
    const outcome = await db.transaction(async (tx) => {
      const { rows, groups } = await lockSelection(tx, viewer, [], ids);
      const now = new Date();
      const busy = await busyTasks(tx, viewer, ids, now);
      const byId = new Map(rows.map((row) => [row.id, row]));
      const failed: Outcome["failed"] = [];
      const removed: GroupMember[] = [];
      for (const [taskId, groupId] of expected) {
        const row = byId.get(taskId);
        if (!row || !canReadTask(viewer, row) || !isLive(row)) {
          failed.push({ id: taskId, title: "A task", error: "this task is unavailable" });
          continue;
        }
        const reason = row.groupId !== groupId ? "its group changed"
          : busy.has(taskId) ? "someone else is editing it" : refusal(viewer, row);
        if (reason) failed.push({ id: taskId, title: row.title, error: reason });
        else removed.push(row);
      }
      if (removed.length) {
        const names = new Map(groups.map((group) => [group.id, group.name]));
        await tx.update(tasks).set({ groupId: null, updatedAt: now })
          .where(and(eq(tasks.orgId, orgId), inArray(tasks.id, removed.map((row) => row.id))));
        await tx.insert(taskActivity).values(removed.map((row) => ({
          orgId, actorId, taskId: row.id, kind: "ungrouped" as const, createdAt: now,
          before: { groupId: row.groupId, groupName: names.get(expected.get(row.id)!) ?? null },
        })));
        const affected = new Set(removed.map((row) => row.groupId));
        for (const group of groups) if (affected.has(group.id)) await reconcileGroup(tx, viewer, group.id, now);
      }
      return { done: removed.length, failed };
    });
    const warning = outcome.failed.map(({ title, error }) => `“${title}” stayed in place (${error}).`).join(" ");
    refresh();
    if (!outcome.done) return fail(warning);
    log.info("tasks.removed_from_groups", { orgId, by: actorId, done: outcome.done, failed: outcome.failed.length });
    return ok(outcome, warning || undefined);
  });
}

const ungroupSchema = z.object({ taskId: id });

/** Keep the last task's group until it, too, leaves. */
export async function ungroupTask(input: z.input<typeof ungroupSchema>): Promise<ActionResult> {
  return runAction("tasks.ungroup", ungroupSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (locked === null) throw new GuardError("not_found");
      const { task } = locked;
      if (!canGroupTask(viewer, locked.scope)) throw new GuardError("forbidden", GROUP_REFUSALS.edit);
      if (codeRedFrozen(task, viewer)) throw new GuardError("conflict", CODE_RED_FROZEN_MESSAGE);
      if (task.groupId === null) throw new GuardError("conflict", "This task is not in a group.");
      await leaveGroup(tx, viewer, task, now);
    });
    log.info("tasks.ungrouped", { orgId: viewer.orgId, taskId: data.taskId, by: viewer.userId });
    refresh();
    return ok(undefined, "Taken out of the group.");
  });
}

async function lockGroup(tx: Tx, viewer: Viewer, groupId: string) {
  const { groups: [group], rows: members } = await lockSelection(tx, viewer, [groupId]);
  if (!group || !canManageTaskGroup(viewer, group, members)) throw new GuardError("forbidden", "You can't manage this group.");
  return { group, members };
}

const statusSchema = z.object({
  groupId: id,
  status: id,
  projectId: id.nullable(),
  /** The 12-09 brief: also put every live task in the group through the same status change (the selection bar's). */
  applyToTasks: z.boolean().default(false),
  reason: optionalText(LIMITS.blockedReason),
  blockedBy: optionalText(LIMITS.blockedBy),
  approverId: z.string().max(64).default(""),
  summary: optionalText(LIMITS.completionSummary),
});

/**
 * Sets the group's own status (where the lists place it). With `applyToTasks`, its live tasks then take the same
 * status through `bulkChangeStatus`: every transition rule and permission applies, one transaction per task, and the
 * ones that couldn't are named (and flash in the list). The group keeps the status it was given either way; when
 * every task ends up matching, the usual sync (`reconcileGroup`) agrees with it.
 */
export async function setGroupStatus(input: z.input<typeof statusSchema>): Promise<ActionResult<Outcome | undefined>> {
  return runAction("tasks.group_status", statusSchema, input, async (data) => {
    const viewer = await requireViewer();
    const { label, taskIds } = await db.transaction(async (tx) => {
      const { group, members } = await lockGroup(tx, viewer, data.groupId);
      const projectId = groupCatalogProject(members);
      if (projectId !== data.projectId) throw stale();
      const status = statusOf(catalogOf(viewer.catalogs, projectId), data.status);
      if (!status || status.archived || status.kind === "merged") throw new GuardError("conflict", "Choose an available group status.");
      await tx.update(taskGroups).set({ listStatus: { status: status.key, projectId }, updatedAt: new Date() })
        .where(and(eq(taskGroups.orgId, viewer.orgId), eq(taskGroups.id, group.id)));
      return { label: status.label, taskIds: members.filter((member) => isLive(member) && !member.generatedPolicyChild).map((member) => member.id) };
    });
    log.info("tasks.group_status", { orgId: viewer.orgId, groupId: data.groupId, status: data.status, applyToTasks: data.applyToTasks, by: viewer.userId });
    if (!data.applyToTasks || taskIds.length === 0) {
      refresh();
      return ok(undefined, `Group moved to ${label}.`);
    }
    const bulk = await bulkChangeStatus({ taskIds, status: data.status, reason: data.reason, blockedBy: data.blockedBy, approverId: data.approverId, summary: data.summary });
    if (bulk.ok) return ok(bulk.data, `Group moved to ${label}. ${bulk.message ?? ""}`.trim());
    // Nothing changed on the tasks; the group has its new status all the same.
    return ok({ done: 0, failed: taskIds.map((taskId) => ({ id: taskId, title: "", error: "" })) }, `Group moved to ${label}; its tasks stayed as they were. ${bulk.error}`);
  });
}

const renameSchema = z.object({ groupId: id, name: optionalText(LIMITS.groupName) });

/** Names a group, or takes its name away (the lists then say "Group"). */
export async function renameGroup(input: z.input<typeof renameSchema>): Promise<ActionResult> {
  return runAction("tasks.group_rename", renameSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const changed = await db.transaction(async (tx) => {
      const { group } = await lockGroup(tx, viewer, data.groupId);
      const name = data.name === "" ? null : data.name;
      if ((group.name ?? null) === name) return false;
      await tx.update(taskGroups).set({ name, updatedAt: now }).where(and(eq(taskGroups.orgId, viewer.orgId), eq(taskGroups.id, group.id)));
      return true;
    });
    if (!changed) return ok(undefined);
    log.info("tasks.group_renamed", { orgId: viewer.orgId, groupId: data.groupId, by: viewer.userId });
    refresh();
    return ok(undefined, data.name === "" ? "Group name removed." : `Group named “${groupLabel({ name: data.name })}”.`);
  });
}

const dissolveSchema = z.object({ groupId: id });

/** Ungroups everything: every task is let go, with a history line each, and the group is removed. The tasks stay. */
export async function dissolveGroup(input: z.input<typeof dissolveSchema>): Promise<ActionResult> {
  return runAction("tasks.group_dissolve", dissolveSchema, input, async (data) => {
    const viewer = await requireViewer();
    const now = new Date();
    const count = await db.transaction(async (tx) => {
      const { group, members } = await lockGroup(tx, viewer, data.groupId);
      for (const task of members) {
        await assertNotEditLocked(tx, viewer, task.id);
        if (codeRedFrozen(task, viewer)) throw new GuardError("conflict", CODE_RED_FROZEN_MESSAGE);
        await tx.update(tasks).set({ groupId: null, updatedAt: now }).where(and(eq(tasks.orgId, viewer.orgId), eq(tasks.id, task.id)));
        await recordActivity(tx, { orgId: viewer.orgId, taskId: task.id, actorId: viewer.userId }, [{ kind: "ungrouped", before: { groupId: group.id, groupName: group.name }, note: "The whole group was ungrouped." }], now);
      }
      await tx.delete(taskGroups).where(and(eq(taskGroups.id, group.id), eq(taskGroups.orgId, viewer.orgId)));
      return members.length;
    });
    log.info("tasks.group_dissolved", { orgId: viewer.orgId, groupId: data.groupId, tasks: count, by: viewer.userId });
    refresh();
    return ok(undefined, `Ungrouped ${count} ${count === 1 ? "task" : "tasks"}. They stay where they are.`);
  });
}
