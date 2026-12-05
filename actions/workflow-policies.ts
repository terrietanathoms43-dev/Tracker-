"use server";

import { and, eq, isNull, ne } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { goals, projects, workflowPolicies, workflowPolicyAttachments } from "@/db/schema";
import { GuardError, ok, runAction } from "@/lib/action-result";
import { canEditTask, canManagePlanning, isAdmin, isWorker } from "@/lib/permissions";
import { lockTask } from "@/lib/dal/tasks";
import { assertNotEditLocked } from "@/lib/dal/edit-locks";
import { attachTaskPolicies, materializePolicies, materializeScopePolicies } from "@/lib/dal/workflow-policies";
import { codeRedFrozen } from "@/lib/tasks/code-red";
import { statusDef } from "@/lib/statuses";
import { requireViewer } from "@/lib/viewer";
import { POLICY_SIGNOFFS } from "@/lib/tasks/workflow-policies";

const id = z.string().min(1).max(64);
const scope = z.object({ kind: z.enum(["workspace", "project", "goal"]), id });
const definition = { name: z.string().trim().min(1).max(100), description: z.string().trim().max(1000).default(""), signoff: z.enum(POLICY_SIGNOFFS).default("signed"), labels: z.array(z.string().trim().min(1).max(200)).min(1).max(20) };
const createSchema = z.object({ scope, ...definition, automatic: z.boolean() });
const attachSchema = z.object({ scope, policyId: id });
async function validateScope(viewer: Awaited<ReturnType<typeof requireViewer>>, target: z.infer<typeof scope>) {
  if (target.kind === "workspace") {
    if (!isAdmin(viewer) || target.id !== viewer.orgId) throw new GuardError("forbidden");
  } else {
    if (!canManagePlanning(viewer)) throw new GuardError("forbidden");
    const table = target.kind === "project" ? projects : goals;
    const [row] = await db.select({ id: table.id }).from(table).where(and(eq(table.orgId, viewer.orgId), eq(table.id, target.id)));
    if (!row) throw new GuardError("not_found");
  }
}
export async function createWorkflowPolicy(input: z.input<typeof createSchema>) {
  return runAction("policies.create", createSchema, input, async (data) => {
    const viewer = await requireViewer();
    await validateScope(viewer, data.scope);
    await db.transaction(async (tx) => {
      const [policy] = await tx.insert(workflowPolicies).values({ orgId: viewer.orgId, ownerKind: data.scope.kind, ownerId: data.scope.id, name: data.name, description: data.description, signoff: data.signoff, templates: data.labels.map((label) => ({ id: crypto.randomUUID(), label })), createdBy: viewer.userId }).returning({ id: workflowPolicies.id });
      if (data.automatic) {
        await tx.insert(workflowPolicyAttachments).values({ orgId: viewer.orgId, policyId: policy.id, scopeKind: data.scope.kind, scopeId: data.scope.id, createdBy: viewer.userId }).onConflictDoNothing();
        await materializeScopePolicies(tx, viewer, data.scope, new Date());
      }
    });
    refresh();
    return ok(undefined, "Policy created.");
  });
}
export async function attachWorkflowPolicy(input: z.input<typeof attachSchema>) {
  return runAction("policies.attach", attachSchema, input, async (data) => {
    const viewer = await requireViewer();
    await validateScope(viewer, data.scope);
    await db.transaction(async (tx) => {
      const [policy] = await tx.select({ id: workflowPolicies.id }).from(workflowPolicies).where(and(eq(workflowPolicies.orgId, viewer.orgId), eq(workflowPolicies.id, data.policyId), isNull(workflowPolicies.retiredAt))).for("update");
      if (!policy) throw new GuardError("not_found", "Policy is retired or unavailable.");
      await tx.insert(workflowPolicyAttachments).values({ orgId: viewer.orgId, policyId: policy.id, scopeKind: data.scope.kind, scopeId: data.scope.id, createdBy: viewer.userId }).onConflictDoNothing();
      await materializeScopePolicies(tx, viewer, data.scope, new Date());
    });
    refresh();
    return ok(undefined, "Policy attached to current open and future tasks.");
  });
}
const applySchema = z.object({ taskId: id, policyIds: z.array(id).max(30) });
export async function applyWorkflowPolicies(input: z.input<typeof applySchema>) {
  return runAction("policies.apply", applySchema, input, async (data) => {
    const viewer = await requireViewer();
    await db.transaction(async (tx) => {
      const locked = await lockTask(tx, viewer.orgId, data.taskId, viewer.statuses);
      // While someone else has the task open, only comments go through (lib/dal/edit-locks.ts, 2026-12-05).
      await assertNotEditLocked(tx, viewer, data.taskId);
      if (!locked) throw new GuardError("not_found");
      if (!isWorker(viewer) || !canEditTask(viewer, locked.scope)) throw new GuardError("forbidden");
      if (locked.task.parentTaskId !== null) throw new GuardError("conflict", "Apply reusable policies on the top-level task.");
      if (codeRedFrozen(locked.task, viewer)) throw new GuardError("conflict", "This task is frozen during code red.");
      const status = statusDef(viewer.statuses, locked.task.status);
      if (status.closed || status.kind === "awaiting_approval") throw new GuardError("conflict", "Reopen or send back the task before applying policies.");
      if (data.policyIds.length) await attachTaskPolicies(tx, viewer.orgId, data.taskId, data.policyIds, viewer.userId, new Date());
      else await materializePolicies(tx, viewer.orgId, data.taskId, viewer.userId, new Date());
    });
    refresh();
    return ok(undefined, "Policies applied.");
  });
}

