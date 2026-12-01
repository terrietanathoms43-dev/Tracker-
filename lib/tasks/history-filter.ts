import { HISTORY_FILTER_COOKIE } from "@/lib/constants";
import { HISTORY_FILTERS, type HistoryFilter } from "@/lib/tasks/types";

// The Comments and history card's choice (Everything · Comments · Updates) is kept per browser in a cookie
// (2026-11-30), so a refresh, or the next task opened, shows what the person last picked. The task page reads it on
// the server and renders that view's first page directly; the switch writes it.

export { HISTORY_FILTER_COOKIE };

const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** The choice a cookie value names; anything else (missing, stale, tampered) is everything. */
export function parseHistoryFilter(value: string | null | undefined): HistoryFilter {
  return (HISTORY_FILTERS as readonly string[]).includes(value ?? "") ? (value as HistoryFilter) : "all";
}

/** The `document.cookie` string that keeps a choice; everything, the default, clears the cookie. */
export function historyFilterCookie(filter: HistoryFilter): string {
  return `${HISTORY_FILTER_COOKIE}=${filter}; path=/; max-age=${filter === "all" ? 0 : COOKIE_MAX_AGE}; samesite=lax`;
}
