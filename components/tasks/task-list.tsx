"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import { loadMoreTasks } from "@/actions/tasks";
import { cn } from "cn";
import { ChevronDown } from "lucide-react";
import { DividedStack } from "@/components/home/divided-stack";
import { useStatusCatalogs } from "@/components/status-catalog";
import { Button } from "@/components/ui/button";
import { TASK_PRIORITY_LABELS } from "@/lib/constants";
import { catalogOf, statusDef, type StatusCatalogs } from "@/lib/statuses";
import { groupListStatusDef, groupRows, type ListEntry } from "@/lib/tasks/groups";
import { nestSubTasks } from "@/lib/tasks/sub-tasks";
import type { TaskGroupRef, TaskListItem, TaskPage } from "@/lib/tasks/types";
import { toastResult } from "@/lib/toast-result";
import { FOLD_ALL_EVENT, type FoldAllDetail } from "./fold-all";
import { TaskGroupBlock } from "./task-group";
import { TaskRow } from "./task-row";

// Rows of tasks with cursor-based Load more.

// Sections (2026-12-05, every sort since 2026-12-06): on the List tab the rows are split under headings that follow
// the sort, each its own card that folds (and that Collapse all / Expand all fold together):
// - the smart and due sorts, by due date: Overdue, Earlier (closed work that was due before today), Today, Tomorrow,
//   Next 7 days, Later, No due date;
// - priority: Urgent, High, Normal, Low;
// - recently updated, by the day it last changed, and newest, by the day it was made: Today, Yesterday, Older.
// Ungrouped rows already come in that order. A sub-task stays under its parent's heading, and groups have their
// own sections by saved status, with the selected sort retained within each. The cards stack with the Overview's spacing and
// divider (components/home/divided-stack.tsx), and a header folds its rows away and back with the same glide as a
// group or a parent's sub-tasks.
export type ListSections = "due" | "priority" | "updated" | "created";
type Section = { key: string; label: string; urgent?: boolean; groupPosition?: number };

function sectionForGroup(catalogs: StatusCatalogs, group: TaskGroupRef): Section {
  const status = groupListStatusDef(catalogs, group.listStatus);
  if (status) {
    return {
      key: `groups-${encodeURIComponent(JSON.stringify([status.key, status.label, status.kind]))}`,
      label: `Groups · ${status.label}`,
      groupPosition: status.position,
    };
  }
  return group.listStatus
    ? { key: "groups-unavailable", label: "Groups · Unavailable status", groupPosition: Number.MAX_SAFE_INTEGER - 1 }
    : { key: "groups-unset", label: "Groups · No status", groupPosition: Number.MAX_SAFE_INTEGER };
}

const DUE_LABELS = {
  overdue: "Overdue",
  earlier: "Earlier",
  today: "Today",
  tomorrow: "Tomorrow",
  week: "Next 7 days",
  later: "Later",
  none: "No due date",
} as const;

/** `day` (YYYY-MM-DD) plus `n` calendar days. */
function addDays(day: string, n: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}

function dueSection(due: string | null, today: string, closed: boolean): keyof typeof DUE_LABELS {
  if (!due) return "none";
  if (due < today) return closed ? "earlier" : "overdue";
  if (due === today) return "today";
  if (due === addDays(today, 1)) return "tomorrow";
  return due <= addDays(today, 7) ? "week" : "later";
}

/** Today, Yesterday or Older for an instant, by its calendar day in the viewer's timezone. */
function daySection(at: string | undefined, today: string, timeZone: string): Section {
  const day = at ? new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at)) : "";
  if (day >= today) return { key: "today", label: "Today" };
  if (day === addDays(today, -1)) return { key: "yesterday", label: "Yesterday" };
  return { key: "older", label: "Older" };
}

function sectionFor(mode: ListSections, task: TaskListItem, today: string, timeZone: string, closed: boolean): Section {
  switch (mode) {
    case "priority":
      return { key: task.priority, label: TASK_PRIORITY_LABELS[task.priority], urgent: task.priority === "urgent" };
    case "updated":
      return daySection(task.updatedAt, today, timeZone);
    case "created":
      return daySection(task.createdAt, today, timeZone);
    default: {
      const key = dueSection(task.dueDate, today, closed);
      return { key, label: DUE_LABELS[key], urgent: key === "overdue" };
    }
  }
}

/**
 * One section as a card: a header strip (its name, how many tasks of it are on the list, a chevron) that folds
 * the rows below it, then the rows. The whole strip is the fold button, inside the heading.
 */
