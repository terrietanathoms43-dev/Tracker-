// Shared string unions: the database enums (db/schema.ts), the zod schemas (actions/) and the UI labels
// all read the same lists, so a status can never exist in one place and not another.

export const APP_NAME = "Trackwise";
export const APP_TAGLINE = "Know what your team is doing, and what's next.";

// --- roles --------------------------------------------------------------------

export const ORG_ROLES = ["admin", "leader", "member", "stakeholder"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export const ORG_ROLE_LABELS: Record<OrgRole, string> = {
  admin: "Admin",
  leader: "Leader",
  member: "Member",
  stakeholder: "Stakeholder",
};

/** One line per role, for pickers and invitations. */
export const ORG_ROLE_DESCRIPTIONS: Record<OrgRole, string> = {
  admin: "Everything, plus members and workspace settings",
  leader: "Manages projects and goals, approves work and proposals",
  member: "Works on tasks, updates progress, proposes work",
  stakeholder: "Proposes tasks, follows them, and signs off goals",
};

// --- tasks --------------------------------------------------------------------

/**
 * The one set of task statuses, used everywhere: lists, the board, every form, the reports. Each maps onto the task
 * model (lib/tasks/model.ts, docs/PLAN.md 2026-11-24 log): a task is Open (not started or in progress) or Closed
 * (completed or incomplete). Blocked and Awaiting approval are conditions of open work; Merged is how a sub-task is
 * completed; Rejected and Cancelled close a task without completing it. Deferred was a status from 2026-11-07 to
 * 2026-11-24: it is now a due date moved later (lib/tasks/due-change.ts), never a state.
 */
export const TASK_STATUSES = ["not_started", "in_progress", "awaiting_approval", "blocked", "rejected", "cancelled", "merged", "completed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/**
 * The database's enum, in the order it was made: Postgres cannot drop an enum value, so `deferred` stays there. No
 * task holds it once `npm run db:migrate-task-model` has run (docs/RUNBOOK.md); the app never offers or writes it.
 */
export const TASK_STATUS_DB_VALUES = ["not_started", "in_progress", "awaiting_approval", "blocked", "deferred", "rejected", "cancelled", "merged", "completed"] as const;

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  awaiting_approval: "Awaiting approval",
  blocked: "Blocked",
  rejected: "Rejected",
  cancelled: "Cancelled",
  merged: "Merged",
  completed: "Completed",
};

/** The closed statuses: hidden from lists unless "Show closed" is on, never overdue, never on the board but Completed. */
export const CLOSED_STATUSES: readonly TaskStatus[] = ["completed", "rejected", "cancelled", "merged"];

/**
 * Closed and counted as done (2026-11-24 log): Completed, and Merged, which is how a sub-task that duplicates its
 * parent is completed. Progress, pace and the Activity widget count both.
 */
export const COMPLETED_STATUSES: readonly TaskStatus[] = ["completed", "merged"];

/** Closed without being completed: such a task will never be done, so it is in neither the done nor the total of any progress count. */
export const INCOMPLETE_STATUSES: readonly TaskStatus[] = ["rejected", "cancelled"];

/**
 * Closed with a reason instead of a completion summary (kept in `tasks.rejection_reason`); each can be reopened.
 * Merged (sub-tasks, 2026-11-08 log) is only possible on a task attached to a parent, and names it.
 */
export const CLOSED_WITH_REASON: readonly TaskStatus[] = ["rejected", "cancelled", "merged"];

export const isClosedStatus = (status: TaskStatus): boolean => CLOSED_STATUSES.includes(status);

export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

export const TASK_UPDATE_KINDS = ["progress", "comment"] as const;
export type TaskUpdateKind = (typeof TASK_UPDATE_KINDS)[number];

export const TASK_ACTIVITY_KINDS = [
  "created",
  "edited",
  "status_changed",
  "assigned",
  "handed_over",
  "due_changed",
  "priority_changed",
  "blocked",
  "unblocked",
  "approval_requested",
  "approved",
  "sent_back",
  "rejected",
  "deferred",
  "cancelled",
  "merged",
  "completed",
  "reopened",
  "progress_updated",
  "commented",
  "comment_resolved",
  "comment_reopened",
  "comment_tagged",
  "link_added",
  "link_removed",
  "proposal_signed",
  "proposal_approved",
  "proposal_declined",
  "proposal_resubmitted",
  "proposal_sent",
  "published",
  "attached",
  "detached",
  "grouped",
  "ungrouped",
  // Due-date changes (2026-11-24 log): asked for with a reason, decided by an admin, labelled by what they did.
  // `deferred` (above) is the label of a deadline moved later to a future date; `due_changed` any other change.
  "due_change_requested",
  "due_change_declined",
  "scheduled",
  "brought_forward",
  "due_removed",
] as const;
export type TaskActivityKind = (typeof TASK_ACTIVITY_KINDS)[number];

// --- proposals (docs/PLAN.md, 2026-11-03 log) ------------------------------------

/**
 * A task that needs sign-off before it is live: waiting, approved (live), or declined (back to the proposer). `local`
 * (2026-11-06 log) comes before all of those: a task made where sign-off applies stays its maker's alone, off the
 * main board, until they send it for sign-off (or publish it, once sign-off is switched off there).
 */
export const PROPOSAL_STATUSES = ["pending", "approved", "declined", "local"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  pending: "Waiting for sign-off",
  approved: "Approved",
  declined: "Declined",
  local: "Local",
};

/** What one step of a sign-off chain can say. */
export const APPROVAL_DECISIONS = ["approved", "declined"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

// --- projects and goals ------------------------------------------------------

export const PROJECT_STATUSES = ["active", "completed", "archived"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  active: "Active",
  completed: "Completed",
  archived: "Archived",
};

export const GOAL_STATUSES = ["active", "completed", "paused"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  active: "Active",
  completed: "Completed",
  paused: "Paused",
};

// --- code red (project-level incident mode, 2026-12-01 log) --------------------

/** How a project under code red treats its unflagged tasks: `flexible` only greys them, `strict` also refuses changes to them. */
export const CODE_RED_MODES = ["flexible", "strict"] as const;
export type CodeRedMode = (typeof CODE_RED_MODES)[number];

export const CODE_RED_MODE_LABELS: Record<CodeRedMode, string> = {
  flexible: "Flexible",
  strict: "Strict",
};

// --- notifications -----------------------------------------------------------

export const NOTIFICATION_KINDS = [
  "assigned",
  "handover",
  "approval_requested",
  "approval_decided",
  "blocked",
  "proposal_waiting",
  "proposal_decided",
  "commented",
  "comment_resolved",
  /** Tagged in a comment on a task; the task sits in their Needs attention while the comment is open. */
  "mentioned",
  "goal_achieved",
  /** A completed task is in progress again: a comment on it opened again when the task made from it was reopened (2026-11-11 log). */
  "reopened",
  /** A due-date change waits for an admin (2026-11-24 log), and what the admin decided, told to whoever asked. */
  "due_change_requested",
  "due_change_decided",
  /** A task's status moved (2026-12-11): told to the people on it and its creator, when no more specific notice already reached them. */
  "status_changed",
  /** A progress post that left the status alone (2026-12-11), told to the people on the task and its creator. */
  "progress",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** The preference group each kind follows; a kind without one is always told in the app (and never emailed). */
export const NOTIFICATION_KIND_GROUP: Record<NotificationKind, PreferenceGroup | null> = {
  assigned: "assignment",
  handover: "handover",
  approval_requested: "approval",
  approval_decided: "approval",
  blocked: "blocked",
  proposal_waiting: "proposal",
  proposal_decided: "proposal",
  commented: "comment",
  comment_resolved: "comment",
  mentioned: "comment",
  goal_achieved: null,
  reopened: "status",
  due_change_requested: "approval",
  due_change_decided: "approval",
  status_changed: "status",
  progress: "progress",
};

/** Short labels for the filter on /notifications (the settings matrix spells each group out as a sentence). */
export const NOTIFICATION_GROUP_LABELS: Record<PreferenceGroup | "goal_achieved", string> = {
  assignment: "Assignments",
  handover: "Handovers",
  approval: "Approvals",
  blocked: "Blocked",
  proposal: "Proposals",
  comment: "Comments",
  status: "Status changes",
  progress: "Progress posts",
  goal_achieved: "Goals",
};

// Every notification event belongs to a group, and each group has an in-app and an email switch
// (2026-12-11): `inApp*` gates the bell row (and with it device push and the chime), `email*` the email.
export const PREFERENCE_GROUPS = ["assignment", "handover", "approval", "blocked", "proposal", "comment", "status", "progress"] as const;
export type PreferenceGroup = (typeof PREFERENCE_GROUPS)[number];

export type Preferences = Record<`inApp${Capitalize<PreferenceGroup>}` | `email${Capitalize<PreferenceGroup>}`, boolean>;

export const DEFAULT_PREFERENCES: Preferences = {
  emailAssignment: true,
  emailApproval: true,
  emailHandover: true,
  emailBlocked: true,
  emailProposal: true,
  emailComment: false,
  emailStatus: true,
  emailProgress: false,
  inAppAssignment: true,
  inAppApproval: true,
  inAppHandover: true,
  inAppBlocked: true,
  inAppProposal: true,
  inAppComment: true,
  inAppStatus: true,
  inAppProgress: true,
};

const GROUP_KEYS: Record<PreferenceGroup, { inApp: keyof Preferences; email: keyof Preferences }> = {
  assignment: { inApp: "inAppAssignment", email: "emailAssignment" },
  handover: { inApp: "inAppHandover", email: "emailHandover" },
  approval: { inApp: "inAppApproval", email: "emailApproval" },
  blocked: { inApp: "inAppBlocked", email: "emailBlocked" },
  proposal: { inApp: "inAppProposal", email: "emailProposal" },
  comment: { inApp: "inAppComment", email: "emailComment" },
  status: { inApp: "inAppStatus", email: "emailStatus" },
  progress: { inApp: "inAppProgress", email: "emailProgress" },
};

/** The switch for a group and channel. */
export const preferenceKey = (group: PreferenceGroup, channel: "inApp" | "email"): keyof Preferences => GROUP_KEYS[group][channel];

// --- app-wide values -----------------------------------------------------------

export const DEFAULT_TIMEZONE = "America/Jamaica";

/** Cookie holding the active workspace id (validated against membership on every request). */
export const ORG_COOKIE = "trackwise.org";

/** Cookie holding the person's /home tab order, hidden tabs and landing tab (written client-side). */
export const HOME_TABS_COOKIE = "trackwise.homeTabs";

/** Cookie holding the project every work screen is narrowed to ("" = all projects; written client-side). */
export const PROJECT_SCOPE_COOKIE = "trackwise.project";

/** Cookie holding the sort last picked on /home's List and Board (2026-12-06; written client-side, only when the person picks one). */
export const TASK_SORT_COOKIE = "trackwise.taskSort";

/** Cookie holding which entries a task page's Comments and history card shows (absent = everything; written client-side, 2026-11-30). */
export const HISTORY_FILTER_COOKIE = "trackwise.historyFilter";

/** Session cookie holding the code-red strip tucked to a thin line ("1"; absent = the full alert; written client-side, 2026-12-01). */
export const CODE_RED_COLLAPSED_COOKIE = "trackwise.code-red-collapsed";

export const INVITE_TTL_DAYS = 7;

/** "Recently finished" and the board's Completed column look back this far. */
export const RECENTLY_FINISHED_DAYS = 14;

/** Tasks due within this many days count as "due soon" in attention lists. */
export const DUE_SOON_DAYS = 2;
