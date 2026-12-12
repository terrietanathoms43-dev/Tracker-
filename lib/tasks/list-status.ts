import type { StatusCatalogs, TaskStatusDef } from "@/lib/statuses";
import { catalogOf } from "@/lib/statuses";

export function statusSectionKey(status: TaskStatusDef): string {
  return `status:${status.closed ? "closed" : "open"}:${status.label.trim().toLocaleLowerCase("en-US")}`;
}

export function statusSectionRank(status: TaskStatusDef, reporting: boolean): number {
  if (reporting) {
    if (status.kind === "blocked") return 0;
    if (status.kind === "awaiting_approval") return 1;
    if (status.kind === "in_progress") return 2;
    if (!status.closed) return 3;
    if (status.kind === "completed") return 6;
    return status.kind === "merged" ? 5 : 4;
  }
  return !status.closed ? 0 : status.kind === "completed" ? 1 : 2;
}

/** One vocabulary for SQL sections, the list, and CSV reports. Project-only statuses follow shared ones. */
export function statusSections(catalogs: StatusCatalogs, project: string, reporting = false) {
  const preferred = catalogOf(catalogs, project);
  const all = project ? preferred : [...preferred, ...Object.values(catalogs.byProject).flat()];
  const shared = new Set(preferred.map(statusSectionKey));
  const byKey = new Map<string, TaskStatusDef>();
  for (const status of all) {
    const key = statusSectionKey(status);
    if (!byKey.has(key)) byKey.set(key, status);
  }
  return [...byKey].sort(([ak, a], [bk, b]) =>
    statusSectionRank(a, reporting) - statusSectionRank(b, reporting)
    || Number(!shared.has(ak)) - Number(!shared.has(bk))
    || a.position - b.position || a.label.localeCompare(b.label),
  ).map(([key, status]) => ({ key, status }));
}
