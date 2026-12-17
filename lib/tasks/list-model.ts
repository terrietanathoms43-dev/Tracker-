import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import type { TaskListItem } from "./types";
import { TASK_SORTS } from "./filters";

export const LIST_BATCH = 20;
export const LIST_PAGE_SIZE = 100;

// A serializable server-loader request. The rendering component never interprets this policy.
export const taskListQuerySchema = z.object({
  source: z.enum(["list", "project", "goal", "my-work", "scope"]),
  orgId: z.string().min(1).max(64),
  project: z.string().max(64).default(""),
  goal: z.string().max(64).default(""),
  filters: z.record(z.string().max(64), z.string().max(1000)).default({}),
  sort: z.enum(TASK_SORTS).default("status"),
  today: z.iso.date(),
  since: z.iso.date().optional(),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;

export type ListSectionPage = {
  key: string;
  label: string;
  /** Each standalone task or whole group takes one page slot. */
  total: number;
  /** Matching tasks including nested children, excluding context-only rows. */
  taskCount: number;
  items: TaskListItem[];
  offset: number;
  shown: number;
  hasMore: boolean;
};
export type ListSummary = { total: number; completed: number; notCompleted: number; overdue: number; blocked: number; added: number };
export type GroupedTaskPage = { sections: ListSectionPage[]; summary: ListSummary };
export type LoadListSection = (key: string, offset: number) => Promise<ActionResult<ListSectionPage>>;

/** Keep return links local; a shared /task-list link never navigates to an arbitrary origin. */
export function safeListReturn(value: string | undefined): string {
  return value && /^\/(?:home|my-work|projects\/[^/?#]+|goals(?:\/[^/?#]+)?|reports)(?:[?#].*)?$/.test(value) && !value.includes("\\") ? value : "/home?view=list";
}

export function taskListSectionHref(query: TaskListQuery, key: string, returnTo: string, page = 1): string {
  const params = new URLSearchParams({ list: JSON.stringify(query), section: key, returnTo: safeListReturn(returnTo), page: String(page) });
  return `/task-list?${params}`;
}

/** A short numbered pager even when a section has thousands of pages. */
export function listPageNumbers(current: number, total: number): (number | "gap")[] {
  const pages = [...new Set([1, total, current - 1, current, current + 1].filter((n) => n >= 1 && n <= total))].sort((a, b) => a - b);
  return pages.flatMap((page, index) => index > 0 && page - pages[index - 1] > 1 ? ["gap" as const, page] : [page]);
}
