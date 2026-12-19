import { describe, expect, it } from "vitest";
import { DEFAULT_STATUSES } from "@/lib/statuses";
import type { OrgRole } from "@/lib/constants";
import {
  canApproveTask,
  canCapture,
  canChatWith,
  canCompleteGoal,
  canCreateTask,
  canDeleteTask,
  canEditTask,
  canInvite,
  canManageApprovals,
  canManageInvitation,
  canManageOrg,
  canManagePlanning,
  canReadPlanning,
  canReadTask,
  canRejectTask,
  canResolveComment,
  canSeeMembers,
  canGroupTask,
  canManageTaskGroup,
  canSendLocalTask,
  canSeeReports,
  canUpdateProgress,
  invitableRoles,
  isAssigned,
  navFor,
  type TaskScope,
  type Viewer,
} from "./permissions";

const viewer = (orgRole: OrgRole, userId = "u1", orgId = "org1"): Viewer => ({ userId, orgId, orgRole, timezone: "UTC", statuses: DEFAULT_STATUSES, catalogs: { default: DEFAULT_STATUSES, byProject: {} } });

const task = (overrides: Partial<TaskScope> = {}): TaskScope => ({
  orgId: "org1",
  assigneeIds: ["u2"],
  createdBy: "u3",
  approverId: null,
  proposalStatus: null,
  ...overrides,
});

describe("workspace boundary", () => {
  it("limits direct chat to two different workers in the current workspace", () => {
    const peer = { userId: "u2", orgId: "org1", role: "member" as const };
    expect(canChatWith(viewer("member"), peer)).toBe(true);
    expect(canChatWith(viewer("admin", "u2"), peer)).toBe(false);
    expect(canChatWith(viewer("leader", "u3", "other"), peer)).toBe(false);
    expect(canChatWith(viewer("stakeholder"), peer)).toBe(false);
    expect(canChatWith(viewer("admin"), { ...peer, role: "stakeholder" })).toBe(false);
  });
  it("hides everything in another workspace, whatever the role", () => {
    const admin = viewer("admin", "u1", "other");
    expect(canReadTask(admin, task())).toBe(false);
    expect(canEditTask(admin, task())).toBe(false);
    expect(canApproveTask(admin, task())).toBe(false);
  });
});

describe("tasks", () => {
  it("lets everyone in the workspace read, stakeholders included", () => {
    expect(canReadTask(viewer("member"), task())).toBe(true);
    expect(canReadTask(viewer("stakeholder"), task())).toBe(true);
  });

  it("lets everyone add a task (a stakeholder's becomes a proposal)", () => {
    expect(canCreateTask(viewer("stakeholder"))).toBe(true);
    expect(canCreateTask(viewer("member"))).toBe(true);
  });

  it("counts someone as assigned when they are on the task", () => {
    expect(isAssigned(viewer("member"), task({ assigneeIds: ["u1", "u2"] }))).toBe(true);
    expect(isAssigned(viewer("member"), task({ assigneeIds: ["u2"] }))).toBe(false);
  });

  it("limits editing to leaders, the people assigned, and the creator", () => {
    expect(canEditTask(viewer("leader"), task())).toBe(true);
    expect(canEditTask(viewer("admin"), task())).toBe(true);
    expect(canEditTask(viewer("member"), task())).toBe(false);
    expect(canEditTask(viewer("member"), task({ assigneeIds: ["u2", "u1"] }))).toBe(true);
    expect(canEditTask(viewer("member"), task({ createdBy: "u1" }))).toBe(true);
    expect(canEditTask(viewer("stakeholder"), task({ assigneeIds: ["u1"] }))).toBe(false);
  });

  it("lets a stakeholder edit or withdraw only their own open proposal", () => {
    const mine = task({ createdBy: "u1", proposalStatus: "pending" });
    expect(canEditTask(viewer("stakeholder"), mine)).toBe(true);
    expect(canDeleteTask(viewer("stakeholder"), mine)).toBe(true);
    expect(canEditTask(viewer("stakeholder"), task({ createdBy: "u1", proposalStatus: "approved" }))).toBe(false);
    expect(canDeleteTask(viewer("member"), task({ createdBy: "u1", proposalStatus: "declined" }))).toBe(true);
    expect(canDeleteTask(viewer("member"), task({ createdBy: "u1" }))).toBe(false);
    expect(canDeleteTask(viewer("leader"))).toBe(true);
  });

  it("lets any worker add progress and resolve comments, once the task is live", () => {
    expect(canUpdateProgress(viewer("member"), task())).toBe(true);
    expect(canResolveComment(viewer("member"), task())).toBe(true);
    expect(canUpdateProgress(viewer("member"), task({ proposalStatus: "approved" }))).toBe(true);
    expect(canUpdateProgress(viewer("member"), task({ proposalStatus: "pending" }))).toBe(false);
    expect(canUpdateProgress(viewer("stakeholder"), task())).toBe(false);
    expect(canResolveComment(viewer("stakeholder"), task())).toBe(false);
  });

  it("reserves approval for the approver and leaders, and rejection for workers who may edit", () => {
    expect(canApproveTask(viewer("member"), task())).toBe(false);
    expect(canApproveTask(viewer("member"), task({ approverId: "u1" }))).toBe(true);
    expect(canApproveTask(viewer("leader"), task())).toBe(true);
    expect(canApproveTask(viewer("leader"), task({ proposalStatus: "pending" }))).toBe(false);
    expect(canRejectTask(viewer("stakeholder"), task({ createdBy: "u1", proposalStatus: "pending" }))).toBe(false);
    expect(canRejectTask(viewer("leader"), task())).toBe(true);
  });
});

