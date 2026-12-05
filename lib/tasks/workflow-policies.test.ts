import { describe, expect, it } from "vitest";
import { addPolicySnapshots, directPolicyIds, resolvePolicyApplications, type WorkflowPolicy, type PolicyAttachment } from "./workflow-policies";
import { policiesAreComplete, policyItemComplete, resetPolicyChecklist } from "./policy-checklist";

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
