// The one place every character cap is defined. The zod schemas in actions/ read from here, and so do the
// client's maxLength attributes and character counters — the two sides cannot drift apart. The server is the
// enforcement point (a client cap is only UX); every value here must match the column sizes the schema can hold.

export const LIMITS = {
  // Tasks
  taskTitle: 200,
  /** Also the add bar's cap: what is typed there is the description, and the title is taken from it (2026-11-11 log). */
  taskDescription: 10_000,
  nextAction: 1_000,
  progressNote: 4_000,
  comment: 4_000,
  chatMessage: 4_000,
  /** An image pasted into a comment, after the browser compresses it (2026-12-14: Raheem's 400 KB rule). */
  attachmentBytes: 400 * 1024,
  /** Images one comment may carry. */
  attachmentsPerComment: 6,
  /** Image refs one task description claims or copies per save (2026-12-15). */
  attachmentsPerTask: 6,
  /** The longest side the browser scales a pasted image down to before compressing it. */
  attachmentEdge: 2_560,
  blockedReason: 500,
  /** Why a task's due date is changing (2026-11-24 log), and the note an admin declines the change with. */
  dueChangeReason: 500,
  blockedBy: 200,
  completionSummary: 2_000,
  /** The note an approver sends a task back with. */
  sendBackNote: 1_000,
  /** The note a proposal is declined with (the proposer reads it). */
  approvalNote: 1_000,
  evidenceLabel: 120,
  /** How many evidence links one update, transition or "Add link" save may carry (2026-11-26). */
  evidenceLinks: 5,
  /** What a group of tasks has in common ("Login revamp"); optional. */
  groupName: 80,
  /** Anything longer is not a link a person would click; http(s) is checked on top of this. */
  url: 2_048,

  // Goals and projects
  goalTitle: 200,
  goalDescription: 4_000,
  successCriteria: 2_000,
  projectName: 200,
  projectDescription: 4_000,
  /** How many people a sign-off chain or a bypass list may name. */
  approvalPeople: 20,

  // Workspace and people
  workspaceName: 80,
  memberName: 80,
  email: 254,
  /** 20 addresses of at most 254 characters, plus their separators. */
  inviteEmails: 5_300,

  // Capture from a meeting (docs/PLAN.md, 2026-11-01 log): a pasted transcript and the draft it becomes.
  /** About an hour of talk; longer meetings are pasted in two parts. */
  transcript: 60_000,
  captureMeetingTitle: 120,
  captureSummary: 1_000,
  /** The quoted words a proposed task or goal rests on. */
  captureEvidence: 400,
  captureTasks: 60,
  captureGoals: 12,

  /** One draft on the Draft tab: a person's running notes in a workspace (2026-11-04 log; a list since 2026-11-11). */
  draft: 60_000,
  draftTitle: 120,
  /** How many drafts one person may keep in one workspace. */
  draftsPerPerson: 200,

  // Transient text (filters and the command palette) — never stored, capped to keep URLs and queries sane.
  search: 100,
} as const;

/** A LIMITS key an admin may tune for their workspace (org_config.limits; Settings → Workspace → Limits). */
export type ConfigurableLimit = "evidenceLinks";

/** Each configurable limit's allowed range: the admin form's min/max and the action's clamp. */
export const LIMIT_BOUNDS: Record<ConfigurableLimit, { min: number; max: number }> = { evidenceLinks: { min: 1, max: 20 } };

/** The value a screen or action enforces: the workspace's override, else the default in LIMITS. */
export const limitOf = (overrides: Partial<Record<ConfigurableLimit, number>> | null | undefined, key: ConfigurableLimit): number => overrides?.[key] ?? LIMITS[key];