describe("planning, approvals, administration", () => {
  it("lets leaders manage projects, goals, sign-off chains and goal links", () => {
    for (const role of ["leader", "admin"] as const) {
      expect(canManagePlanning(viewer(role))).toBe(true);
      expect(canManageApprovals(viewer(role))).toBe(true);
    }
    for (const role of ["member", "stakeholder"] as const) {
      expect(canManagePlanning(viewer(role))).toBe(false);
      expect(canManageApprovals(viewer(role))).toBe(false);
    }
  });

  it("lets everyone read projects and goals, and only admins, leaders and stakeholders complete a goal", () => {
    for (const role of ["admin", "leader", "member", "stakeholder"] as const) expect(canReadPlanning(viewer(role))).toBe(true);
    for (const role of ["admin", "leader", "stakeholder"] as const) expect(canCompleteGoal(viewer(role))).toBe(true);
    expect(canCompleteGoal(viewer("member"))).toBe(false);
  });

  it("opens the Members page and Reports to everyone who does work", () => {
    expect(canSeeMembers(viewer("member"))).toBe(true);
    expect(canSeeReports(viewer("member"))).toBe(true);
    expect(canSeeMembers(viewer("stakeholder"))).toBe(false);
    expect(canSeeReports(viewer("stakeholder"))).toBe(true);
  });

  it("keeps workspace administration to admins", () => {
    expect(canManageOrg(viewer("admin"))).toBe(true);
    expect(canManageOrg(viewer("leader"))).toBe(false);
  });

  it("lets leaders invite everyone but admins, and only admins or the inviter manage an invitation", () => {
    expect(invitableRoles(viewer("admin"))).toEqual(["admin", "leader", "member", "stakeholder"]);
    expect(invitableRoles(viewer("leader"))).toEqual(["leader", "member", "stakeholder"]);
    expect(invitableRoles(viewer("member"))).toEqual([]);
    expect(canInvite(viewer("leader"), "admin")).toBe(false);
    expect(canManageInvitation(viewer("leader", "u1"), "u1")).toBe(true);
    expect(canManageInvitation(viewer("leader", "u1"), "u9")).toBe(false);
    expect(canManageInvitation(viewer("admin"), "u9")).toBe(true);
  });
});

describe("navigation", () => {
  it("shows the policy management destination only to leaders and admins", () => {
    expect(navFor({ orgRole: "stakeholder" })).toEqual(["home", "goals", "proposals", "reports"]);
    expect(navFor({ orgRole: "member" })).toEqual(["home", "my-work", "goals", "members", "proposals", "reports"]);
    expect(navFor({ orgRole: "leader" })).toContain("policies");
    expect(navFor({ orgRole: "admin" })).toContain("policies");
  });
});

