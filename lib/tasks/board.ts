import { labelOfKind, statusDefFor, type StatusCatalog, type StatusCatalogs, type StatusKind, type TaskStatusDef } from "@/lib/statuses";
import { clusterGroups } from "./groups";
import type { TaskListItem } from "./types";

// The board's columns (docs/PLAN.md §5): the workspace's open statuses, left to right in their configured
// order. Closed statuses never appear — except Completed, which keeps its column for the last
// RECENTLY_FINISHED_DAYS days; a custom open status simply gets its own column. An archived open status keeps
// its column while tasks still sit in it (the board draws it only then, and takes no drops on it).

/** The statuses the board may draw a column for: every not-closed status (archived ones too), plus Completed. */
export function boardStatuses(catalog: StatusCatalog): TaskStatusDef[] {
  return catalog.filter((status) => !status.closed || status.kind === "completed");
}

export type BoardColumns = Record<string, TaskListItem[]>;

/**
 * Splits already-sorted tasks into the board's columns, keeping their order, except that the tasks of one group
 * (2026-11-11 log) stand next to one another in a column, where the first of them stood.
 */
export function toBoardColumns(items: TaskListItem[], statuses: TaskStatusDef[]): BoardColumns {
  const columns: BoardColumns = Object.fromEntries(statuses.map((status) => [status.key, []]));
  for (const item of items) {
    if (item.status in columns) columns[item.status].push(item);
  }
  for (const status of statuses) columns[status.key] = clusterGroups(columns[status.key]);
  return columns;
}

/**
 * The All-projects board's column set (2026-12-05): one column per status kind, since each project's own statuses
 * differ — a task keeps its own label and colour inside its kind's column, and a drop lands on the status that
 * holds the kind in that task's own project. Labels, icons and tones come from the workspace default's kind bearers.
 */
export const BOARD_KIND_COLUMNS: StatusKind[] = ["open", "in_progress", "blocked", "awaiting_approval", "completed"];

export const kindColumnKey = (kind: StatusKind): string => `kind:${kind}`;

export function boardKindColumns(defaults: StatusCatalog): TaskStatusDef[] {
  return BOARD_KIND_COLUMNS.map((kind) => {
    const bearer = defaults.find((status) => status.kind === kind);
    return { key: kindColumnKey(kind), label: labelOfKind(defaults, kind), icon: bearer?.icon ?? "circle", tone: bearer?.tone ?? "slate", kind, closed: kind === "completed", archived: false, builtin: false, mark: "none", position: 999 };
  });
}

/** The kind-column version of toBoardColumns: a task goes to the kind its own project's catalog gives its status. */
export function toBoardKindColumns(items: TaskListItem[], defs: TaskStatusDef[], catalogs: StatusCatalogs): BoardColumns {
  const columns: BoardColumns = Object.fromEntries(defs.map((def) => [def.key, []]));
  for (const item of items) {
    const key = kindColumnKey(statusDefFor(catalogs, { projectId: item.project?.id, status: item.status }).kind);
    if (key in columns) columns[key].push(item);
  }
  for (const def of defs) columns[def.key] = clusterGroups(columns[def.key]);
  return columns;
}
