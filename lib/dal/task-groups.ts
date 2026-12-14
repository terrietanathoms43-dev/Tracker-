import "server-only";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db, type Db, type Tx } from "@/db";
import { projects, taskGroups, tasks } from "@/db/schema";
import { recordActivity } from "@/lib/dal/activity";
import { canManageTaskGroup, isLive, type Viewer } from "@/lib/permissions";
import { matchingGroupStatus } from "@/lib/tasks/groups";
import type { TaskGroupRef } from "@/lib/tasks/types";

/** The same projection supplies the header permissions and the server's membership checks.
 * A group can span projects. Its picker uses the workspace catalog in that case. */
export function membershipQuery(handle: Tx | Db, orgId: string, groupIds: string[], taskIds: string[] = []) {
  return handle.select({
    id: tasks.id, title: tasks.title, orgId: tasks.orgId, groupId: tasks.groupId, projectId: tasks.projectId,
    status: tasks.status, createdBy: tasks.createdBy, proposalStatus: tasks.proposalStatus,
    goalCloser: tasks.goalCloser, parentTaskId: tasks.parentTaskId, codeRed: tasks.codeRed,
    projectCodeRedMode: projects.codeRedMode,
    generatedPolicyChild: sql<boolean>`${tasks.workflowPolicyId} is not null`,
    assigneeIds: sql<string[]>`array(select a.user_id from task_assignees a where a.task_id = ${tasks}.id)`,
  }).from(tasks).leftJoin(projects, and(eq(projects.id, tasks.projectId), eq(projects.orgId, orgId)))
    .where(and(eq(tasks.orgId, orgId), or(inArray(tasks.groupId, groupIds), inArray(tasks.id, taskIds))))
    .orderBy(tasks.id);
}

export type GroupMember = Awaited<ReturnType<typeof membershipQuery>>[number];

export function groupCatalogProject(members: GroupMember[]): string | null {
  const projectIds = new Set(members.filter(isLive).map((member) => member.projectId));
  return projectIds.size === 1 ? [...projectIds][0] : null;
}

/** Permissions are for the entire group even on a filtered page. Never send membership scopes to clients. */
export async function populateGroupControls(viewer: Viewer, refs: (TaskGroupRef | null)[]) {
  const ids = [...new Set(refs.flatMap((ref) => ref ? [ref.id] : []))];
  if (!ids.length) return;
  const [rows, groups] = await Promise.all([
    membershipQuery(db, viewer.orgId, ids),
    db.select().from(taskGroups).where(and(eq(taskGroups.orgId, viewer.orgId), inArray(taskGroups.id, ids))),
  ]);
  const byGroup = Map.groupBy(rows, (row) => row.groupId);
  const controls = new Map(groups.map((group) => {
    const members = byGroup.get(group.id) ?? [];
    return [group.id, { catalogProjectId: groupCatalogProject(members), canManage: canManageTaskGroup(viewer, group, members) }];
  }));
  for (const ref of refs) if (ref) Object.assign(ref, controls.get(ref.id));
}

/** One group of this workspace, or null. */
export async function findGroup(handle: Tx | Db, orgId: string, groupId: string) {
  const [group] = await handle
    .select({ id: taskGroups.id, orgId: taskGroups.orgId, name: taskGroups.name, createdBy: taskGroups.createdBy })
    .from(taskGroups)
    .where(and(eq(taskGroups.id, groupId), eq(taskGroups.orgId, orgId)));
  return group ?? null;
}

/** Only live titles may be recorded in other members’ shared history. */
export async function groupMembers(tx: Tx, orgId: string, groupId: string): Promise<{ id: string; title: string }[]> {
  return tx
    .select({ id: tasks.id, title: tasks.title })
    .from(tasks)
    .where(and(eq(tasks.orgId, orgId), eq(tasks.groupId, groupId), sql`(${tasks.proposalStatus} is null or ${tasks.proposalStatus} = 'approved')`))
    .orderBy(tasks.createdAt, tasks.id);
}

/** Lock the group AFTER task writes. A fresh statement after the lock sees earlier concurrent commits.
 * Never take other members' task locks here. A manual choice survives until the next real change. */
export async function reconcileGroup(tx: Tx, viewer: Viewer, groupId: string | null, now: Date): Promise<boolean> {
  if (!groupId) return false;
  const where = and(eq(taskGroups.id, groupId), eq(taskGroups.orgId, viewer.orgId));
  const [group] = await tx.select({ saved: taskGroups.listStatus }).from(taskGroups).where(where).for("update");
  if (!group) return false;
  const members = await tx.select({ projectId: tasks.projectId, status: tasks.status, proposalStatus: tasks.proposalStatus })
    .from(tasks).where(and(eq(tasks.orgId, viewer.orgId), eq(tasks.groupId, groupId))).orderBy(tasks.createdAt, tasks.id);
  if (members.length === 0) {
    await tx.delete(taskGroups).where(where);
    return true;
  }
  const match = matchingGroupStatus(viewer.catalogs, members.filter(isLive));
  if (match && (match.status !== group.saved?.status || match.projectId !== group.saved.projectId)) {
    await tx.update(taskGroups).set({ listStatus: match, updatedAt: now }).where(where);
  }
  return false;
}

/**
 * Takes a task out of whatever group it is in, inside the caller's transaction, and tidies the group it left. For
 * the things that end a membership without being asked to: a task attached under another (a sub-task goes where
 * its parent goes), a task deleted. `record` false leaves the task's own row and history alone (it is being deleted).
 */
export async function leaveGroup(tx: Tx, viewer: Viewer, task: { id: string; groupId: string | null }, now: Date, options: { note?: string; record?: boolean } = {}): Promise<void> {
  if (task.groupId === null) return;
  const scope = { orgId: viewer.orgId, actorId: viewer.userId };
  if (options.record !== false) {
    const group = await findGroup(tx, scope.orgId, task.groupId);
    await tx.update(tasks).set({ groupId: null, updatedAt: now }).where(and(eq(tasks.orgId, viewer.orgId), eq(tasks.id, task.id)));
    await recordActivity(tx, { orgId: scope.orgId, taskId: task.id, actorId: scope.actorId }, [{ kind: "ungrouped", before: { groupId: task.groupId, groupName: group?.name ?? null }, note: options.note ?? null }], now);
  } else {
    await tx.update(tasks).set({ groupId: null }).where(and(eq(tasks.orgId, viewer.orgId), eq(tasks.id, task.id)));
  }
  await reconcileGroup(tx, viewer, task.groupId, now);
}