describe("groups of tasks (2026-11-11 log)", () => {
  const mine: TaskScope = { orgId: "org1", assigneeIds: ["u1"], createdBy: "u9", proposalStatus: null };
  const theirs: TaskScope = { orgId: "org1", assigneeIds: ["u2"], createdBy: "u3", proposalStatus: null };

  it("lets whoever may edit a live task group it: leaders, the people on it, its maker", () => {
    expect(canGroupTask(viewer("member"), mine)).toBe(true);
    expect(canGroupTask(viewer("member"), theirs)).toBe(false);
    expect(canGroupTask(viewer("leader"), theirs)).toBe(true);
    expect(canGroupTask(viewer("admin"), theirs)).toBe(true);
    expect(canGroupTask(viewer("member", "u3"), theirs)).toBe(true);
  });

  it("never groups work that is not live, and never for a stakeholder or another workspace", () => {
    expect(canGroupTask(viewer("member"), { ...mine, proposalStatus: "pending" })).toBe(false);
    expect(canGroupTask(viewer("member"), { ...mine, createdBy: "u1", proposalStatus: "local" })).toBe(false);
    expect(canGroupTask(viewer("stakeholder"), { ...mine, createdBy: "u1" })).toBe(false);
    expect(canGroupTask(viewer("admin", "u1", "org2"), mine)).toBe(false);
  });

  it("lets leaders, the group's maker, or someone who may edit every task in it rename or ungroup it", () => {
    const group = { orgId: "org1", createdBy: "u7" };
    expect(canManageTaskGroup(viewer("leader"), group, [theirs])).toBe(true);
    expect(canManageTaskGroup(viewer("member", "u7"), group, [theirs])).toBe(true);
    expect(canManageTaskGroup(viewer("member"), group, [mine, mine])).toBe(true);
    expect(canManageTaskGroup(viewer("member"), group, [mine, theirs])).toBe(false);
    expect(canManageTaskGroup(viewer("member"), group, [])).toBe(false);
    expect(canManageTaskGroup(viewer("stakeholder", "u7"), group, [mine])).toBe(false);
    expect(canManageTaskGroup(viewer("admin", "u1", "org2"), group, [mine])).toBe(false);
  });
});

describe("canCapture", () => {
  it("lets leaders and admins turn a meeting into goals and tasks, nobody else", () => {
    for (const role of ["admin", "leader"] as const) expect(canCapture(viewer(role))).toBe(true);
    for (const role of ["member", "stakeholder"] as const) expect(canCapture(viewer(role))).toBe(false);
  });
});

describe("local tasks (2026-11-06 log)", () => {
  const local: TaskScope = { orgId: "org1", assigneeIds: ["u2"], createdBy: "u1", proposalStatus: "local" };
  const maker = viewer("member", "u1");
  const assignee = viewer("member", "u2");
  const leader = viewer("leader", "u3");

  it("reads by link like an unlisted video, but is edited and deleted by its maker alone (2026-12-14)", () => {
    expect(canReadTask(maker, local)).toBe(true);
    expect(canReadTask(assignee, local)).toBe(true);
    expect(canReadTask(leader, local)).toBe(true);
    expect(canReadTask(viewer("admin", "u4"), local)).toBe(true);
    expect(canReadTask(viewer("stakeholder", "u5"), local)).toBe(true);
    expect(canReadTask(viewer("member", "u5", "org2"), local)).toBe(false);
    expect(canEditTask(maker, local)).toBe(true);
    expect(canEditTask(leader, local)).toBe(false);
    expect(canDeleteTask(maker, local)).toBe(true);
    expect(canDeleteTask(leader, local)).toBe(false);
  });

  it("is nobody's work yet: no progress, approval or rejection", () => {
    expect(canUpdateProgress(maker, local)).toBe(false);
    expect(canApproveTask(leader, local)).toBe(false);
    expect(canRejectTask(maker, local)).toBe(false);
  });

  it("is sent on by its maker alone, and only while it is local", () => {
    expect(canSendLocalTask(maker, local)).toBe(true);
    expect(canSendLocalTask(leader, local)).toBe(false);
    expect(canSendLocalTask(maker, { ...local, proposalStatus: "pending" })).toBe(false);
    expect(canSendLocalTask(viewer("member", "u1", "org2"), local)).toBe(false);
  });
});
