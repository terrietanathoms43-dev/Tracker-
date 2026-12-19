import { relations } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  APPROVAL_DECISIONS,
  CODE_RED_MODES,
  DEFAULT_TIMEZONE,
  GOAL_STATUSES,
  ORG_ROLES,
  PROJECT_STATUSES,
  PROPOSAL_STATUSES,
  TASK_ACTIVITY_KINDS,
  TASK_PRIORITIES,
  TASK_UPDATE_KINDS,
} from "@/lib/constants";
import type { ConfigurableLimit } from "@/lib/limits";
import type { ChatTags } from "@/lib/chat-tasks";
import type { Recurrence } from "@/lib/recurrence";
import type { DueChangeKind, DueChangeStatus } from "@/lib/tasks/due-change";
import type { TaskPolicyItem } from "@/lib/tasks/policy-checklist";
import type { PolicyOwnerKind, PolicyScopeKind, PolicyTemplate } from "@/lib/tasks/workflow-policies";

// The whole Trackwise schema (docs/PLAN.md §4), applied with `npm run db:push`. The 2026-11-03 overhaul (the
// rigid workspace → projects → goals → tasks funnel, proposals, repeats, goal links) was applied with
// `npm run db:migrate-hierarchy` first, which moves existing rows into the new shape before `db:push` adds the rest.
// Conventions: text UUID ids, timestamptz created on the server, calendar days as "YYYY-MM-DD" strings,
// enums from lib/constants.ts, every workspace-scoped table carries org_id.

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
const createdAt = () => timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();
const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const day = (name: string) => date(name, { mode: "string" });

// --- enums ------------------------------------------------------------------

export const orgRoleEnum = pgEnum("org_role", ORG_ROLES);
export const goalStatusEnum = pgEnum("goal_status", GOAL_STATUSES);
export const projectStatusEnum = pgEnum("project_status", PROJECT_STATUSES);
export const codeRedModeEnum = pgEnum("code_red_mode", CODE_RED_MODES);
export const taskPriorityEnum = pgEnum("task_priority", TASK_PRIORITIES);
// tasks.status is plain text (2026-11-11): workspace-configurable statuses can't live in a fixed pgEnum.
export const taskUpdateKindEnum = pgEnum("task_update_kind", TASK_UPDATE_KINDS);
export const taskActivityKindEnum = pgEnum("task_activity_kind", TASK_ACTIVITY_KINDS);
export const proposalStatusEnum = pgEnum("proposal_status", PROPOSAL_STATUSES);
export const approvalDecisionEnum = pgEnum("approval_decision", APPROVAL_DECISIONS);

// --- Better Auth (the core fields its Drizzle adapter expects, plus our timezone) ---------------------
// Property names must match Better Auth's field names (emailVerified, expiresAt, userId, …); the column
// names underneath follow the rest of the schema's snake_case.