const updateSchema = z.object({ policyId: id, ...definition });

/** Update the reusable definition, never an existing task's signed snapshot. */
export async function updateWorkflowPolicy(input: z.input<typeof updateSchema>) {
  return runAction("policies.update", updateSchema, input, async (data) => {
    const viewer = await requireViewer();
    const [owner] = await db.select({ kind: workflowPolicies.ownerKind, id: workflowPolicies.ownerId }).from(workflowPolicies).where(and(eq(workflowPolicies.orgId, viewer.orgId), eq(workflowPolicies.id, data.policyId)));
    if (!owner) throw new GuardError("not_found");
    await validateScope(viewer, owner);
    await db.transaction(async (tx) => {
      const [policy] = await tx.select().from(workflowPolicies).where(and(eq(workflowPolicies.orgId, viewer.orgId), eq(workflowPolicies.id, data.policyId))).for("update");
      if (!policy || policy.retiredAt) throw new GuardError("not_found", "Restore this policy before editing it.");
      const remaining = [...policy.templates];
      const templates = data.labels.map((label) => {
        const index = remaining.findIndex((item) => item.label === label);
        return index === -1 ? { id: crypto.randomUUID(), label } : remaining.splice(index, 1)[0];
      });
      await tx.update(workflowPolicies).set({ name: data.name, description: data.description, signoff: data.signoff, templates, updatedAt: new Date() }).where(and(eq(workflowPolicies.orgId, viewer.orgId), eq(workflowPolicies.id, data.policyId)));
    });
    refresh();
    return ok(undefined, "Policy updated for future applications.");
  });
}

/** Stop inheritance at this scope without erasing already materialized task obligations. */
export async function detachWorkflowPolicy(input: z.input<typeof attachSchema>) {
  return runAction("policies.detach", attachSchema, input, async (data) => {
    const viewer = await requireViewer();
    await validateScope(viewer, data.scope);
    await db.delete(workflowPolicyAttachments).where(and(eq(workflowPolicyAttachments.orgId, viewer.orgId), eq(workflowPolicyAttachments.policyId, data.policyId), eq(workflowPolicyAttachments.scopeKind, data.scope.kind), eq(workflowPolicyAttachments.scopeId, data.scope.id)));
    refresh();
    return ok(undefined, "Automatic attachment removed. Existing task requirements are preserved.");
  });
}

const retirementSchema = z.object({ policyId: id, retired: z.boolean() });
export async function setWorkflowPolicyRetired(input: z.input<typeof retirementSchema>) {
  return runAction("policies.retirement", retirementSchema, input, async (data) => {
    const viewer = await requireViewer();
    const [owner] = await db.select({ kind: workflowPolicies.ownerKind, id: workflowPolicies.ownerId }).from(workflowPolicies).where(and(eq(workflowPolicies.orgId, viewer.orgId), eq(workflowPolicies.id, data.policyId)));
    if (!owner) throw new GuardError("not_found");
    await validateScope(viewer, owner);
    await db.transaction(async (tx) => {
      const [policy] = await tx.select({ id: workflowPolicies.id }).from(workflowPolicies).where(and(eq(workflowPolicies.orgId, viewer.orgId), eq(workflowPolicies.id, data.policyId))).for("update");
      if (!policy) throw new GuardError("not_found");
      await tx.update(workflowPolicies).set({ retiredAt: data.retired ? new Date() : null, updatedAt: new Date() }).where(and(eq(workflowPolicies.orgId, viewer.orgId), eq(workflowPolicies.id, data.policyId)));
      if (data.retired) await tx.delete(workflowPolicyAttachments).where(and(eq(workflowPolicyAttachments.orgId, viewer.orgId), eq(workflowPolicyAttachments.policyId, data.policyId), ne(workflowPolicyAttachments.scopeKind, "task")));
    });
    refresh();
    return ok(undefined, data.retired ? "Policy retired. Existing task requirements are preserved." : "Policy restored for manual use; automatic scopes can be reattached.");
  });
}
