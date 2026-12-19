"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, use, useCallback, useEffect, useId, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { ChevronDown, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/native-select";
import { GroupSaveProvider, useGroupSave } from "./group-save";
import { previewGroupChange } from "@/lib/tasks/group-preview";
import { groupRows } from "@/lib/tasks/groups";
import { nestSubTasks } from "@/lib/tasks/sub-tasks";
import { SORT_LABELS, type TaskSort } from "@/lib/tasks/filters";
import { LIST_BATCH, type GroupedTaskPage, type ListSectionPage, type LoadListSection } from "@/lib/tasks/list-model";
import type { TaskListItem, TaskPage } from "@/lib/tasks/types";
import { toastResult } from "@/lib/toast-result";
import { TaskGroupBlock } from "./task-group";
import { TaskRow } from "./task-row";
import { SelectionProvider } from "./selection";

type Fold = { sequence: number; closed: boolean };
type Extra = { base: ListSectionPage; page: ListSectionPage };
type State = { original: ListSectionPage[]; extras: Record<string, Extra>; setExtra: (extra: Extra) => void; data: GroupedTaskPage; today: string; readOnly: boolean; loadAction?: LoadListSection; links: Record<string, string>; instance: string; fold: Fold; setFold: (closed: boolean) => void };
const Context = createContext<State | null>(null);
const subscribePreferences = (notify: () => void) => {
  window.addEventListener("trackwise:list-preference", notify);
  return () => window.removeEventListener("trackwise:list-preference", notify);
};
const emptyPreference = () => "{}";
function readPreference(key: string): string {
  try { return sessionStorage.getItem(key) ?? "{}"; } catch { return "{}"; }
}

const useList = () => { const state = use(Context); if (!state) throw new Error("TaskList parts must be inside TaskList.Root"); return state; };

export function Root(props: Parameters<typeof ListRoot>[0]) {
  return <GroupSaveProvider><ListRoot {...props} /></GroupSaveProvider>;
}

function ListRoot({ data, today, readOnly = false, canDelete = false, selectable = true, loadAction, links = {}, instance, children }: {
  data: GroupedTaskPage; today: string; readOnly?: boolean; canDelete?: boolean; selectable?: boolean;
  loadAction?: LoadListSection; links?: Record<string, string>; instance: string; children: ReactNode;
}) {
  const [extras, setExtras] = useState<Record<string, Extra>>({});
  const setExtra = useCallback((extra: Extra) => setExtras((current) => ({ ...current, [extra.base.key]: extra })), []);
  const change = useGroupSave()?.change;
  const loaded = data.sections.map((section) => {
    const extra = extras[section.key];
    if (extra?.base !== section) return section;
    const page = extra.page;
    const items = [...new Map([...section.items, ...page.items].map((task) => [task.id, task])).values()];
    return { ...page, offset: section.offset, items, shown: section.shown + page.shown };
  });
  const sections = change ? previewGroupChange(loaded, change) : loaded;
  const [fold, setFoldState] = useState({ sequence: 0, closed: false });
  function setFold(closed: boolean) {
    setFoldState((value) => ({ sequence: value.sequence + 1, closed }));
    try {
      for (const section of data.sections) {
        const key = `trackwise.list:${instance}:${section.key}`;
        sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(readPreference(key)), closed }));
      }
      window.dispatchEvent(new Event("trackwise:list-preference"));
    } catch { /* optional display preferences */ }
  }
  return <Context value={{ original: data.sections, extras, setExtra, data: { ...data, sections }, today, readOnly, loadAction, links, instance, fold, setFold }}>
    <SelectionProvider enabled={selectable && !readOnly} canDelete={canDelete}>{children}</SelectionProvider>
  </Context>;
}

