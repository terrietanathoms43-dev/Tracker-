"use client";

import { useState, useTransition } from "react";
import { changeStatus } from "@/actions/tasks";
import { useStatusCatalogs } from "@/components/status-catalog";
import { ChevronDown, ChevronsLeft, Group } from "lucide-react";
import { cn } from "cn";
import { Kanban, KanbanBoard, KanbanColumn, KanbanColumnContent, KanbanOverlay, type KanbanMoveEvent } from "@/components/kanban";
import { StatusIcon } from "@/components/status-badge";
import { RECENTLY_FINISHED_DAYS } from "@/lib/constants";
import { catalogOf, keyOfKind, statusDef, type StatusKind, type TaskStatusDef } from "@/lib/statuses";
import { boardStatuses, type BoardColumns } from "@/lib/tasks/board";
import { describeGroupCount, groupLabel, groupRuns } from "@/lib/tasks/groups";
import type { TaskGroupRef, TaskListItem } from "@/lib/tasks/types";
import { needsInput } from "@/lib/tasks/transitions";
import { toastResult } from "@/lib/toast-result";
import { useTaskActions } from "./task-actions";
import { TaskCard } from "./task-cards";

// The board (`/tasks?view=board`): five status columns of draggable cards (docs/PLAN.md §5). Dropping a
// card on another column is the card menu's Change status: statuses that need a reason or an approver
// open the transition dialog instead of applying, the rest move straight away and the action's refresh()
// re-renders the board. Order inside a column isn't persisted — the list's sort still owns it — so a card
// dropped back in its own column snaps back. On a phone the columns scroll sideways and snap one at a
// time; dragging is a pointer gesture (touch scroll wins, long-press still opens the action sheet). The tasks of
// one group (2026-11-11 log) stand together in a column, inside one border; a card alone in its column names its
// group on the card instead. Each column shows its first BOARD_PREVIEW cards (a group is never split) until the
// button under the board opens every column in full; it folds them back the same way. An empty column folds to a
// slim strip at the side (its name running upward, its count), so the columns with work get the width; clicking the
// strip opens it, and an opened empty column has a button to fold it again. A strip is still a drop target: a card
// dropped on it lands in that status and the column opens with it (2026-12-05 board rework).
const BOARD_PREVIEW = 3;

type Run = { group: TaskGroupRef | null; items: TaskListItem[] };

/** The runs a folded column shows: whole runs until BOARD_PREVIEW cards are in, and the ones it holds back. */
function splitRuns(runs: Run[]): { shown: Run[]; rest: Run[]; hidden: number } {
   let cards = 0;
   let index = 0;
   while (index < runs.length && cards < BOARD_PREVIEW) cards += runs[index++].items.length;
   const rest = runs.slice(index);
   return { shown: runs.slice(0, index), rest, hidden: rest.reduce((sum, run) => sum + run.items.length, 0) };
}

