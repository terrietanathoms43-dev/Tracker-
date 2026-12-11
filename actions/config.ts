"use server";

import { refresh } from "next/cache";
import { and, count, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { tasks } from "@/db/schema";
import { fail, GuardError, ok, runAction, type ActionResult } from "@/lib/action-result";
import { getOrgConfig, saveOrgConfig } from "@/lib/dal/org-config";
import { findProject } from "@/lib/dal/projects";
import { approvalSettings, type ApprovalSettings } from "@/lib/dal/approvals";
import { ownerOptions } from "@/lib/dal/goals";
import { deleteStatusRow, saveStatusRow, statusRowsFor, statusesFor, statusUsageFor } from "@/lib/dal/statuses";
import { ORG_ROLES } from "@/lib/constants";
import { requireOrgAdmin } from "@/lib/guards";
import { HOME_TAB_KEYS, tabsForRole } from "@/lib/home-tabs";
import { LIMIT_BOUNDS, LIMITS } from "@/lib/limits";
import { log } from "@/lib/log";
import { canManagePlanning, type Viewer } from "@/lib/permissions";
import { encryptSecret } from "@/lib/secrets";
import { archiveLocked, BLOCK_MARKS, closedLocked, newStatusKey, STATUS_ICONS, STATUS_TONES, statusOf, type StatusCatalog } from "@/lib/statuses";
import { requireViewer } from "@/lib/viewer";

// The admin panel on Settings → Workspace: the AI provider and key, the workspace's default /home tab order,
// and the permission switches. Admins only (requireOrgAdmin); the API key is stored encrypted (lib/secrets.ts)
// and never read back to a client — the panel shows only its tail. The status actions below are different:
// statuses live per project (task_statuses.project_id; "" is the workspace default catalog), the editor is
// the project gear, and leaders edit them too (canManagePlanning) — anyone else reads them.

const aiSchema = z.object({
  provider: z.enum(["anthropic", "openai", ""]).default(""),
  apiKey: z.string().trim().max(256).default(""),
});

/**
 * The workspace's AI provider and key for capture. An empty provider clears the override (the deployment's
 * env vars take over); an empty key keeps the stored one, so switching provider alone doesn't wipe it.
 */
export async function setAiConfig(input: z.input<typeof aiSchema>): Promise<ActionResult> {
  return runAction("config.ai", aiSchema, input, async (data) => {
    const { viewer } = await requireOrgAdmin();
    const existing = await getOrgConfig(viewer.orgId);
    if (data.provider !== "" && data.apiKey === "" && existing.aiApiKey === null) return fail("Enter the API key to switch this on.");
    const patch =
      data.provider === ""
        ? { aiProvider: null, aiApiKey: null, aiApiKeyTail: null }
        : { aiProvider: data.provider, ...(data.apiKey !== "" ? { aiApiKey: encryptSecret(data.apiKey), aiApiKeyTail: data.apiKey.slice(-4) } : {}) };
    await db.transaction(async (tx) => saveOrgConfig(viewer.orgId, patch, viewer.userId, tx));
    log.info("config.ai_saved", { orgId: viewer.orgId, provider: data.provider || "off", keyChanged: data.apiKey !== "", by: viewer.userId });
    refresh();
    return ok(undefined, "AI settings saved.");
  });
}

const tabOrderSchema = z.object({
  role: z.enum(ORG_ROLES),
  order: z.array(z.enum(HOME_TAB_KEYS)).max(HOME_TAB_KEYS.length),
});

/** The workspace's default /home tab order for one role (first tab is the landing). An empty list clears that role's override. */
export async function setHomeTabOrder(input: z.input<typeof tabOrderSchema>): Promise<ActionResult> {
  return runAction("config.tab_order", tabOrderSchema, input, async (data) => {
    const { viewer } = await requireOrgAdmin();
    const allowed = data.order.filter((tab) => tabsForRole(data.role).includes(tab));
    const existing = await getOrgConfig(viewer.orgId);
    const homeTabOrder = { ...(existing.homeTabOrder ?? {}) };
    if (allowed.length > 0) homeTabOrder[data.role] = allowed;
    else delete homeTabOrder[data.role];
    await db.transaction(async (tx) => saveOrgConfig(viewer.orgId, { homeTabOrder }, viewer.userId, tx));
    log.info("config.tab_order_saved", { orgId: viewer.orgId, role: data.role, order: allowed.join(","), by: viewer.userId });
    refresh();
    return ok(undefined, "Tab order saved.");
  });
}

const togglesSchema = z.object({
  membersCanPlan: z.boolean(),
  membersCanInvite: z.boolean(),
  membersCanDeleteOwnTasks: z.boolean(),
});

/** The workspace's permission switches (PERMISSION_TOGGLES). Each only ever widens a predicate. */
export async function setPermissionToggles(input: z.input<typeof togglesSchema>): Promise<ActionResult> {
  return runAction("config.permissions", togglesSchema, input, async (data) => {
    const { viewer } = await requireOrgAdmin();
    await db.transaction(async (tx) => saveOrgConfig(viewer.orgId, { permissionOverrides: data }, viewer.userId, tx));
    log.info("config.permissions_saved", { orgId: viewer.orgId, ...data, by: viewer.userId });
    refresh();
    return ok(undefined, "Permissions saved.");
  });
}

const limitSchema = z.object({ key: z.enum(["evidenceLinks"]), value: z.number().int() });

/**
 * One workspace-tuned limit (Settings → Workspace → Limits, 2026-11-26). Values are clamped to the key's
 * LIMIT_BOUNDS; saving the code default clears the override so the row always says what is really set.
 */
export async function setWorkspaceLimit(input: z.input<typeof limitSchema>): Promise<ActionResult> {
  return runAction("config.limit", limitSchema, input, async (data) => {
    const { viewer } = await requireOrgAdmin();
    const bounds = LIMIT_BOUNDS[data.key];
    const value = Math.min(Math.max(data.value, bounds.min), bounds.max);
    const existing = await getOrgConfig(viewer.orgId);
    const limits = { ...existing.limits };
    if (value === LIMITS[data.key]) delete limits[data.key];
    else limits[data.key] = value;
    await db.transaction(async (tx) => saveOrgConfig(viewer.orgId, { limits }, viewer.userId, tx));
    log.info("config.limit_saved", { orgId: viewer.orgId, key: data.key, value, by: viewer.userId });
    refresh();
    return ok(undefined, "Limit saved.");
  });
}

/**
 * The scope a status action edits: the project's catalog (the row's project_id), or the workspace default
 * when empty. Editing is for leaders and admins — members read the catalog through the same gear.
 */
async function statusScope(projectId: string): Promise<{ viewer: Viewer; catalog: StatusCatalog }> {
  const viewer = await requireViewer();
  if (!canManagePlanning(viewer)) throw new GuardError("forbidden");
  if (projectId !== "" && (await findProject(db, viewer.orgId, projectId)) === null) throw new GuardError("not_found", "That project doesn't exist.");
  return { viewer, catalog: await statusesFor(viewer.orgId, projectId) };
}

const projectSettingsSchema = z.object({ projectId: z.string().default("") });

export type ProjectSettings = {
  statuses: StatusCatalog;
  usage: Record<string, number>;
  /** The project's sign-off chain (the workspace default catalog has none). Null when the viewer may not read planning. */
  approval: ApprovalSettings | null;
  people: Awaited<ReturnType<typeof ownerOptions>>;
  /** The project's Task rules (2026-12-11): must a task be In progress before completing or going for approval?
   *  Null at the workspace scope — project-less tasks follow the off default. */
  requireStarted: boolean | null;
  /** Admins and leaders edit; everyone else reads. */
  canEdit: boolean;
};

/**
 * What the project settings gear opens: the status catalog for the project's scope (its own rows over the
 * workspace defaults), how many of that project's tasks carry each status, and its sign-off chain.
 * `projectId` "" is the workspace default catalog — every project without its own rows and every
 * project-less task follows it.
 */
export async function projectSettings(input: z.input<typeof projectSettingsSchema>): Promise<ActionResult<ProjectSettings>> {
  return runAction("config.project_settings", projectSettingsSchema, input, async (data) => {
    const viewer = await requireViewer();
    const project = data.projectId === "" ? null : await findProject(db, viewer.orgId, data.projectId);
    if (data.projectId !== "" && project === null) throw new GuardError("not_found", "That project doesn't exist.");
    const manage = canManagePlanning(viewer);
    const [statuses, usage, approval, people] = await Promise.all([
      statusesFor(viewer.orgId, data.projectId),
      statusUsageFor(viewer.orgId, data.projectId),
      data.projectId === "" ? Promise.resolve(null) : approvalSettings(viewer, { projectId: data.projectId }),
      manage ? ownerOptions(viewer) : Promise.resolve([]),
    ]);
    return ok({ statuses, usage, approval, people, requireStarted: project?.requireStarted ?? null, canEdit: manage });
  });
}

const statusSchema = z.object({
  /** The catalog the status lives in: a project's id, or "" for the workspace default. */
  projectId: z.string().default(""),
  /** A built-in key edits that status; a custom_* key edits that status; empty creates a new custom status. */
  key: z.string().regex(/^([a-z0-9_]{0,64})$/).default(""),
  label: z.string().trim().min(1).max(40),
  icon: z.string().refine((icon) => icon in STATUS_ICONS, "Pick one of the icons."),
  tone: z.enum(STATUS_TONES),
  closed: z.boolean(),
  /** The glyph inside the status's Activity-widget block (a BlockMark); defaults keep the built-in's. */
  mark: z.enum(BLOCK_MARKS).default("none"),
});

/**
 * Creates or edits one status. Built-ins keep their key (a rename is label-only); a new status is minted a
 * `custom_*` key and lands at the end. A built-in whose open/closed is part of what it is (closedLocked) keeps
 * its flag, and no two statuses share a name.
 */
export async function saveTaskStatus(input: z.input<typeof statusSchema>): Promise<ActionResult> {
  return runAction("config.status_save", statusSchema, input, async (data) => {
    const { viewer, catalog } = await statusScope(data.projectId);
    const creating = data.key === "";
    const def = creating ? undefined : statusOf(catalog, data.key);
    if (!creating && def === undefined) return fail("That status doesn't exist.");
    if (def?.archived) return fail("Restore the status before editing it.");
    if (def !== undefined && closedLocked(def) && data.closed !== def.closed) return fail(def.closed ? `"${def.label}" is how a task finishes — it always closes the task.` : `"${def.label}" is work still going on — it can't close the task.`);
    const clash = catalog.find((status) => status.key !== def?.key && status.label.trim().toLowerCase() === data.label.toLowerCase());
    if (clash !== undefined) return fail(`There is already a status called "${clash.label}"${clash.archived ? " (archived — restore it instead)" : ""}.`, { label: ["Pick a name no other status has."] });
    const key = def?.key ?? newStatusKey();
    const position = def?.position ?? Math.max(0, ...catalog.map((status) => status.position + 1));
    await db.transaction(async (tx) =>
      saveStatusRow(viewer.orgId, data.projectId, { key, label: data.label, icon: data.icon, tone: data.tone, closed: data.closed, blockMark: data.mark, position, archivedAt: null }, viewer.userId, tx),
    );
    log.info("config.status_saved", { orgId: viewer.orgId, projectId: data.projectId, key, label: data.label, creating, by: viewer.userId });
    refresh();
    return ok(undefined, creating ? "Status added." : "Status saved.");
  });
}

const archiveSchema = z.object({
  projectId: z.string().default(""),
  key: z.string().regex(/^[a-z0-9_]{1,64}$/),
  archived: z.boolean(),
});

/**
 * Archives or restores a status (never deletes). An archived status keeps rendering on the tasks that have
 * it but leaves every picker; restoring brings it back. A built-in's first archive writes its row.
 */
export async function setStatusArchived(input: z.input<typeof archiveSchema>): Promise<ActionResult> {
  return runAction("config.status_archive", archiveSchema, input, async (data) => {
    const { viewer, catalog } = await statusScope(data.projectId);
    const def = statusOf(catalog, data.key);
    if (def === undefined) return fail("That status doesn't exist.");
    if (data.archived && archiveLocked(def)) return fail(`"${def.label}" can't be archived: ${def.kind === "completed" ? "it is how tasks and goals finish" : "every new task starts in it"}.`);
    await db.transaction(async (tx) =>
      saveStatusRow(viewer.orgId, data.projectId, { key: def.key, label: def.label, icon: def.icon, tone: def.tone, closed: def.closed, blockMark: def.mark, position: def.position, archivedAt: data.archived ? new Date() : null }, viewer.userId, tx),
    );
    log.info("config.status_archive", { orgId: viewer.orgId, projectId: data.projectId, key: data.key, archived: data.archived, by: viewer.userId });
    refresh();
    return ok(undefined, data.archived ? `"${def.label}" archived — existing tasks keep it.` : `"${def.label}" restored.`);
  });
}

const deleteSchema = z.object({ projectId: z.string().default(""), key: z.string().regex(/^[a-z0-9_]{1,64}$/) });

/**
 * Deletes a custom status that no task carries — the only way a status ever goes away. Built-ins and
 * anything still in use can only be archived; history lines that named it read "a removed status" after.
 */
export async function deleteTaskStatus(input: z.input<typeof deleteSchema>): Promise<ActionResult> {
  return runAction("config.status_delete", deleteSchema, input, async (data) => {
    const { viewer, catalog } = await statusScope(data.projectId);
    const def = statusOf(catalog, data.key);
    if (def === undefined) return fail("That status doesn't exist.");
    if (def.builtin) return fail(`"${def.label}" comes with every workspace — it can only be archived.`);
    await db.transaction(async (tx) => {
      const used = () => tx.select({ n: count() }).from(tasks).where(and(eq(tasks.orgId, viewer.orgId), eq(tasks.status, data.key), sql`coalesce(${tasks.projectId}, '') = ${data.projectId}`)).then((r) => r[0].n);
      const n = await used();
      if (n > 0) throw new GuardError("conflict", `${n} ${n === 1 ? "task still has" : "tasks still have"} it — archive it instead.`);
      await deleteStatusRow(viewer.orgId, data.projectId, data.key, tx);
      if ((await used()) > 0) throw new GuardError("conflict", "A task just took this status — archive it instead.");
    });
    log.info("config.status_deleted", { orgId: viewer.orgId, projectId: data.projectId, key: data.key, by: viewer.userId });
    refresh();
    return ok(undefined, `"${def.label}" deleted.`);
  });
}

const reorderSchema = z.object({ projectId: z.string().default(""), keys: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).min(1) });

