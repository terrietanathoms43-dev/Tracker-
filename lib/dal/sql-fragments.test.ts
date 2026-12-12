import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { tasks } from "@/db/schema";
import { PgDialect } from "drizzle-orm/pg-core";
import { buildTaskListPlan } from "./task-list";
import type { Viewer } from "@/lib/permissions";
import { taskListQuerySchema, listPageNumbers, safeListReturn } from "@/lib/tasks/list-model";
import { closedStatusKeys, DEFAULT_STATUSES, doneStatusKeys, incompleteStatusKeys } from "@/lib/statuses";
import { assigneesJson, commentsWaitingSql, countsTowardsProgress, fromCommentJson, goalTitleSql, groupNameSql, groupSizeSql, needsSignOffSql, openCommentsSql, otherOpenGoalTasksSql, selectList, taskLabelSql } from "@/lib/dal/tasks";

// A correlated subquery must name the outer table. Drizzle renders `${tasks.id}` as a bare "id" in a select from one
// table (no join), and inside the subquery that bare "id" is the subquery's own column, so the count came back 0 and
// the people empty (the status dialog's open-comment hold, 2026-11-03). `${tasks}.id` is qualified whatever the query.
describe("correlated SQL fragments", () => {
  const listViewer: Viewer = { userId: "viewer", orgId: "workspace", orgRole: "member", timezone: "America/Jamaica", statuses: DEFAULT_STATUSES, catalogs: { default: DEFAULT_STATUSES, byProject: {} } };
  it("keeps Active scope dates on closed work, scopes SQL to the workspace, and retains parent anchors", async () => {
    const request = taskListQuerySchema.parse({ source: "scope", orgId: "workspace", today: "2026-12-11", since: "2026-12-10" });
    const plan = await buildTaskListPlan(listViewer, request);
    const rendered = new PgDialect().sqlToQuery(plan.base);
    expect(rendered.sql).toContain('"tasks"."org_id" =');
    expect(rendered.params).toContain("workspace");
    expect(rendered.params).toContain("2026-12-10");
    expect(rendered.sql).toContain("not coalesce(c.closed, d.closed, false) or");
    expect(rendered.sql).toContain("coalesce(p.id, e.id) as anchor");
    expect(rendered.sql).not.toContain("limit 1000");
    expect(plan.definitions.some((section) => section.label === "Merged")).toBe(true);
  });
  it("refuses cross-workspace list requests before running SQL", async () => {
    const request = taskListQuerySchema.parse({ source: "list", orgId: "another-workspace", today: "2026-12-11" });
    await expect(buildTaskListPlan(listViewer, request)).rejects.toMatchObject({ code: "forbidden" });
  });
  it("keeps local tasks creator-scoped and search text parameterized", async () => {
    const request = taskListQuerySchema.parse({ source: "list", orgId: "workspace", today: "2026-12-11", filters: { q: "'; drop table tasks; --" } });
    const { base } = await buildTaskListPlan(listViewer, request);
    const rendered = new PgDialect().sqlToQuery(base);
    expect(rendered.sql).toContain("'local' and");
    expect(rendered.params).toContain("viewer");
    expect(rendered.sql).not.toContain("drop table");
  });
  it("bounds numbered navigation and rejects external return destinations", () => {
    expect(listPageNumbers(5000, 10000)).toEqual([1, "gap", 4999, 5000, 5001, "gap", 10000]);
    expect(safeListReturn("//evil.example")).toBe("/home?view=list");
    expect(safeListReturn("/reports?cut=scope&cadence=weekdays")).toBe("/reports?cut=scope&cadence=weekdays");
  });
  it("name the outer table even in a select from one table", () => {
    const { sql } = db.select({ people: assigneesJson, open: openCommentsSql }).from(tasks).toSQL();
    expect(sql).toContain('ta.task_id = "tasks".id');
    expect(sql).toContain('u.task_id = "tasks".id');
    expect(sql).not.toMatch(/= "id"\b/);
  });

  it("the sign-off fragment names the joined goal and project and the task's own maker", () => {
    const { sql } = selectList().toSQL();
    expect(sql).toContain('b.goal_id = "goals".id and b.user_id = "tasks".created_by');
    expect(sql).toContain('b.project_id = "projects".id and b.user_id = "tasks".created_by');
    expect(needsSignOffSql).toBeDefined();
  });

  it("a closer's fragments read the outer task's goal: its name, and the other open tasks it waits for", () => {
    const { sql } = db.select({ goal: goalTitleSql, waitsFor: otherOpenGoalTasksSql, label: taskLabelSql }).from(tasks).toSQL();
    expect(sql).toContain('g.id = "tasks".goal_id');
    // The count leaves the task itself out and stays inside its workspace, its goal and that goal's sub-goals.
    expect(sql).toContain('o.org_id = "tasks".org_id and o.id <> "tasks".id');
    expect(sql).toContain('g.id = "tasks".goal_id or g.parent_goal_id = "tasks".goal_id');
    expect(sql).toContain('case when "tasks".goal_closer then');
    expect(sql).not.toMatch(/= "(id|goal_id|org_id)"/);
  });

  it("a group's fragments read the outer task's group: its name, and how many live tasks are in it", () => {
    const { sql } = db.select({ name: groupNameSql, size: groupSizeSql }).from(tasks).toSQL();
    expect(sql).toContain('tg.id = "tasks".group_id');
    expect(sql).toContain('m.group_id = "tasks".group_id');
    expect(sql).not.toMatch(/= "group_id"/);
  });

  it("progress leaves out the statuses that close a task without completing it, and counts a merged sub-task as done", () => {
    const { sql } = db.select({ id: tasks.id }).from(tasks).where(countsTowardsProgress()).toSQL();
    // Per-row resolution: fixed built-ins are named inline, custom keys fall through to the row's project catalog.
    expect(sql).toContain('tasks.status not in');
    expect(sql).toContain('task_statuses');
    // The closed set every "open" test uses is those two and the two completed ones: none of them is ever overdue.
    expect([...closedStatusKeys(DEFAULT_STATUSES)].sort()).toEqual([...incompleteStatusKeys(DEFAULT_STATUSES), ...doneStatusKeys(DEFAULT_STATUSES)].sort());
  });

  it("the list row carries its group and the comment it was made from", () => {
    const { sql } = selectList().toSQL();
    expect(sql).toContain('"tasks"."group_id"');
    expect(sql).toContain('m.group_id = "tasks".group_id');
    expect(sql).toContain('"tasks"."source_comment_id"');
  });

  it("the comment-task fragments name the outer task: the comments waiting on it, the comment it came from (2026-11-11 log)", () => {
    const { sql } = db.select({ waiting: commentsWaitingSql, from: fromCommentJson }).from(tasks).toSQL();
    // Open comments of this task that have an open live task made from them.
    expect(sql).toContain('u.task_id = "tasks".id');
    expect(sql).toContain("lt.source_comment_id = u.id");
    // The comment this task was made from, inside this task's workspace; the other open tasks made from it leave this one out.
    expect(sql).toContain(`c.id = "tasks".source_comment_id and c.kind = 'comment' and ct.org_id = "tasks".org_id`);
    expect(sql).toContain('o.source_comment_id = c.id and o.id <> "tasks".id');
    expect(sql).not.toMatch(/= "(id|source_comment_id|org_id)"/);
  });
});
