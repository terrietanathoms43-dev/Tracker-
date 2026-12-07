import { DUE_SOON_DAYS, type TaskPriority } from "@/lib/constants";
import { statusDefFor, type StatusCatalogs } from "@/lib/statuses";
import { calendarDaysBetween } from "@/lib/time";
import { isCodeRedLive } from "./code-red";
import type { TaskListItem } from "./types";

// My Work grouping (docs/PLAN.md §5) as a pure function, so it is unit-tested without a database.
// A task appears in exactly one group. Precedence: Local (mine alone, not sent yet: 2026-11-06 log) → Code red
// (flagged critical in a project under code red: 2026-12-01 log) → Needs attention (I must act now) → Waiting on
// others (someone else must act) → Continue working → Recently finished.

export type MyWorkRow = {
  item: TaskListItem;
  approverId: string | null;
  /** Assigned to the viewer. */
  mine: boolean;
  sortRank: number;
  completedAt: Date | null;
  /** In progress because an approver sent it back (its latest status event). */
  sentBack: boolean;
};

export type MyWorkGroups = {
  /** The viewer's local tasks: off the main board until they send them for sign-off or publish them. */
  local: TaskListItem[];
  /** Flagged critical in a project under code red (2026-12-01 log): the work that moves while the alert is on. */
  codeRed: TaskListItem[];
  attention: TaskListItem[];
  continueWorking: TaskListItem[];
  waiting: TaskListItem[];
  finished: TaskListItem[];
};

/** The reason chips Needs attention can show, most pressing first. */
export const ATTENTION_REASONS = ["Your approval", "Declined", "Sent back", "Blocked", "Overdue", "Due soon"] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];

const PRIORITY_RANK: Record<TaskPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

function daysUntilDue(item: TaskListItem, today: string): number | null {
  return item.dueDate ? calendarDaysBetween(today, item.dueDate) : null;
}

/** The "smart" order: overdue → due soonest → urgent first → manual rank → most recently updated. */
export function smartCompare(today: string) {
  return (a: MyWorkRow, b: MyWorkRow): number => {
    const dueA = daysUntilDue(a.item, today);
    const dueB = daysUntilDue(b.item, today);
    const overdueA = dueA !== null && dueA < 0 ? 0 : 1;
    const overdueB = dueB !== null && dueB < 0 ? 0 : 1;
    if (overdueA !== overdueB) return overdueA - overdueB;
    if ((dueA ?? Infinity) !== (dueB ?? Infinity)) return (dueA ?? Infinity) - (dueB ?? Infinity);
    if (PRIORITY_RANK[a.item.priority] !== PRIORITY_RANK[b.item.priority]) return PRIORITY_RANK[a.item.priority] - PRIORITY_RANK[b.item.priority];
    if (a.sortRank !== b.sortRank) return b.sortRank - a.sortRank;
    return b.item.updatedAt.localeCompare(a.item.updatedAt);
  };
}

/** Why a task needs the viewer now, or null when it doesn't. */
export function attentionReason(row: MyWorkRow, viewerId: string, today: string, catalogs: StatusCatalogs): AttentionReason | null {
  const { item } = row;
  const status = statusDefFor(catalogs, { projectId: item.project?.id, status: item.status });
  if (item.proposal === "local") return null;
  if (status.kind === "awaiting_approval" && row.approverId === viewerId) return "Your approval";
  if (!row.mine || status.closed) return null;
  // A proposal of mine that was declined is mine to change and send again; one still waiting is on its signers.
  if (item.proposal === "declined") return "Declined";
  if (item.proposal === "pending") return null;
  if (row.sentBack) return "Sent back";
  // My own task waiting for someone else's approval is theirs to act on, whatever its date.
  if (status.kind === "awaiting_approval") return null;
  const days = daysUntilDue(item, today);
  // Blocked work with a far-off (or no) date waits on others; blocked work that is due now is still mine to chase.
  if (status.kind === "blocked") return days !== null && days <= DUE_SOON_DAYS ? "Blocked" : null;
  if (days !== null && days < 0) return "Overdue";
  if (days !== null && days <= DUE_SOON_DAYS) return "Due soon";
  return null;
}

/** Sorts the viewer's tasks into the four My Work groups; attention items carry their reason chip. */
export function groupMyWork(rows: MyWorkRow[], viewerId: string, today: string, catalogs: StatusCatalogs): MyWorkGroups {
  const sorted = [...rows].sort(smartCompare(today));
  const groups: MyWorkGroups = { local: [], codeRed: [], attention: [], continueWorking: [], waiting: [], finished: [] };
  const finished: MyWorkRow[] = [];
  for (const row of sorted) {
    const { mine } = row;
    const status = statusDefFor(catalogs, { projectId: row.item.project?.id, status: row.item.status });
    const reason = attentionReason(row, viewerId, today, catalogs);
    // A local task is the viewer's whoever it is assigned to: only its maker ever sees it.
    if (row.item.proposal === "local") groups.local.push(row.item);
    // The critical work in a project under code red leads everything else it could have fallen under.
    else if (isCodeRedLive(row.item) && !status.closed) groups.codeRed.push(row.item);
    else if (reason !== null) groups.attention.push({ ...row.item, reason });
    else if (mine && row.item.proposal === "pending") groups.waiting.push(row.item);
    else if (mine && (status.kind === "awaiting_approval" || status.kind === "blocked")) groups.waiting.push(row.item);
    else if (mine && !status.closed) groups.continueWorking.push(row.item);
    else if (mine && status.kind === "completed") finished.push(row);
  }
  groups.finished = finished.sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0)).map((row) => row.item);
  return groups;
}

/** "Pick up where you left off": what the viewer can act on, in order (Code red, then Needs attention, then Continue working). */
export function resumeOrder(groups: MyWorkGroups): TaskListItem[] {
  return [...groups.codeRed, ...groups.attention, ...groups.continueWorking];
}
