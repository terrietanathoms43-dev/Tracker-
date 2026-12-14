import { describe, expect, it } from "vitest";
import { DEFAULT_STATUSES, type StatusCatalogs } from "@/lib/statuses";
import { previewGroupChange } from "./group-preview";
import { clusterGroups, describeGroupCount, groupRows, groupRuns, matchingGroupStatus, toggleGroupSelection } from "./groups";
import { describeSubTasks, nestSubTasks } from "./sub-tasks";
import type { TaskGroupRef, TaskListItem } from "./types";

const item = (id: string, parent: string | null = null): TaskListItem => ({
  id,
  title: id,
  description: null,
  status: "not_started",
  priority: "normal",
  dueDate: null,
  dueTime: null,
  repeats: null,
  nextAction: null,
  latestProgress: null,
  assignees: [],
  project: null,
  goal: null,
  parent: parent === null ? null : { id: parent, title: parent },
  subTasks: 0,
  group: null,
  fromComment: false,
  proposal: null,
  needsSignOff: false,
  goalCloser: false,
  canDelete: false,
  codeRed: false,
  projectCodeRedMode: null,
  frozen: false,
  canFlagCodeRed: false,
  updatedAt: "2026-11-08T00:00:00.000Z",
});

describe("nestSubTasks", () => {
  it("puts children right under their parent, in list order, and leaves plain rows alone", () => {
    const rows = nestSubTasks([item("b", "a"), item("a"), item("c"), item("d", "a"), item("e", "c")]);
    expect(rows.map((row) => `${row.task.id}${row.nested ? "*" : ""}`)).toEqual(["a", "b*", "d*", "c", "e*"]);
  });

  it("keeps a child whose parent is not on the page where it was, not nested", () => {
    const rows = nestSubTasks([item("x", "missing"), item("a")]);
    expect(rows.map((row) => [row.task.id, row.nested])).toEqual([
      ["x", false],
      ["a", false],
    ]);
  });

  it("is the identity for a list without sub-tasks", () => {
    expect(nestSubTasks([item("a"), item("b")]).map((row) => row.task.id)).toEqual(["a", "b"]);
    expect(nestSubTasks([])).toEqual([]);
  });

  it("counts in words", () => {
    expect(describeSubTasks(1)).toBe("1 sub-task");
    expect(describeSubTasks(3)).toBe("3 sub-tasks");
  });
});

