import { describe, expect, it } from "vitest";
import { addPolicySnapshots, directPolicyIds, resolvePolicyApplications, type WorkflowPolicy, type PolicyAttachment } from "./workflow-policies";
import { policiesAreComplete, policyItemComplete, resetPolicyChecklist } from "./policy-checklist";
import { DEFAULT_STATUSES } from "@/lib/statuses";
import { planTransition, type TaskState } from "./transitions";

const policy: WorkflowPolicy = { id: "p1", orgId: "o1", name: "Deployment", ownerKind: "project", ownerId: "project1", templates: [{ id: "t1", label: "Test" }, { id: "t2", label: "Deploy" }] };
const placement = { orgId: "o1", projectId: "project1", goalIds: ["goal1", "parent1"], taskId: "task1" };
const attach = (scopeKind: PolicyAttachment["scopeKind"], scopeId: string, orgId = "o1"): PolicyAttachment => ({ orgId, policyId: "p1", scopeKind, scopeId });
const ids = () => { let n = 0; return () => String(++n); };
describe("workflow policy application", () => {
  it("deduplicates inherited and manual attachments and excludes other workspaces", () => {
    const a = resolvePolicyApplications([policy], [attach("workspace", "o1"), attach("project", "project1"), attach("goal", "parent1"), attach("task", "task1"), attach("task", "task1"), attach("goal", "goal1", "o2")], placement);
    expect(a).toHaveLength(1);
    expect(a[0].sources).toHaveLength(4);
    expect(addPolicySnapshots([], a, ids())).toHaveLength(2);
  });
  it("carries forward direct task policies once and excludes inherited-only policies", () => {
    const base = { id: "1", label: "Step", checkedAt: null, checkedBy: null };
    expect(directPolicyIds([{ ...base, policyId: "manual", policySources: [{ kind: "task", id: "t1" }] }, { ...base, policyId: "manual", policySources: [{ kind: "task", id: "t1" }] }, { ...base, policyId: "automatic", policySources: [{ kind: "goal", id: "g1" }] }])).toEqual(["manual"]);
  });
  it("does not materialize retired or detached definitions on new tasks", () => {
    expect(resolvePolicyApplications([{ ...policy, retiredAt: new Date() }], [attach("project", "project1")], placement)).toEqual([]);
    expect(resolvePolicyApplications([policy], [], placement)).toEqual([]);
  });
  it("preserves signed historical snapshots through edits, detachment and retirement", () => {
    const old = addPolicySnapshots([], resolvePolicyApplications([policy], [attach("project", "project1")], placement), ids()).map((i) => ({ ...i, checkedAt: "time", checkedBy: "u1", signedAt: "time", signedBy: "u2" }));
    const changed = { ...policy, name: "New", templates: [{ id: "new", label: "Different" }] };
    expect(addPolicySnapshots(old, resolvePolicyApplications([changed], [attach("project", "project1")], placement))).toEqual(old);
    expect(addPolicySnapshots(old, [])).toEqual(old);
    expect(policiesAreComplete(old)).toBe(true);
    expect(policiesAreComplete(resetPolicyChecklist(old))).toBe(false);
  });
  it("enforces the configured verification mode and preserves legacy signed behavior", () => {
    const item = { id: "1", label: "Check", policyId: "p1", checkedAt: "time", checkedBy: "u1" };
    expect(policyItemComplete({ ...item, policySignoff: "checked" })).toBe(true);
    expect(policyItemComplete(item)).toBe(false);
    expect(policyItemComplete({ ...item, policySignoff: "signed", signedAt: "time", signedBy: "u1" })).toBe(true);
    expect(policyItemComplete({ ...item, policySignoff: "independent", signedAt: "time", signedBy: "u1" })).toBe(false);
    expect(policyItemComplete({ ...item, policySignoff: "independent", signedAt: "time", signedBy: "u2" })).toBe(true);
  });
});

describe("policy completion gate", () => {
  const now = new Date("2026-12-05T12:00:00Z");
  const task: TaskState = { status: "in_progress", dueDate: null, startedAt: now, approverId: null, blockedReason: null, openComments: 0, parentTaskId: null };
  for (const mode of ["checked", "signed", "independent"] as const) {
    it("enforces " + mode + " verification before approval and resets it on send-back", () => {
      const [item] = addPolicySnapshots([], [{ policy: { ...policy, signoff: mode, templates: [policy.templates[0]] }, sources: [{ kind: "project", id: "project1" }] }], ids());
      const pending = { ...task, policyChecklist: [item] };
      expect(planTransition(pending, "awaiting_approval", { approverId: "u2" }, now, DEFAULT_STATUSES).ok).toBe(false);
      const checked = { ...item, checkedAt: now.toISOString(), checkedBy: "u1" };
      const sameSigner = { ...checked, signedAt: now.toISOString(), signedBy: "u1" };
      expect(planTransition({ ...task, policyChecklist: [sameSigner] }, "awaiting_approval", { approverId: "u2" }, now, DEFAULT_STATUSES).ok).toBe(mode !== "independent");
      const verified = mode === "checked" ? checked : { ...sameSigner, signedBy: "u2" };
      expect(planTransition({ ...task, policyChecklist: [verified] }, "awaiting_approval", { approverId: "u2" }, now, DEFAULT_STATUSES).ok).toBe(true);
      const awaiting = { ...task, status: "awaiting_approval", approverId: "u2", policyChecklist: [verified] };
      expect(planTransition(awaiting, "completed", { note: "Verified" }, now, DEFAULT_STATUSES, "approve").ok).toBe(true);
      const sentBack = planTransition(awaiting, "in_progress", { note: "Recheck" }, now, DEFAULT_STATUSES, "send_back");
      expect(sentBack.ok && policiesAreComplete(sentBack.patch.policyChecklist)).toBe(false);
    });
  }
});
