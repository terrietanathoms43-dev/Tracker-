"use client";

import { createContext, use, type ReactNode } from "react";
import { catalogOf, DEFAULT_STATUSES, statusDef, type StatusCatalog, type StatusCatalogs, type TaskStatusDef } from "@/lib/statuses";

// The workspace's status catalogs — the workspace default plus one per project (task_statuses.project_id,
// lib/statuses.ts). Each (app) page's server view mounts the provider with the viewer's resolved catalogs,
// so a project's renamed or custom status never flashes the defaults. Outside a provider (the layout-level
// dialogs) the defaults stand in — those forms get the real catalog on the task's UpdateContext anyway.

const DEFAULT_CATALOGS: StatusCatalogs = { default: DEFAULT_STATUSES, byProject: {} };

const StatusCatalogsContext = createContext<StatusCatalogs>(DEFAULT_CATALOGS);

export function StatusCatalogProvider({ catalogs, children }: { catalogs: StatusCatalogs; children: ReactNode }) {
  return <StatusCatalogsContext value={catalogs}>{children}</StatusCatalogsContext>;
}

/** Every catalog (the map a board or report needs to group across projects). */
export function useStatusCatalogs(): StatusCatalogs {
  return use(StatusCatalogsContext);
}

/**
 * One catalog: a project's own with `projectId`, the workspace default without. A component drawing a task
 * passes `task.projectId`; a workspace-wide control (settings, an empty picker) calls it bare.
 */
export function useStatusCatalog(projectId?: string | null): StatusCatalog {
  return catalogOf(useStatusCatalogs(), projectId);
}

/** The def for a task's stored status, resolved in that task's own project's catalog. */
export function useStatusDefFor(task: { projectId?: string | null; status: string }): TaskStatusDef {
  return statusDef(useStatusCatalog(task.projectId), task.status);
}