// Groups (2026-11-11 log) are the other way rows are rearranged: equals pulled together inside one border, with
// their sub-tasks. Kept here, beside the nesting they are built on (lib/tasks/groups.ts).
describe("groupRows", () => {
  const group = (id: string, size = 2): TaskGroupRef => ({ id, name: null, size, listStatus: null, catalogProjectId: null, canManage: true });
  const grouped = (id: string, g: TaskGroupRef, parent: string | null = null): TaskListItem => ({ ...item(id, parent), group: g });
  /** The drawn order as text: `[a b]` is one group's border, `>` marks a nested sub-task. */
  const drawn = (items: TaskListItem[], nest = true) =>
    groupRows(items, nest)
      .map((entry) => (entry.type === "row" ? `${entry.row.nested ? ">" : ""}${entry.row.task.id}` : `[${entry.rows.map((row) => `${row.nested ? ">" : ""}${row.task.id}`).join(" ")}]`))
      .join(" ");

  it("previews the whole group under its new status without changing task status or the rollback snapshot", () => {
    const g = group("g");
    const items = [grouped("a", g), item("child", "a"), { ...grouped("b", g), contextOnly: true }];
    const before = [{ key: "status:open:not started", label: "Not started", items, shown: 1, total: 1, taskCount: 2, offset: 0, hasMore: false }];
    const after = previewGroupChange(before, { kind: "status", group: g, value: { status: "blocked", projectId: null }, section: { key: "status:open:blocked", label: "Blocked" } });
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ label: "Blocked", taskCount: 2, total: 1 });
    expect(after[0].items.map((t) => t.status)).toEqual(["not_started", "not_started", "not_started"]);
    expect(after[0].items[0].group?.listStatus?.status).toBe("blocked");
    expect(before[0].items[0].group?.listStatus).toBeNull();
  });

  it("removes only selected memberships, keeping children nested and singleton groups intact", () => {
    const g = group("g");
    const h = group("h", 1);
    const items = [grouped("a", g), item("child", "a"), grouped("b", g), grouped("c", h), item("d")];
    const page = { key: "normal", label: "Normal", items, shown: 3, total: 3, taskCount: 5, offset: 0, hasMore: false };
    const [after] = previewGroupChange([page], { kind: "remove", members: [
      { taskId: "a", groupId: "g" }, { taskId: "b", groupId: "stale" }, { taskId: "c", groupId: "h" },
    ] });
    expect(drawn(after.items)).toBe("a >child [b] c d");
    expect(after.items[2].group?.size).toBe(1);
    expect(after).toMatchObject({ total: 4, shown: 4, taskCount: 5 });
    expect(drawn(items)).toBe("[a >child b] [c] d");
  });

  it("previews individual moves and whole merges including children, leaving the original groups intact for rollback", () => {
    const g = group("g", 1);
    const h = group("h");
    const items = [grouped("a", g), grouped("b", h), item("child", "b"), grouped("c", h), item("d")];
    const before = [{ key: "normal", label: "Normal", items, shown: 3, total: 3, taskCount: 5, offset: 0, hasMore: false }];
    const partial = previewGroupChange(before, { kind: "add", group: g, sources: [], taskIds: ["b", "d"] });
    expect(drawn(partial[0].items)).toBe("[a b >child d] [c]");
    expect(partial[0].total).toBe(2);
    const merged = previewGroupChange(before, { kind: "add", group: g, sources: [h], taskIds: ["d"] });
    expect(drawn(merged[0].items)).toBe("[a b >child c d]");
    expect(merged[0].items[0].group?.size).toBe(4);
    expect(drawn(before[0].items)).toBe("[a] [b >child c] d");
  });

  it("keeps singleton groups selectable, including partial views in the unified list", () => {
    expect(drawn([grouped("a", group("solo", 1))])).toBe("[a]");
    expect(groupRows([grouped("a", group("partial"))], true, true)[0]).toMatchObject({ type: "group", shown: 1 });
  });

  it("keeps the first checked destination until it is cleared, without promoting a source", () => {
    const [a, b, c] = [group("a"), group("b"), group("c")];
    const selected = [a, b, c].reduce(toggleGroupSelection, [] as TaskGroupRef[]);
    expect(selected).toEqual([a, b, c]);
    expect(toggleGroupSelection(selected, b)).toEqual([a, c]);
    expect(toggleGroupSelection(selected, a)).toEqual([]);
  });

  it("syncs only when the members agree across their own status catalogs", () => {
    const catalogs: StatusCatalogs = { default: DEFAULT_STATUSES, byProject: {
      other: DEFAULT_STATUSES.map((def) => def.key === "not_started" ? { ...def, kind: "in_progress" } : def),
    } };
    const a = { status: "not_started", projectId: null };
    expect(matchingGroupStatus(catalogs, [])).toBeNull();
    expect(matchingGroupStatus(catalogs, [a])).toEqual(a);
    expect(matchingGroupStatus(catalogs, [a, { ...a, projectId: "same" }])).toEqual(a);
    expect(matchingGroupStatus(catalogs, [a, { ...a, projectId: "other" }])).toBeNull();
    expect(matchingGroupStatus(catalogs, [a, { ...a, status: "completed" }])).toBeNull();
  });

  it("leaves a list without groups in its own order", () => {
    expect(drawn([item("a"), item("b"), item("c")])).toBe("a b c");
  });

  it("pulls a group's tasks together at the place of the first, keeping their order, and keeps two groups apart", () => {
    const g = group("g", 3);
    const h = group("h");
    expect(drawn([item("a"), grouped("b", g), item("c"), grouped("d", g), item("e"), grouped("f", g)])).toBe("a [b d f] c e");
    expect(drawn([grouped("a", g), grouped("b", h), grouped("c", g), grouped("d", h)])).toBe("[a c] [b d]");
  });

  it("draws a task whose group has nobody else on the page as a plain row", () => {
    expect(drawn([item("a"), grouped("b", group("g", 4)), item("c")])).toBe("a b c");
  });

  it("brings a grouped parent's sub-tasks into the border, and counts the group's tasks without them", () => {
    const g = group("g", 5);
    const items = [grouped("p", g), item("x"), grouped("q", g), item("k", "p")];
    expect(drawn(items)).toBe("[p >k q] x");
    const [entry] = groupRows(items);
    expect(entry.type === "group" ? entry.shown : null).toBe(2);
    expect(describeGroupCount(2, 5)).toBe("2 of 5 tasks here");
    expect(describeGroupCount(3, 3)).toBe("3 tasks");
  });

  it("keeps rows flat when asked not to nest, and still groups them", () => {
    const g = group("g");
    expect(drawn([item("k", "p"), grouped("p", g), grouped("q", g)], false)).toBe("k [p q]");
  });

  it("puts a board column's group members next to one another, as runs", () => {
    const g = group("g");
    const column = [grouped("a", g), item("b"), grouped("c", g), item("d")];
    expect(clusterGroups(column).map((each) => each.id)).toEqual(["a", "c", "b", "d"]);
    expect(groupRuns(clusterGroups(column)).map((run) => run.items.map((each) => each.id).join(""))).toEqual(["ac", "b", "d"]);
  });
});

describe("matchingGroupStatus", () => {
  const catalogs: StatusCatalogs = {
    default: DEFAULT_STATUSES,
    byProject: {
      project: DEFAULT_STATUSES.map((status) => status.key === "cancelled" ? { ...status, kind: "open", closed: false } : status),
    },
  };

  it("uses the shared status and the first member's catalog", () => {
    expect(matchingGroupStatus(catalogs, [
      { status: "in_progress", projectId: "project" },
      { status: "in_progress", projectId: null },
    ])).toEqual({ status: "in_progress", projectId: "project" });
  });

  it("rejects mixed statuses and keys that have different meanings across projects", () => {
    expect(matchingGroupStatus(catalogs, [
      { status: "not_started", projectId: "project" },
      { status: "in_progress", projectId: "project" },
    ])).toBeNull();
    expect(matchingGroupStatus(catalogs, [
      { status: "cancelled", projectId: "project" },
      { status: "cancelled", projectId: null },
    ])).toBeNull();
  });
});