function SectionCard({ section, count, folded, onToggle, children }: { section: Section; count: number; folded: boolean; onToggle: () => void; children: ReactNode }) {
  const id = `list-section-${section.key}`;
  return (
    <section aria-labelledby={id} className="overflow-hidden rounded-lg border bg-card" data-date-section={section.key} data-group-status-section={section.groupPosition !== undefined ? "" : undefined}>
      <h3 id={id} className={cn("border-b bg-muted/40 transition-[border-color] duration-300", folded && "border-b-transparent")}>
        <button
          type="button"
          aria-expanded={!folded}
          onClick={onToggle}
          title={folded ? "Show these tasks" : "Hide these tasks"}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-4"
          data-date-section-fold
        >
          <span className={cn("text-[12px] font-semibold tracking-wide uppercase", section.urgent ? "text-status-red-fg" : "text-muted-foreground")}>{section.label}</span>
          <span className="rounded-md bg-muted px-1.5 text-[11px] font-medium text-muted-foreground tabular-nums">{count}</span>
          <ChevronDown className={cn("ml-auto size-4 text-muted-foreground transition-transform duration-200", folded && "-rotate-90")} aria-hidden />
        </button>
      </h3>
      {/* The same glide as a group's rows: height to nothing and a fade, 300ms folding and 450ms opening; inert while folded. */}
      <div className={cn("grid transition-[grid-template-rows,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none", folded ? "grid-rows-[0fr] opacity-0 duration-300" : "grid-rows-[1fr] duration-[450ms]")} inert={folded || undefined}>
        <ul className="min-h-0 divide-y overflow-hidden">{children}</ul>
      </div>
    </section>
  );
}

