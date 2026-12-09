import { catalogOf, statusDefFor, type StatusCatalogs, type StatusKind, type TaskStatusDef } from "@/lib/statuses";
import { isCodeRedLive } from "@/lib/tasks/code-red";
import { boardKindColumns } from "@/lib/tasks/board";
import type { ReportTask } from "./data";
import type { ReportRange } from "./range";

// The active reporting scope (docs/PLAN.md, 2026-11-06 and 2026-11-07 logs): "what this cycle was to work on". Every
// task still open, plus every task closed on or after the Since day (the range's first day: the day of the last
// report), whether it was completed (or merged into its parent, which is how a duplicate sub-task is completed) or
// closed without completing (rejected, cancelled). Grouped by status with the problems first, the
// closed-without-completing groups next and the completed work last. Pure, so the grouping and the counts are
// unit-tested; lib/reports/data.ts (`activeScopeTasks`) fetches the rows.
// Statuses are per project (2026-12-05): a project-narrowed report groups by that project's own statuses; the
// all-projects report groups by status kind — a task keeps its own project's label and colour inside the group.

/** The groups' order in the view: stuck, waiting on someone, moving, other open work, parked/dropped, then done (merged, completed). */
const groupRank = (status: TaskStatusDef): number => {
  switch (status.kind) {
    case "blocked":
      return 0;
    case "awaiting_approval":
      return 1;
    case "in_progress":
      return 2;
    case "completed":
    case "merged":
      return 5;
    default:
      return status.closed ? 4 : 3;
  }
};

export type ScopeGroup = {
  status: string;
  kind: StatusKind;
  label: string;
  tasks: ReportTask[];
};

export type ActiveScope = {
  range: ReportRange;
  /** The flagged critical work in a project under code red (2026-12-01 log), ahead of every status group. */
  codeRed: ReportTask[];
  /** Only the groups with anything in them, in SCOPE_GROUPS order. */
  groups: ScopeGroup[];
  total: number;
  /** Everything in scope that is not completed: the open work, and what was closed without completing since the Since day. */
  notCompleted: number;
  /** Open (not closed) and past its due date today. */
  overdue: number;
  blocked: number;
  /** Completed (or merged) on or after the Since day. */
  completed: number;
  /** Created on or after the Since day: the work the cycle added, whatever its status now. */
  added: number;
};

/** Created on or after the Since day (the range's first day): new since the last report. */
export const addedInCycle = (task: Pick<ReportTask, "createdDay">, range: ReportRange): boolean => task.createdDay >= range.from;

const UNDATED = "9999-12-31";
/** Soonest due first, undated last, then by title. */
const byDue = (a: ReportTask, b: ReportTask) => (a.dueDate ?? UNDATED).localeCompare(b.dueDate ?? UNDATED) || a.title.localeCompare(b.title);
/** Newest closing first, then by title. */
const byClosed = (a: ReportTask, b: ReportTask) => (b.closedDay ?? "").localeCompare(a.closedDay ?? "") || a.title.localeCompare(b.title);

/**
 * Groups the scope's rows (every one of them has a group) for the view and the CSV, and counts them.
 * `project` picks the group's vocabulary: a project's own statuses, or — all projects — the status kinds,
 * since no single catalog then covers every task's status key.
 */
export function groupActiveScope(tasks: ReportTask[], range: ReportRange, today: string, catalogs: StatusCatalogs, project = ""): ActiveScope {
  const defOf = (task: ReportTask) => statusDefFor(catalogs, { projectId: task.project?.id, status: task.status });
  // Flagged code-red work leaves its status group to lead the view; it still counts in the totals below.
  const codeRed = tasks.filter((task) => isCodeRedLive(task) && !defOf(task).closed).sort(byDue);
  const rest = tasks.filter((task) => !codeRed.includes(task));
  const columns: TaskStatusDef[] =
    project === ""
      ? [...boardKindColumns(catalogs.default), { key: "kind:closed", label: "Closed without completing", icon: "x-circle", tone: "slate" as const, kind: "closed" as const, closed: true, archived: false, builtin: false, mark: "none" as const, position: 999 }]
      : catalogOf(catalogs, project);
  const groupKeyOf = (task: ReportTask) => (project === "" ? `kind:${defOf(task).kind}` : task.status);
  const groups = columns
    .map((status): ScopeGroup => ({
      status: status.key,
      kind: status.kind,
      label: status.label,
      tasks: rest.filter((task) => groupKeyOf(task) === status.key).sort(!status.closed ? byDue : byClosed),
    }))
    .sort((a, b) => groupRank(a.tasks.length > 0 ? defOf(a.tasks[0]) : { kind: a.kind, closed: a.kind === "completed" || a.kind === "merged" } as TaskStatusDef) - groupRank(b.tasks.length > 0 ? defOf(b.tasks[0]) : { kind: b.kind, closed: b.kind === "completed" || b.kind === "merged" } as TaskStatusDef));
  const inScope = [...codeRed, ...groups.flatMap((group) => group.tasks)];
  const notCompleted = inScope.filter((task) => !["completed", "merged"].includes(defOf(task).kind));
  return {
    range,
    codeRed,
    groups: groups.filter((group) => group.tasks.length > 0),
    total: inScope.length,
    notCompleted: notCompleted.length,
    overdue: notCompleted.filter((task) => !defOf(task).closed && task.dueDate !== null && task.dueDate < today).length,
    blocked: notCompleted.filter((task) => defOf(task).kind === "blocked").length,
    completed: inScope.length - notCompleted.length,
    added: inScope.filter((task) => addedInCycle(task, range)).length,
  };
}