/** Saves the picker's order, top to bottom. Every status (edited or not) gets its row so the order sticks. */
export async function reorderTaskStatuses(input: z.input<typeof reorderSchema>): Promise<ActionResult> {
  return runAction("config.status_reorder", reorderSchema, input, async (data) => {
    const { viewer, catalog } = await statusScope(data.projectId);
    const rows = await statusRowsFor(viewer.orgId, data.projectId);
    const archivedAtByKey = new Map(rows.map((row) => [row.key, row.archivedAt]));
    const byKey = new Map(catalog.map((status) => [status.key, status]));
    const ordered = data.keys.map((key) => byKey.get(key)).filter((status) => status !== undefined);
    for (const status of catalog) if (!ordered.includes(status)) ordered.push(status);
    await db.transaction(async (tx) => {
      for (const [position, status] of ordered.entries()) {
        await saveStatusRow(viewer.orgId, data.projectId, { key: status.key, label: status.label, icon: status.icon, tone: status.tone, closed: status.closed, blockMark: status.mark, position, archivedAt: archivedAtByKey.get(status.key) ?? null }, viewer.userId, tx);
      }
    });
    log.info("config.status_reordered", { orgId: viewer.orgId, projectId: data.projectId, count: ordered.length, by: viewer.userId });
    refresh();
    return ok(undefined, "Status order saved.");
  });
}