export const users = pgTable("users", {
  id: id(),
  /** Never empty: lib/auth.ts fills it from the email's local part when a provider sends none. */
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  /** Overrides the workspace's timezone when set. */
  timezone: text("timezone"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    /** The credential in the signed cookie; one row per signed-in browser. */
    token: text("token").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: tstz("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** A sign-in method linked to a user: Google today; a password column exists because the core schema has one. */
export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: tstz("access_token_expires_at"),
    refreshTokenExpiresAt: tstz("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("accounts_user_idx").on(t.userId)],
);

/** Pending magic-link and verification tokens. */
export const verifications = pgTable(
  "verifications",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: tstz("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

/** Better Auth's rate limiter (`rateLimit.storage: "database"` in lib/auth.ts): one counter per client IP and auth path. */
export const rateLimit = pgTable("rate_limit", {
  id: id(),
  /** Client IP plus the auth path, built and written by Better Auth. */
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  /** Unix milliseconds of the request that opened the current window. */
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// Drizzle relations for the auth tables (the `relations()` API of drizzle-orm 0.45; `defineRelations` is 1.x).
// They make `db.query.users.findFirst({ with: { sessions: true } })` possible and let Better Auth use native joins
// if `advanced.database.joins` is ever turned on. Nothing depends on them today. The rate-limit table has no foreign
// key, so it has no relations.
export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  accounts: many(accounts),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
}));

// --- workspaces (organizations) -----------------------------------------------

export const organizations = pgTable("organizations", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  timezone: text("timezone").notNull().default(DEFAULT_TIMEZONE),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const organizationMembers = pgTable(
  "organization_members",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: orgRoleEnum("role").notNull().default("member"),
    joinedAt: tstz("joined_at").notNull().defaultNow(),
    invitedBy: text("invited_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] }), index("organization_members_user_idx").on(t.userId)],
);

/**
 * Workspace-level configuration set from Settings by admins (the admin panel). One row per workspace,
 * created lazily: no row means every setting is at its default. `ai_api_key` is AES-256-GCM ciphertext
 * (lib/secrets.ts) and is never sent to the client; `ai_api_key_tail` keeps only its last characters for
 * the "configured" indicator.
 */
export const orgConfig = pgTable("org_config", {
  orgId: text("org_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  /** The workspace default /home tab order per role (role → HomeTab[]); a person's cookie may still reorder theirs. */
  homeTabOrder: jsonb("home_tab_order").$type<Record<string, string[]>>(),
  /** The AI engine for capture: "anthropic" | "openai"; null falls back to the deployment's env vars. */
  aiProvider: text("ai_provider"),
  aiApiKey: text("ai_api_key"),
  aiApiKeyTail: text("ai_api_key_tail"),
  /** Admin-set permission switches: toggle key → boolean (lib/permissions.ts PERMISSION_TOGGLES). */
  permissionOverrides: jsonb("permission_overrides").$type<Record<string, boolean>>(),
  /** Admin-tuned limits (2026-11-26): a ConfigurableLimit key → its value; absent keys keep the LIMITS default. */
  limits: jsonb("limits").$type<Partial<Record<ConfigurableLimit, number>>>(),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});

/**
 * The workspace's task statuses (2026-11-11, lib/statuses.ts): one row per status the org has touched —
 * a built-in key it edited, or a `custom_*` key it added. Behaviour never lives here: a built-in's kind is
 * fixed by its key and a custom status is open-or-closed by its `closed` flag. `archived_at` retires a
 * status from pickers while existing tasks keep it; statuses are never deleted.
 */
export const taskStatuses = pgTable(
  "task_statuses",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The catalog this row belongs to: a project, or "" for the workspace default (project-less tasks, new projects' seed). */
    projectId: text("project_id").notNull().default(""),
    /** "not_started" | … | a built-in TaskStatus key, or "custom_<8 hex>" for org-made statuses. */
    key: text("key").notNull(),
    label: text("label").notNull(),
    /** A key of lib/statuses.ts STATUS_ICONS. */
    icon: text("icon").notNull(),
    /** A lib/statuses.ts StatusTone — one of the existing status-* colour families. */
    tone: text("tone").notNull(),
    closed: boolean("closed").notNull().default(false),
    /** A lib/statuses.ts BlockMark — the glyph the status's block carries on the Activity widget. Null keeps the built-in's default / none for customs. */
    blockMark: text("block_mark"),
    position: integer("position").notNull().default(0),
    archivedAt: tstz("archived_at"),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("task_statuses_org_key_idx").on(t.orgId, t.projectId, t.key)],
);

export const invitations = pgTable(
  "invitations",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Always stored lowercased. */
    email: text("email").notNull(),
    role: orgRoleEnum("role").notNull().default("member"),
    /** sha256 (hex) of the 32-byte token in the link; the token itself is never stored. */
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: text("invited_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: tstz("expires_at").notNull(),
    acceptedAt: tstz("accepted_at"),
    createdAt: createdAt(),
  },
  (t) => [index("invitations_org_idx").on(t.orgId)],
);

// --- projects → goals → tasks (docs/PLAN.md, 2026-11-03 log) -------------------------------------------------
// A project is the top of the funnel; every goal belongs to exactly one project; a task may belong to a goal (and
// then to that goal's project), to a project alone, or to nothing at all.

export const projects = pgTable(
  "projects",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
    status: projectStatusEnum("status").notNull().default("active"),
    targetDate: day("target_date"),
    /** New tasks in this project wait for the sign-off chain in approval_steps (unless the creator is in approval_bypass). */
    requiresApproval: boolean("requires_approval").notNull().default(false),
    /** Optional rule (2026-12-11, the gear's Task rules): on, a task must be In progress before it can be completed or sent for approval. Off by default. */
    requireStarted: boolean("require_started").notNull().default(false),
    /** Code red (2026-12-01 log): while set, the project is in incident mode. `strict` freezes unflagged tasks; `flexible` only greys them. */
    codeRedMode: codeRedModeEnum("code_red_mode"),
    codeRedNote: text("code_red_note"),
    codeRedAt: tstz("code_red_at"),
    codeRedBy: text("code_red_by").references(() => users.id, { onDelete: "set null" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("projects_org_status_idx").on(t.orgId, t.status)],
);

export const goals = pgTable(
  "goals",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The project the goal belongs to; a sub-goal is always in its parent's project. */
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /**
     * The goal this one is a sub-goal of (one level: a sub-goal never has sub-goals of its own, docs/PLAN.md
     * 2026-10-30 log). A sub-goal's target date can never be later than its parent's.
     */
    parentGoalId: text("parent_goal_id").references((): AnyPgColumn => goals.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description"),
    ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
    targetDate: day("target_date"),
    successCriteria: text("success_criteria"),
    status: goalStatusEnum("status").notNull().default("active"),
    /** How often the goal comes round (lib/recurrence.ts); completing it makes the next one, tasks included. */
    recurrence: jsonb("recurrence").$type<Recurrence>(),
    /** Every occurrence of a repeating goal shares the first one's id. */
    seriesId: text("series_id"),
    /** New tasks under this goal wait for the chain in approval_steps; overrides the project's rule. */
    requiresApproval: boolean("requires_approval").notNull().default(false),
    completedAt: tstz("completed_at"),
    completedBy: text("completed_by").references(() => users.id, { onDelete: "set null" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("goals_org_status_idx").on(t.orgId, t.status),
    index("goals_org_project_idx").on(t.orgId, t.projectId),
    index("goals_parent_idx").on(t.parentGoalId),
    index("goals_series_idx").on(t.seriesId),
  ],
);

/** "From leads into to": the branch view's arrows between goals (docs/PLAN.md, 2026-11-03 log). Never a cycle. */
export const goalLinks = pgTable(
  "goal_links",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    fromGoalId: text("from_goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    toGoalId: text("to_goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.fromGoalId, t.toGoalId] }), index("goal_links_to_idx").on(t.toGoalId), index("goal_links_org_idx").on(t.orgId)],
);

/** The projects a person pinned to the top of their project pickers, in their own order, per workspace. */
export const projectPins = pgTable(
  "project_pins",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.projectId] }), index("project_pins_user_org_idx").on(t.userId, t.orgId)],
);

/**
 * The one running note per person per workspace of 2026-11-04. **Legacy since 2026-11-11**: drafts are a list now
 * (`draft_notes` below). The table stays because real rows exist (additive changes only); a person's old note is
 * carried into `draft_notes` the first time they open their drafts and this row is emptied (lib/dal/drafts.ts).
 */
export const drafts = pgTable(
  "drafts",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    body: text("body").notNull().default(""),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.orgId] })],
);