export function TaskBoard({
   columns,
   today,
   statuses,
}: {
   columns: BoardColumns;
   today: string;
   statuses?: TaskStatusDef[];
}) {
   const catalogs = useStatusCatalogs();
   const catalog = catalogs.default;
   const offered = statuses ?? boardStatuses(catalog);
   const [live, setLive] = useState<BoardColumns>(columns);
   const [server, setServer] = useState(columns);
   const { openTransition } = useTaskActions();
   const [, startTransition] = useTransition();
   const [expanded, setExpanded] = useState(false);
   const [opened, setOpened] = useState<string[]>([]);

   // The action's refresh() re-renders the page with the server's columns — take them as the truth.
   if (server !== columns) {
      setServer(columns);
      setLive(columns);
   }
   const shown = offered.filter((status) => !status.archived || (columns[status.key]?.length ?? 0) > 0);
   // Folded only while empty both on screen and on the server: a column whose last card is being dragged out stays
   // open under the pointer until the refresh, and a card dragged onto a strip opens it at once.
   const isFolded = (key: string) => (live[key]?.length ?? 0) === 0 && (columns[key]?.length ?? 0) === 0 && !opened.includes(key);
   const held = shown.reduce((sum, status) => sum + splitRuns(groupRuns(live[status.key] ?? [])).hidden, 0);

   function move({ activeContainer, activeIndex, overContainer, overIndex }: KanbanMoveEvent) {
      if (activeContainer === overContainer) return;
      const task = live[activeContainer]?.[activeIndex];
      if (task === undefined) return;
      const toKey = overContainer;
      // Kind columns (All-projects board): the drop lands on the kind's bearer in the card's own project.
      const targetKey = toKey.startsWith("kind:") ? keyOfKind(catalogOf(catalogs, task.project?.id), toKey.slice(5) as StatusKind) : toKey;
      if (targetKey === undefined) return;
      const to = statusDef(catalogOf(catalogs, task.project?.id), targetKey);
      if (to.archived) return;
      if (needsInput(to)) {
         // The card stays put; the dialog collects what the status needs and saves through the same action.
         openTransition(task.id, targetKey);
         return;
      }
      const from = live[activeContainer].filter((_, index) => index !== activeIndex);
      const into = [...(live[toKey] ?? [])];
      into.splice(Math.min(overIndex, into.length), 0, task);
      setLive({ ...live, [activeContainer]: from, [toKey]: into });
      startTransition(async () => {
         const result = await changeStatus({ taskId: task.id, status: targetKey });
         if (!toastResult(result)) setLive(columns);
      });
   }

   return (
      <div className="-mx-4 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6 lg:mx-0 lg:overflow-visible lg:px-0">
         <Kanban value={live} onValueChange={(next) => setLive(next as BoardColumns)} getItemValue={(task) => task.id} onMove={move}>
            <KanbanBoard
               className="flex snap-x snap-mandatory gap-3 lg:grid lg:snap-none"
               style={{ gridTemplateColumns: shown.map((status) => (isFolded(status.key) ? "2.75rem" : "minmax(0, 24rem)")).join(" ") }}
            >
               {shown.map((status) => {
                  const items = live[status.key];
                  const runs = splitRuns(groupRuns(items));
                  const renderRun = (run: Run) =>
                     run.group !== null && run.items.length > 1 ? (
                        <div key={`group-${run.group.id}-${run.items[0].id}`} className="flex flex-col gap-2 rounded-xl border-2 border-primary/35 bg-primary/[0.04] p-1.5" data-task-group={run.group.id}>
                           {/* A column is narrow: the name gets two lines of its own, the count sits under it. */}
                           <div className="px-1 text-[12px] leading-snug text-muted-foreground">
                              <p className="flex items-start gap-1.5">
                                 <Group className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden />
                                 <span className="line-clamp-2 font-medium break-words text-foreground">{groupLabel(run.group)}</span>
                              </p>
                              <p className="pl-[18px] tabular-nums">{describeGroupCount(run.items.length, run.group.size)}</p>
                           </div>
                           {run.items.map((task) => (
                              <TaskCard key={task.id} task={task} today={today} inGroup />
                           ))}
                        </div>
                     ) : (
                        run.items.map((task) => <TaskCard key={task.id} task={task} today={today} />)
                     );
                  if (isFolded(status.key)) {
                     return (
                        <KanbanColumn
                           key={status.key}
                           value={status.key}
                           role="region"
                           aria-labelledby={`column-${status.key}`}
                           className="w-11 shrink-0 snap-start rounded-lg bg-muted/50 transition-all data-[drop-target=true]:ring-2 data-[drop-target=true]:ring-ring/40 data-[over=true]:bg-ring/10 data-[over=true]:ring-ring"
                           data-folded-column
                        >
                           <button
                              type="button"
                              onClick={() => setOpened((keys) => [...keys, status.key])}
                              aria-label={`Open the ${status.label} column (no tasks)`}
                              className="flex h-full min-h-44 w-full flex-col items-center gap-2.5 rounded-lg py-3 text-muted-foreground transition-colors outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                           >
                              <StatusIcon status={status} />
                              <span id={`column-${status.key}`} className="text-sm font-semibold whitespace-nowrap [writing-mode:vertical-rl]">
                                 {status.label} · 0
                              </span>
                           </button>
                        </KanbanColumn>
                     );
                  }
                  return (
                     <KanbanColumn
                        key={status.key}
                        value={status.key}
                        role="region"
                        aria-labelledby={`column-${status.key}`}
                        className="w-[80vw] max-w-72 shrink-0 snap-start rounded-lg bg-muted/50 p-2 transition-all data-[drop-target=true]:ring-2 data-[drop-target=true]:ring-ring/40 data-[over=true]:bg-ring/10 data-[over=true]:ring-ring lg:w-auto lg:max-w-none"
                     >
                        {/* One line, whatever the width: the name truncates, the count is a pill beside it. */}
                        <div className="flex h-8 items-center gap-2 px-1 pb-1.5">
                           <StatusIcon status={status} />
                           <h2 id={`column-${status.key}`} className="min-w-0 truncate text-sm font-semibold" title={status.label}>
                              {status.label}
                           </h2>
                           <span className="shrink-0 rounded-md bg-muted px-1.5 text-[12px] text-muted-foreground tabular-nums" aria-label={`${items.length} tasks`}>
                              {items.length}
                           </span>
                           {status.archived ? <span className="ml-auto shrink-0 text-[12px] text-muted-foreground">Archived</span> : null}
                           {items.length === 0 ? (
                              <button
                                 type="button"
                                 onClick={() => setOpened((keys) => keys.filter((key) => key !== status.key))}
                                 aria-label={`Fold the ${status.label} column`}
                                 className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", !status.archived && "ml-auto")}
                              >
                                 <ChevronsLeft className="size-4" aria-hidden />
                              </button>
                           ) : null}
                        </div>
                        {items.length === 0 ? (
                           <p className="rounded-lg border border-dashed px-3 py-4 text-center text-[13px] text-muted-foreground">
                              {status.kind === "completed"
                                 ? `Nothing completed in the last ${RECENTLY_FINISHED_DAYS} days.`
                                 : "Nothing here."}
                           </p>
                        ) : (
                           <KanbanColumnContent value={status.key}>
                              {runs.shown.map(renderRun)}
                              {expanded && runs.rest.length > 0 ? (
                                 <div className="flex flex-col gap-2 animate-home-tab-in motion-reduce:animate-none">{runs.rest.map(renderRun)}</div>
                              ) : null}
                              {!expanded && runs.hidden > 0 ? (
                                 <p className="px-1 pt-0.5 text-[12px] text-muted-foreground tabular-nums">+{runs.hidden} more</p>
                              ) : null}
                           </KanbanColumnContent>
                        )}
                     </KanbanColumn>
                  );
               })}
            </KanbanBoard>
            {held > 0 || expanded ? (
               <button
                  type="button"
                  onClick={() => setExpanded((open) => !open)}
                  aria-expanded={expanded}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border bg-muted/30 py-2 text-[13px] text-muted-foreground transition-colors outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:sticky max-lg:left-0"
               >
                  <ChevronDown className={cn("size-4 transition-transform duration-300", expanded && "rotate-180")} aria-hidden />
                  {expanded ? "Show less" : `Show all (${held} more)`}
               </button>
            ) : null}
            <KanbanOverlay>
               {({ value }) => {
                  const task = Object.values(live)
                     .flat()
                     .find((item) => item.id === value);
                  return task ? <TaskCard task={task} today={today} overlay /> : null;
               }}
            </KanbanOverlay>
         </Kanban>
      </div>
   );
}
