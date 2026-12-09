import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { cache } from "react";
import { db, type Db, type Tx } from "@/db";
import { tasks, taskStatuses } from "@/db/schema";
import { resolveStatuses, type StatusCatalog, type StatusCatalogs, type StatusRow } from "@/lib/statuses";

// Statuses are per project (2026-12-05): each project owns a copy of the catalog, seeded from the workspace's
// rows at migration; task_statuses.project_id = "" is the workspace default — what project-less tasks resolve
// against and what a new project starts from. Resolved once per request (React cache, like requireViewer).

const rowCols = { key: taskStatuses.key, label: taskStatuses.label, icon: taskStatuses.icon, tone: taskStatuses.tone, closed: taskStatuses.closed, blockMark: taskStatuses.blockMark, archivedAt: taskStatuses.archivedAt, position: taskStatuses.position };

/** One catalog: the project's own (projectId), or the workspace default (""). */
export const statusesFor = cache(async (orgId: string, projectId = "", executor: Db | Tx = db): Promise<StatusCatalog> => {
  const rows = await executor
    .select(rowCols)
    .from(taskStatuses)
    .where(and(eq(taskStatuses.orgId, orgId), eq(taskStatuses.projectId, projectId)))
    .orderBy(asc(taskStatuses.position));
  return resolveStatuses(rows);
});

/** Every catalog in the workspace at once: the default plus one per project — what the viewer carries. */
export const statusCatalogsFor = cache(async (orgId: string, executor: Db | Tx = db): Promise<StatusCatalogs> => {
  const rows = await executor.select({ ...rowCols, projectId: taskStatuses.projectId }).from(taskStatuses).where(eq(taskStatuses.orgId, orgId)).orderBy(asc(taskStatuses.projectId), asc(taskStatuses.position));
  const byProject: Record<string, StatusCatalog> = {};
  const grouped = new Map<string, StatusRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.projectId) ?? [];
    list.push(row);
    grouped.set(row.projectId, list);
  }
  for (const [projectId, projectRows] of grouped) if (projectId !== "") byProject[projectId] = resolveStatuses(projectRows);
  return { default: resolveStatuses(grouped.get("") ?? []), byProject };
});

export type { StatusRow };

/** Raw task_statuses rows for one catalog (archivedAt kept) — for actions that rewrite several rows at once. */
export async function statusRowsFor(orgId: string, projectId = "", executor: Db | Tx = db): Promise<StatusRow[]> {
  return executor
    .select(rowCols)
    .from(taskStatuses)
    .where(and(eq(taskStatuses.orgId, orgId), eq(taskStatuses.projectId, projectId)))
    .orderBy(asc(taskStatuses.position));
}

/** A new project starts from the workspace catalog: copies the `''` rows onto it so day one looks unchanged. */
export async function seedProjectStatuses(orgId: string, projectId: string, by: string, tx: Tx): Promise<void> {
  const rows = await statusRowsFor(orgId, "", tx);
  await Promise.all(rows.map((row) => saveStatusRow(orgId, projectId, { key: row.key, label: row.label, icon: row.icon, tone: row.tone, closed: row.closed, blockMark: row.blockMark, position: row.position, archivedAt: row.archivedAt }, by, tx)));
}

/** Live tasks on each status key inside one catalog's scope — the archive dialog's "N tasks keep this status" warning. */
export const statusUsageFor = cache(async (orgId: string, projectId = ""): Promise<Record<string, number>> => {
  const rows = await db
    .select({ status: tasks.status, count: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(eq(tasks.orgId, orgId), sql`coalesce(${tasks.projectId}, '') = ${projectId}`))
    .groupBy(tasks.status);
  return Object.fromEntries(rows.map((row) => [row.status, row.count]));
});

/** Deletes the row for one status key in one catalog — only ever called for a custom status no task carries. */
export async function deleteStatusRow(orgId: string, projectId: string, key: string, tx: Tx): Promise<void> {
  await tx.delete(taskStatuses).where(and(eq(taskStatuses.orgId, orgId), eq(taskStatuses.projectId, projectId), eq(taskStatuses.key, key)));
}

/** Inserts or updates the row for one status key in one catalog. */
export async function saveStatusRow(orgId: string, projectId: string, row: Omit<StatusRow, "archivedAt"> & { archivedAt?: Date | null }, by: string, tx: Tx): Promise<void> {
  await tx
    .insert(taskStatuses)
    .values({ orgId, projectId, key: row.key, label: row.label, icon: row.icon, tone: row.tone, closed: row.closed, blockMark: row.blockMark, position: row.position, archivedAt: row.archivedAt ?? null, updatedBy: by })
    .onConflictDoUpdate({
      target: [taskStatuses.orgId, taskStatuses.projectId, taskStatuses.key],
      set: { label: row.label, icon: row.icon, tone: row.tone, closed: row.closed, blockMark: row.blockMark, position: row.position, archivedAt: row.archivedAt ?? null, updatedBy: by, updatedAt: new Date() },
    });
}

// --- per-row status resolution in SQL ---------------------------------------------------------------------------
// Closed-ness in a WHERE clause used to mean `status not in (closed keys of the one workspace catalog)`. With a
// catalog per project the flag lives on the task's own project's rows, so these fragments look the row up per
// task via a scalar sub-select (works at any nesting depth and on any table alias — pass the alias for `lt`,
// `c`, `o`, `cur` subqueries; default is the outer `tasks`). The built-in fixed flags win where a row can't
// override them (resolveStatuses' FIXED_CLOSED mirrored below); a missing row — an untouched built-in or an
// unresolved custom key — falls back to the built-in default / open, exactly as the in-memory resolver does.

export const taskClosedSql = (alias = "tasks") => {
  const t = sql.raw(alias);
  return sql`case when ${t}.status in ('completed','merged') then true when ${t}.status in ('not_started','in_progress','blocked','awaiting_approval') then false else coalesce((select _s.closed from task_statuses _s where _s.org_id = ${t}.org_id and _s.project_id = coalesce(${t}.project_id, '') and _s.key = ${t}.status), ${t}.status in ('rejected','deferred','cancelled')) end`;
};

export const taskOpenSql = (alias = "tasks") => sql`not (${taskClosedSql(alias)})`;

/** Closed without completing (the "closed" kind: Rejected, Cancelled, custom closed; NOT Completed or Merged). */
export const taskIncompleteSql = (alias = "tasks") => sql`(${taskClosedSql(alias)} and ${sql.raw(alias)}.status not in ('completed','merged'))`;

/** The goal/project progress tally's "counts" test: open work and completed work; closed-incomplete never does. */
export const taskCountsProgressSql = (alias = "tasks") => sql`not (${taskIncompleteSql(alias)})`;