/** Each task once, first place kept: a page brings the rest of its groups forward, and a later page brings them again. */
function unique(items: TaskListItem[]): TaskListItem[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

/**
 * The rows of a list. With `query` (the list's filters as URL params), "Load more" fetches the next page of the
 * same filters. Put it inside a bordered card; it draws only the rows (with `sections` it draws its own cards, one
 * per section: put it in no card). Sub-tasks sit under their parents, and the
 * tasks of one group (docs/PLAN.md, 2026-11-11 log) side by side inside one border (`lib/tasks/groups.ts`). `plain`
 * leaves the group borders and chips out: the task page's Group section is the group, so its rows need neither.
 */
export function TaskList({
  page,
  today,
  query,
  showReason = true,
  readOnly = false,
  plain = false,
  sections,
  timeZone = "UTC",
}: {
  page: TaskPage | { items: TaskListItem[]; nextCursor: null };
  today: string;
  query?: Record<string, string>;
  showReason?: boolean;
  readOnly?: boolean;
  plain?: boolean;
  /** Split the rows under headings that follow the sort (the List tab): due date, priority, or the day updated or made. */
  sections?: ListSections;
  /** The viewer's timezone, for the day sections (updated, newest). */
  timeZone?: string;
}) {
  const catalogs = useStatusCatalogs();
  // Extra pages are keyed to the first page, so new filters (a new first page) start the list over.
  const [more, setMore] = useState<{ key: TaskPage; items: TaskListItem[]; cursor: string | null } | null>(null);
  const [pending, startTransition] = useTransition();
  const extra = more !== null && more.key === page ? more : null;
  const items = extra ? unique([...page.items, ...extra.items]) : page.items;
  const cursor = extra ? extra.cursor : page.nextCursor;
  const entries: ListEntry[] = plain ? nestSubTasks(items).map((row) => ({ type: "row", row })) : groupRows(items);

  // Folding (2026-12-05): a parent's chevron hides the sub-tasks drawn under it, a group's chevron hides its rows. A
  // view choice for this list only, kept while the list is on screen; nothing is saved. Folded rows stay mounted and
  // glide shut (TaskRow `folded`, TaskGroupBlock), so folding and opening animate both ways.
  const [foldedParents, setFoldedParents] = useState<string[]>([]);
  const [foldedGroups, setFoldedGroups] = useState<string[]>([]);
  const [foldedSections, setFoldedSections] = useState<string[]>([]);
  const flip = (keys: string[], key: string) => (keys.includes(key) ? keys.filter((each) => each !== key) : [...keys, key]);
  const nestedUnder = new Set(entries.flatMap((entry) => (entry.type === "row" ? [entry.row] : entry.rows)).flatMap(({ task, nested }) => (nested && task.parent ? [task.parent.id] : [])));
  const hidden = ({ task, nested }: { task: TaskListItem; nested: boolean }) => nested && task.parent !== null && foldedParents.includes(task.parent.id);
  // A filtered group with one visible row still uses its group's section. A nested sub-task follows its parent.
  const sectionOf: Section[] = [];
  const counts = new Map<string, number>();
  if (sections) {
    let previous: Section | null = null;
    for (const entry of entries) {
      const lead = entry.type === "row" ? entry.row : entry.rows[0];
      const group = entry.type === "group" ? entry.group : lead.task.group;
      const section: Section = lead.nested && previous !== null
        ? previous
        : group
          ? sectionForGroup(catalogs, group)
          : sectionFor(sections, lead.task, today, timeZone, statusDef(catalogOf(catalogs, lead.task.project?.id), lead.task.status).closed);
      sectionOf.push(section);
      const tasksHere = entry.type === "row" ? (entry.row.nested ? 0 : 1) : entry.rows.filter((row) => !row.nested).length;
      counts.set(section.key, (counts.get(section.key) ?? 0) + tasksHere);
      previous = section;
    }
  }
  // Collapse all / Expand all from the toolbar (components/tasks/fold-all.ts): every section, group and parent on this
  // list at once. The keys are joined into strings so the listener is only set up again when what is on screen changes.
  const sectionKeys = [...counts.keys()].join(",");
  const groupKeys = entries.flatMap((entry) => (entry.type === "group" ? [entry.group.id] : [])).join(",");
  const parentKeys = [...nestedUnder].join(",");
  useEffect(() => {
    const split = (keys: string) => (keys ? keys.split(",") : []);
    const onFoldAll = (event: Event) => {
      const { folded } = (event as CustomEvent<FoldAllDetail>).detail;
      setFoldedSections(folded ? split(sectionKeys) : []);
      setFoldedGroups(folded ? split(groupKeys) : []);
      setFoldedParents(folded ? split(parentKeys) : []);
    };
    window.addEventListener(FOLD_ALL_EVENT, onFoldAll);
    return () => window.removeEventListener(FOLD_ALL_EVENT, onFoldAll);
  }, [sectionKeys, groupKeys, parentKeys]);
  const foldFor = (task: TaskListItem) => (nestedUnder.has(task.id) ? { folded: foldedParents.includes(task.id), toggle: () => setFoldedParents((keys) => flip(keys, task.id)) } : undefined);

  const rendered = entries.map((entry) =>
    entry.type === "row" ? (
      <TaskRow key={entry.row.task.id} task={entry.row.task} today={today} showReason={showReason} readOnly={readOnly} nested={entry.row.nested} inGroup={plain} subTasksFold={foldFor(entry.row.task)} folded={hidden(entry.row)} />
    ) : (
      <TaskGroupBlock
        key={`group-${entry.group.id}`}
        group={entry.group}
        shown={entry.shown}
        readOnly={readOnly}
        listStatusAction={sections !== undefined}
        fold={{ folded: foldedGroups.includes(entry.group.id), toggle: () => setFoldedGroups((keys) => flip(keys, entry.group.id)) }}
      >
        {entry.rows.map((row) => (
          <TaskRow key={row.task.id} task={row.task} today={today} showReason={showReason} readOnly={readOnly} nested={row.nested} inGroup subTasksFold={foldFor(row.task)} folded={hidden(row)} />
        ))}
      </TaskGroupBlock>
    ),
  );
  // Keep the normal sort sections, then collect groups of the same status into one section.
  type Run = { section: Section; items: ReactNode[] };
  const runs: Run[] = [];
  const groupRuns = new Map<string, Run>();
  if (sections) {
    rendered.forEach((item, index) => {
      const section = sectionOf[index];
      if (!section) return;
      if (section.groupPosition !== undefined) {
        const run = groupRuns.get(section.key);
        if (run) run.items.push(item);
        else groupRuns.set(section.key, { section, items: [item] });
        return;
      }
      const last = runs.at(-1);
      if (last && last.section.key === section.key) last.items.push(item);
      else runs.push({ section, items: [item] });
    });
    runs.push(...[...groupRuns.values()].sort((a, b) =>
      (a.section.groupPosition ?? 0) - (b.section.groupPosition ?? 0) || a.section.label.localeCompare(b.section.label)
    ));
  }

  return (
    <>
      {sections ? (
        <DividedStack>
          {runs.map((run, index) => (
            <SectionCard
              key={`${run.section.key}-${index}`}
              section={run.section}
              count={counts.get(run.section.key) ?? 0}
              folded={foldedSections.includes(run.section.key)}
              onToggle={() => setFoldedSections((keys) => flip(keys, run.section.key))}
            >
              {run.items}
            </SectionCard>
          ))}
        </DividedStack>
      ) : (
        <ul className="divide-y">{rendered}</ul>
      )}
      {cursor && query ? (
        <div className={cn("flex justify-center p-3", sections ? "mt-5 rounded-lg border bg-card" : "border-t")}>
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await loadMoreTasks({ query, cursor });
                if (!result.ok) return void toastResult(result);
                setMore({ key: page, items: [...(extra?.items ?? []), ...result.data.items], cursor: result.data.nextCursor });
              })
            }
          >
            {pending ? "Loading…" : "Load more"}
          </Button>
        </div>
      ) : null}
    </>
  );
}