/**
 * A person's drafts in a workspace (docs/PLAN.md, 2026-11-11 log): the Draft tab's list and the floating notepad.
 * Any number of notes, each with a title of its own, each of which may be attached to one task so the working
 * notes travel with the work. A draft is its author's alone wherever it shows, attached or not: the task page
 * lists a task's drafts to their author only.
 */
export const draftNotes = pgTable(
  "draft_notes",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** May be empty: the list then names the draft by its first line (lib/drafts.ts). */
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    /** The task the draft is attached to, in the same workspace; a deleted task just lets go of it. */
    taskId: text("task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("draft_notes_owner_idx").on(t.userId, t.orgId, t.updatedAt.desc()), index("draft_notes_task_idx").on(t.taskId)],
);

/**
 * The sign-off chain of a project or a goal (exactly one of the two is set), in order. A step with no user means
 * "any leader or admin". A goal's chain, when the goal requires approval, overrides its project's.
 */
export const approvalSteps = pgTable(
  "approval_steps",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    goalId: text("goal_id").references(() => goals.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [index("approval_steps_project_idx").on(t.projectId), index("approval_steps_goal_idx").on(t.goalId)],
);

/** People whose new tasks in a project or goal go live at once, chain or no chain. */
export const approvalBypass = pgTable(
  "approval_bypass",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    goalId: text("goal_id").references(() => goals.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [index("approval_bypass_project_idx").on(t.projectId), index("approval_bypass_goal_idx").on(t.goalId)],
);

// --- reusable workflow policies -------------------------------------------------

/** A named reusable template collection, owned by a workspace, project or goal. */
export const workflowPolicies = pgTable(
  "workflow_policies",
  {
    id: id(),
    orgId: text("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ownerKind: text("owner_kind").$type<PolicyOwnerKind>().notNull(),
    ownerId: text("owner_id").notNull(),
    templates: jsonb("templates").$type<PolicyTemplate[]>().notNull().default([]),
    description: text("description").notNull().default(""),
    signoff: text("signoff").$type<import("@/lib/tasks/workflow-policies").PolicySignoff>().notNull().default("signed"),
    retiredAt: tstz("retired_at"),
    createdBy: text("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("workflow_policies_org_idx").on(t.orgId)],
);

/** Workspace, project and goal attachments are automatic; task attachments are manual.
 * The application layer validates each scope ID against the workspace before inserting a polymorphic attachment.
 */
export const workflowPolicyAttachments = pgTable(
  "workflow_policy_attachments",
  {
    id: id(),
    orgId: text("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    policyId: text("policy_id").notNull().references(() => workflowPolicies.id, { onDelete: "cascade" }),
    scopeKind: text("scope_kind").$type<PolicyScopeKind>().notNull(),
    scopeId: text("scope_id").notNull(),
    createdBy: text("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("workflow_policy_attachment_unique").on(t.orgId, t.policyId, t.scopeKind, t.scopeId),
    index("workflow_policy_attachment_scope_idx").on(t.orgId, t.scopeKind, t.scopeId),
  ],
);

// --- tasks ----------------------------------------------------------------------

/**
 * Tasks grouped together (docs/PLAN.md, 2026-11-11 log): equals, not parent and child. A task is in at most one
 * group (`tasks.group_id`). A group keeps its identity until its last task leaves.
 */
export const taskGroups = pgTable(
  "task_groups",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Optional: what the tasks have in common ("Login revamp"). Without one the lists say "Group". */
    name: text("name"),
    /** List placement only. A task's own status governs its workflow and reporting. */
    listStatus: jsonb("list_status").$type<import("@/lib/tasks/types").GroupListStatus>(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("task_groups_org_idx").on(t.orgId)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** When set, project_id is that goal's project (actions keep the two in step). */
    goalId: text("goal_id").references(() => goals.id, { onDelete: "set null" }),
    /** Sub-tasks (2026-11-08 log): the task this one is attached to, one level deep; a child lives where its parent lives. */
    parentTaskId: text("parent_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    /** The group it is in (2026-11-11 log): equals drawn together in every list. A sub-task goes with its parent instead. */
    groupId: text("group_id").references(() => taskGroups.id, { onDelete: "set null" }),
    /**
     * The comment this task was made from: new comment tasks are attached to the source task; legacy links remain. The comment
     * stays open while a live task made from it is open and resolves itself when the last one is closed; reopening
     * the task opens it again. Copies (a repeat's next occurrence, a repeating goal's tasks) never carry it.
     */
    sourceCommentId: text("source_comment_id").references((): AnyPgColumn => taskUpdates.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    approverId: text("approver_id").references(() => users.id, { onDelete: "set null" }),
    priority: taskPriorityEnum("priority").notNull().default("normal"),
    /** A status key: a built-in TaskStatus, or a workspace's custom `custom_*` key (task_statuses). */
    status: text("status").notNull().default("not_started"),
    /** Changed only through an approved due-date change (task_due_changes, 2026-11-24 log) once the task exists. */
    dueDate: day("due_date"),
    /** "HH:MM" in the workspace's day, when a time matters ("every day at 8:00 AM"). */
    dueTime: text("due_time"),
    /** How often the task comes round (lib/recurrence.ts); completing it makes the next occurrence. */
    recurrence: jsonb("recurrence").$type<Recurrence>(),
    /** Every occurrence of a repeating task shares the first one's id. */
    seriesId: text("series_id"),
    /** The goal's "Everything completed" task (2026-11-04 log): completing it, last, marks the goal achieved. */
    goalCloser: boolean("goal_closer").notNull().default(false),
    /** Null for a task that was live from the start; otherwise where its sign-off stands (task_approvals has the chain). */
    proposalStatus: proposalStatusEnum("proposal_status"),
    startedAt: tstz("started_at"),
    completedAt: tstz("completed_at"),
    /**
     * The closure snapshot (2026-11-24 log): when the task was closed (completed, merged, rejected or cancelled) and
     * the due date it had at that moment (null = closed without one). Both are written by the closing transition and
     * cleared by a reopen; a due date changed while the task stays closed never touches them, so the Activity widget
     * keeps saying whether it was closed early, on time or late.
     */
    closedAt: tstz("closed_at"),
    dueDateAtClose: day("due_date_at_close"),
    blockedReason: text("blocked_reason"),
    /** Who or what could unblock it (free text). */
    blockedBy: text("blocked_by"),
    /** Why it was closed without a completion summary: rejected or cancelled, or the parent a merged sub-task went into. */
    rejectionReason: text("rejection_reason"),
    /** Denormalised from the newest progress update so lists never join history. */
    latestProgress: text("latest_progress"),
    nextAction: text("next_action"),
    completionSummary: text("completion_summary"),
    /** Task-specific policy checks that must be met before the task is sent for approval. */
    policyChecklist: jsonb("policy_checklist").$type<TaskPolicyItem[]>().notNull().default([]),
    /** Provenance for generated child tasks, retained as a snapshot even if a policy is later removed. */
    workflowPolicyId: text("workflow_policy_id"),
    workflowPolicyTemplateId: text("workflow_policy_template_id"),
    workflowPolicyName: text("workflow_policy_name"),
    workflowPolicyChecklistItemId: text("workflow_policy_checklist_item_id"),
    /** Flagged as the critical work while its project is under code red (2026-12-01 log); a leader or admin sets it. */
    codeRed: boolean("code_red").notNull().default(false),
    /** Manual importance; higher sorts first within the smart order. */
    sortRank: doublePrecision("sort_rank").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tasks_org_status_idx").on(t.orgId, t.status),
    index("tasks_org_project_idx").on(t.orgId, t.projectId),
    index("tasks_org_goal_idx").on(t.orgId, t.goalId),
    index("tasks_org_due_idx").on(t.orgId, t.dueDate),
    index("tasks_org_proposal_idx").on(t.orgId, t.proposalStatus),
    index("tasks_series_idx").on(t.seriesId),
    index("tasks_parent_idx").on(t.parentTaskId),
    uniqueIndex("tasks_policy_child_unique").on(t.parentTaskId, t.workflowPolicyId, t.workflowPolicyTemplateId),
    uniqueIndex("tasks_policy_checklist_item_unique").on(t.workflowPolicyChecklistItemId),
    index("tasks_group_idx").on(t.groupId),
    index("tasks_source_comment_idx").on(t.sourceCommentId),
  ],
);

/** The people a task is assigned to (any number; equals, no owner). */
export const taskAssignees = pgTable(
  "task_assignees",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assignedBy: text("assigned_by").references(() => users.id, { onDelete: "set null" }),
    assignedAt: tstz("assigned_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_assignees_user_idx").on(t.userId)],
);

/**
 * A proposal's sign-off chain, one row per step in order, copied from the project's or goal's chain when the task
 * was proposed. `decision` is null while the step waits; the first undecided step is the one that is up.
 */
export const taskApprovals = pgTable(
  "task_approvals",
  {
    id: id(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    /** The first person the step names (older rows; user_ids has them all); null means any leader or admin. */
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Everyone the step names, any one of whom signs it (2026-11-04 log); null on rows written before groups. */
    userIds: text("user_ids").array(),
    decision: approvalDecisionEnum("decision"),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: tstz("decided_at"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("task_approvals_task_idx").on(t.taskId, t.position)],
);

/** Append-only (a comment's resolved_at / resolved_by are the one thing that changes): progress updates (the Resume history) and comments share one timeline. */
export const taskUpdates = pgTable(
  "task_updates",
  {
    id: id(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    kind: taskUpdateKindEnum("kind").notNull().default("progress"),
    /** Progress: what got done. Comment: the comment. */
    body: text("body").notNull(),
    /** Progress only; null on the update that completes a task. */
    nextAction: text("next_action"),
    blocker: text("blocker"),
    /** Comments only: when and by whom it was marked resolved. A task can't be completed while a comment is open. */
    resolvedAt: tstz("resolved_at"),
    resolvedBy: text("resolved_by").references(() => users.id, { onDelete: "set null" }),
    /** Comments only: the members tagged in it, who hear about it and find the task in Needs attention. */
    mentions: text("mentions").array(),
    link_mentions: text("link_mentions").array(),
    createdAt: createdAt(),
  },
  (t) => [index("task_updates_task_idx").on(t.taskId, t.createdAt.desc())],
);

/** Evidence: links to commits, tickets, documents, dashboards. */
export const taskLinks = pgTable(
  "task_links",
  {
    id: id(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    label: text("label"),
    addedBy: text("added_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("task_links_task_idx").on(t.taskId)],
);

/** Raw bytes (Postgres bytea), read and written as Node Buffers. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/**
 * Images pasted or attached to a comment or a task's description (2026-12-14, `app/api/attachments`). The browser
 * compresses each one to LIMITS.attachmentBytes before upload, and the bytes live here, so backups and the staging
 * copy carry them and no file service is needed. `kind` names what carries the image: "comment" rows are claimed by
 * their comment's `update_id`, "task" rows sit in the description markdown and are claimed by `task_id` alone.
 * `update_id` is null between the upload and the post, `task_id` null for a description image pasted before the
 * task exists; an unposted one is deleted after a day (`lib/dal/attachments.ts`). Served only to people who can
 * read the task.
 */
export const taskAttachments = pgTable(
  "task_attachments",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("comment"),
    updateId: text("update_id").references(() => taskUpdates.id, { onDelete: "cascade" }),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => users.id),
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    data: bytea("data").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("task_attachments_task_idx").on(t.taskId, t.updateId)],
);

/** Append-only audit trail: who changed what, when. Never updated or deleted. */
export const taskActivity = pgTable(
  "task_activity",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    kind: taskActivityKindEnum("kind").notNull(),
    before: jsonb("before").$type<Record<string, unknown>>(),
    after: jsonb("after").$type<Record<string, unknown>>(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("task_activity_task_idx").on(t.taskId, t.createdAt.desc()), index("task_activity_org_idx").on(t.orgId, t.createdAt.desc())],
);

/**
 * When each person last opened each task (2026-12-14, the owner's ticket): the lists' "Recently viewed" grouping and
 * the ⌘K palette's Recent list, the same on every device. One row per person and task, kept to their newest
 * `TASK_VIEWS_KEPT` per workspace (lib/dal/task-views.ts).
 */
export const taskViews = pgTable(
  "task_views",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    viewedAt: timestamp("viewed_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.taskId] }), index("task_views_recent_idx").on(t.userId, t.orgId, t.viewedAt)],
);

/**
 * A due-date change someone asked for (2026-11-24 log): every change to an existing task's due date carries a reason
 * and takes effect only when an admin approves it (an admin's own change is approved as it is made). `kind` is what
 * the change does (lib/tasks/due-change.ts: scheduled, deferred, brought forward, removed, changed); `from_date` is
 * the due date the request was made against, and a request whose task has moved on since is refused. One request
 * per task waits at a time.
 */
export const taskDueChanges = pgTable(
  "task_due_changes",
  {
    id: id(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    requestedBy: text("requested_by")
      .notNull()
      .references(() => users.id),
    kind: text("kind").$type<DueChangeKind>().notNull(),
    fromDate: day("from_date"),
    toDate: day("to_date"),
    reason: text("reason").notNull(),
    status: text("status").$type<DueChangeStatus>().notNull().default("pending"),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: tstz("decided_at"),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
  },
  (t) => [index("task_due_changes_task_idx").on(t.taskId, t.status), index("task_due_changes_org_idx").on(t.orgId, t.status)],
);

// A message belongs to the workspace, one project, or the sender and one recipient.
// Keep the reference on a deleted task so its card can say it is unavailable.
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: serial("id").primaryKey(),
    orgId: text("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    senderId: text("sender_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    recipientId: text("recipient_id").references(() => users.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    taskId: text("task_id"),
    replyToId: integer("reply_to_id"),
    // A DM card points to the one real comment. Its body and resolution stay on the task.
    commentId: text("comment_id").references(() => taskUpdates.id, { onDelete: "cascade" }),
    tags: jsonb("tags").$type<ChatTags>(),
    // A reference and a task made from this message are independent. Never modify the referenced task.
    createdTaskId: text("created_task_id"),
    clientId: text("client_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("chat_channel_idx").on(t.orgId, t.projectId, t.id),
    index("chat_direct_idx").on(t.orgId, t.recipientId, t.senderId, t.id),
    index("chat_comment_idx").on(t.commentId),
    uniqueIndex("chat_submission_idx").on(t.orgId, t.senderId, t.clientId),
  ],
);

// Each participant sees the other person's id as their direct conversation key.
export const chatReads = pgTable(
  "chat_reads",
  {
    orgId: text("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    room: text("room").notNull(),
    lastId: integer("last_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId, t.room] })],
);

// --- notifications ----------------------------------------------------------------

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The project the notice is about, when it has one — resolved from the href's task or goal (2026-12-18). */
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    /** App path the notification opens. */
    href: text("href").notNull(),
    readAt: tstz("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_read_idx").on(t.userId, t.readAt)],
);

export const notificationPreferences = pgTable("notification_preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  emailAssignment: boolean("email_assignment").notNull().default(true),
  emailApproval: boolean("email_approval").notNull().default(true),
  emailHandover: boolean("email_handover").notNull().default(true),
  /** Leaders: a task was marked blocked. */
  emailBlocked: boolean("email_blocked").notNull().default(true),
  /** A proposal waits for my sign-off, or mine was decided. */
  emailProposal: boolean("email_proposal").notNull().default(true),
  emailComment: boolean("email_comment").notNull().default(false),
  /** A task I'm on or created changed status. */
  emailStatus: boolean("email_status").notNull().default(true),
  /** Someone posted progress on a task I'm on or created. */
  emailProgress: boolean("email_progress").notNull().default(false),
  /** The in-app side of each group (2026-12-11): off means no bell row, push or chime for it. */
  inAppAssignment: boolean("in_app_assignment").notNull().default(true),
  inAppApproval: boolean("in_app_approval").notNull().default(true),
  inAppHandover: boolean("in_app_handover").notNull().default(true),
  inAppBlocked: boolean("in_app_blocked").notNull().default(true),
  inAppProposal: boolean("in_app_proposal").notNull().default(true),
  inAppComment: boolean("in_app_comment").notNull().default(true),
  inAppStatus: boolean("in_app_status").notNull().default(true),
  inAppProgress: boolean("in_app_progress").notNull().default(true),
});

/** A device subscription belongs to a signed-in session, so revocation cascades on sign-out. */
export const notificationPushSubscriptions = pgTable("notification_push_subscriptions", {
  endpoint: text("endpoint").primaryKey(),
  sessionId: text("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }).unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: createdAt(),
});

// --- row types ----------------------------------------------------------------

export type User = typeof users.$inferSelect;
export type Organization = typeof organizations.$inferSelect;
export type OrganizationMember = typeof organizationMembers.$inferSelect;
export type Invitation = typeof invitations.$inferSelect;
export type Goal = typeof goals.$inferSelect;
export type GoalLink = typeof goalLinks.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type ApprovalStep = typeof approvalSteps.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type TaskGroup = typeof taskGroups.$inferSelect;
export type TaskApproval = typeof taskApprovals.$inferSelect;
export type TaskUpdate = typeof taskUpdates.$inferSelect;
export type TaskLink = typeof taskLinks.$inferSelect;
export type TaskActivity = typeof taskActivity.$inferSelect;
export type TaskDueChange = typeof taskDueChanges.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type NotificationPreferences = typeof notificationPreferences.$inferSelect;

/**
 * Who holds a task's edit access right now (2026-12-05): the first person able to change a task who opens its page
 * holds it while the page stays open (lib/dal/edit-locks.ts; a heartbeat moves `expires_at` on, and leaving the
 * page lets it go). While someone else holds it, every change to the task is refused on the server except comments,
 * so two people never save over each other. A lock past `expires_at` is free for the next person.
 */
export const taskEditLocks = pgTable(
  "task_edit_locks",
  {
    taskId: text("task_id")
      .primaryKey()
      .references(() => tasks.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    acquiredAt: tstz("acquired_at").notNull(),
    expiresAt: tstz("expires_at").notNull(),
  },
  (t) => [index("task_edit_locks_org_idx").on(t.orgId)],
);
