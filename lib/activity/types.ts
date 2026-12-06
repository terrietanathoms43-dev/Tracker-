import type { TaskActivityKind } from "@/lib/constants";

// The activity filter (2026-12-06): the kinds of task activity a person picks for Recent Activity on the Overview,
// its preview and the full history it opens in place. Each type stands for one or more `task_activity.kind`s. The choice is a browser
// preference in the trackwise.activityTypes cookie, written when the person changes it and read by the server, so the
// preview and the full history always show the same selection and a refresh keeps it. Pure: client and server.

export const ACTIVITY_TYPES = [
  { key: "created", label: "New tasks", kinds: ["created"] },
  { key: "comments", label: "Comments", kinds: ["commented"] },
  { key: "approvals", label: "Approvals and sign-offs", kinds: ["approval_requested", "approved", "sent_back", "proposal_sent", "proposal_signed", "proposal_approved", "proposal_declined"] },
  { key: "completed", label: "Completed", kinds: ["completed", "merged"] },
  { key: "blocked", label: "Blocked and unblocked", kinds: ["blocked", "unblocked"] },
  { key: "closed", label: "Rejected and cancelled", kinds: ["rejected", "cancelled"] },
  { key: "reopened", label: "Reopened", kinds: ["reopened"] },
  { key: "dates", label: "Due dates", kinds: ["due_changed", "deferred", "scheduled", "brought_forward", "due_removed"] },
  { key: "progress", label: "Progress updates", kinds: ["progress_updated"] },
  { key: "assigned", label: "Assignments", kinds: ["assigned", "handed_over"] },
  { key: "status", label: "Other status changes", kinds: ["status_changed"] },
] as const satisfies readonly { key: string; label: string; kinds: readonly TaskActivityKind[] }[];

export type ActivityType = (typeof ACTIVITY_TYPES)[number]["key"];

const KEYS: readonly ActivityType[] = ACTIVITY_TYPES.map((type) => type.key);

/** What the feed showed before the filter existed: decisions and problems, not comments, new tasks or edits. */
export const DEFAULT_ACTIVITY_TYPES: readonly ActivityType[] = ["approvals", "completed", "blocked", "closed", "reopened", "dates"];

export const ACTIVITY_TYPES_COOKIE = "trackwise.activityTypes";

/** Every kind any type stands for: the most the feed ever reads. */
export const ALL_FEED_KINDS: readonly TaskActivityKind[] = ACTIVITY_TYPES.flatMap((type) => type.kinds);

/** The cookie's value as types: absent or unreadable is the default; "none" is an empty choice, kept as such. */
export function parseActivityTypes(raw: string | undefined): ActivityType[] {
  if (raw === undefined || raw === "") return [...DEFAULT_ACTIVITY_TYPES];
  if (raw === "none") return [];
  const picked = raw.split(",").filter((key): key is ActivityType => (KEYS as readonly string[]).includes(key));
  return picked.length > 0 ? [...new Set(picked)] : [...DEFAULT_ACTIVITY_TYPES];
}

/** The types as the cookie keeps them, in the list's order. */
export function encodeActivityTypes(types: readonly ActivityType[]): string {
  const ordered = KEYS.filter((key) => types.includes(key));
  return ordered.length === 0 ? "none" : ordered.join(",");
}

/** The activity kinds the chosen types stand for. */
export function kindsFor(types: readonly ActivityType[]): TaskActivityKind[] {
  return ACTIVITY_TYPES.filter((type) => types.includes(type.key)).flatMap((type) => type.kinds);
}

/** The filter's button text: "All activity", "Comments", "4 types", "Nothing". */
export function describeActivityTypes(types: readonly ActivityType[]): string {
  if (types.length === 0) return "Nothing";
  if (types.length === KEYS.length) return "All activity";
  if (types.length === 1) return ACTIVITY_TYPES.find((type) => type.key === types[0])?.label ?? "1 type";
  return `${types.length} types`;
}