export function Toolbar({ order, showOrder = true, children }: { order: TaskSort; showOrder?: boolean; children?: ReactNode }) {
  const list = useList();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  return <div className="mb-3 flex flex-wrap items-center gap-2" data-print-hide>
    {showOrder ? <label className="flex items-center gap-2 text-[13px] text-muted-foreground">Group by
      <NativeSelect value={order === "smart" ? "due" : order} onChange={(event) => { const params = new URLSearchParams(search); params.set("sort", event.target.value); router.replace(`${pathname}?${params}`, { scroll: false }); }}>
        {Object.entries(SORT_LABELS).filter(([key]) => key !== "smart").map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </NativeSelect>
    </label> : null}
    <Button variant="ghost" size="sm" onClick={() => list.setFold(true)}><ChevronsDownUp aria-hidden />Collapse all</Button>
    <Button variant="ghost" size="sm" onClick={() => list.setFold(false)}><ChevronsUpDown aria-hidden />Expand all</Button>
    {children && <div className="ml-auto">{children}</div>}
  </div>;
}

/** A compact card when collapsed; the project-page heading above the rows when expanded. */
export function Section({ title, total, children, footer, description, folded: controlled, onToggle }: {
  title: string; total: number; children: ReactNode; footer?: ReactNode; description?: ReactNode; folded?: boolean; onToggle?: () => void;
}) {
  const id = useId();
  const [localFolded, setLocalFolded] = useState(false);
  const folded = controlled ?? localFolded;
  return <section aria-labelledby={`${id}-heading`} className="min-w-0" data-task-list-section data-collapsed={folded || undefined}>
    <div className={cn("flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1", !folded && "mb-2 px-0.5")}>
      <h2 id={`${id}-heading`} className={cn("min-w-0 text-base font-semibold", folded && "w-full")}>
        <button type="button" aria-expanded={!folded} aria-controls={`${id}-body`} onClick={onToggle ?? (() => setLocalFolded((value) => !value))} className={cn(
          "flex items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-ring",
          folded ? "min-h-10 w-full rounded-lg border bg-card px-3 py-2 text-[13px] font-medium transition-colors hover:bg-accent/50 sm:px-4" : "rounded-md",
        )}>
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", folded && "order-last ml-auto -rotate-90")} aria-hidden />
          <span className="min-w-0 break-words">{title}</span><span className="shrink-0 text-[13px] font-normal text-muted-foreground tabular-nums" aria-label={`${total} tasks`}>{total}</span>
        </button>
      </h2>
      {description && !folded ? <div className="text-[13px] text-muted-foreground">{description}</div> : null}
    </div>
    <div id={`${id}-body`} hidden={folded} className="overflow-hidden rounded-lg border bg-card">{children}{footer}</div>
  </section>;
}

export function Group({ section }: { section: ListSectionPage }) {
  const list = useList();
  const storageKey = `trackwise.list:${list.instance}:${section.key}`;
  const preference = useSyncExternalStore(subscribePreferences, () => readPreference(storageKey), emptyPreference);
  let saved: { closed?: boolean; more?: boolean } = {};
  try { saved = JSON.parse(preference); } catch { /* old preference */ }
  const [manualFold, setManualFold] = useState<{ sequence: number; closed: boolean } | null>(null);
  const closed = manualFold?.sequence === list.fold.sequence ? manualFold.closed : list.fold.sequence ? list.fold.closed : Boolean(saved.closed);
  const [pending, startTransition] = useTransition();
  const base = list.original.find((s) => s.key === section.key) ?? section;
  const { setExtra } = list;
  const currentExtra = list.extras[section.key]?.base === base;
  const { items, total, shown, hasMore } = section;
  const saving = Boolean(useGroupSave()?.change);
  // Only display preferences are stored. A refreshed page re-fetches an expanded batch.
  useEffect(() => {
    if (saving || !saved.more || !base.hasMore || !list.loadAction || currentExtra) return;
    let cancelled = false;
    startTransition(async () => {
      try {
        const result = await list.loadAction!(base.key, base.offset + base.shown);
        if (!cancelled && result.ok) setExtra({ base, page: result.data });
      } catch { /* The explicit Load more control remains available to retry. */ }
    });
    return () => { cancelled = true; };
  }, [saved.more, base, list.loadAction, currentExtra, saving, setExtra]);

  function remember(nextClosed: boolean, more = currentExtra) {
    try { sessionStorage.setItem(storageKey, JSON.stringify({ closed: nextClosed, more })); window.dispatchEvent(new Event("trackwise:list-preference")); } catch { /* optional */ }
  }
  return <Section title={section.label} total={section.taskCount} folded={closed} onToggle={() => { remember(!closed); setManualFold({ sequence: list.fold.sequence, closed: !closed }); }} footer={
    <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-[13px] text-muted-foreground" aria-live="polite">
      <span>Showing {Math.min(shown, total)} of {total}{items.some((item) => item.group) ? " list items · groups stay together" : section.taskCount !== section.total ? " top-level tasks · sub-tasks nested" : " tasks"}</span>
      {hasMore && !currentExtra && list.loadAction ? <Button variant="ghost" size="sm" disabled={pending || saving} onClick={() => startTransition(async () => {
        try {
          const result = await list.loadAction!(base.key, base.offset + base.shown);
          if (!result.ok) return void toastResult(result);
          setExtra({ base, page: result.data }); remember(closed, true);
        } catch { toast.error("Couldn't load more tasks. Please try again."); }
      })}>{pending ? "Loading…" : `Load ${Math.min(LIST_BATCH, total - shown)} more`}</Button> : hasMore && list.links[section.key] ? <Link href={list.links[section.key]} className="rounded-md px-2 py-1 font-medium text-link hover:underline">View all {total}</Link> : null}
    </div>
  }><Rows page={{ items, nextCursor: null }} today={list.today} readOnly={list.readOnly} fold={list.fold} /></Section>;
}

export function Groups({ exclude = [], only }: { exclude?: string[]; only?: string[] }) {
  const list = useList();
  return <div className="grid gap-5">{list.data.sections.filter((section) => !exclude.includes(section.key) && (!only || only.includes(section.key))).map((section) => <Group key={section.key} section={section} />)}</div>;
}

/** Shared by embedded lists, previews, and the full section page. */
export function Rows({ page, today, showReason = true, readOnly = false, plain = false, fold, compact, renderAction }: {
  page: TaskPage | { items: TaskListItem[]; nextCursor: null }; today: string; showReason?: boolean; readOnly?: boolean; plain?: boolean;
  compact?: boolean; renderAction?: (task: TaskListItem) => ReactNode;
  fold?: Fold; query?: Record<string, string>; sections?: string; timeZone?: string;
}) {
  const list = use(Context);
  const change = useGroupSave()?.change;
  // A numbered page displays a single section, so preview its membership in place.
  const items = !list && change && change.kind !== "status" ? previewGroupChange([{
    key: "page", label: "", offset: 0, items: page.items, shown: page.items.length,
    total: page.items.length, taskCount: page.items.length, hasMore: false,
  }], change)[0]?.items ?? page.items : page.items;
  const entries = plain ? nestSubTasks(page.items).map((row) => ({ type: "row" as const, row })) : groupRows(items, true, true);
  const [foldState, setFoldState] = useState<{ sequence: number; keys: string[] }>({ sequence: 0, keys: [] });
  const signal = fold ?? list?.fold;
  const all = entries.flatMap((entry) => entry.type === "row" ? [entry.row] : entry.rows);
  const parentKeys = [...new Set(all.flatMap(({ task, nested }) => nested && task.parent ? [task.parent.id] : []))];
  const keys = [...parentKeys, ...entries.flatMap((entry) => entry.type === "group" ? [entry.group.id] : [])].join(",");
  const folded = foldState.sequence === (signal?.sequence ?? 0) ? foldState.keys : signal?.closed ? keys.split(",") : [];
  const toggle = (key: string) => setFoldState({ sequence: signal?.sequence ?? 0, keys: folded.includes(key) ? folded.filter((id) => id !== key) : [...folded, key] });
  const row = ({ task, nested }: { task: TaskListItem; nested: boolean }, inGroup = plain) => <TaskRow key={task.id} task={task} today={today} showReason={showReason} readOnly={readOnly} nested={nested} inGroup={inGroup}
    compact={compact} trailing={renderAction?.(task)}
    folded={nested && task.parent !== null && folded.includes(task.parent.id)} subTasksFold={parentKeys.includes(task.id) ? { folded: folded.includes(task.id), toggle: () => toggle(task.id) } : undefined} />;
  return <ul className="divide-y">{entries.map((entry) => entry.type === "row" ? row(entry.row) : <TaskGroupBlock key={entry.group.id} group={entry.group} shown={entry.shown} readOnly={readOnly} fold={{ folded: folded.includes(entry.group.id), toggle: () => toggle(entry.group.id) }}>{entry.rows.map((item) => row(item, true))}</TaskGroupBlock>)}</ul>;
}
