"use client";

import { statusDef } from "@/lib/statuses";
import { useStatusCatalog } from "@/components/status-catalog";

import { cn } from "cn";
import { ClipboardCheck, CornerDownRight, GitMerge, Group } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { KanbanItem, KanbanItemHandle } from "@/components/kanban";
import { useHiddenTaskIds } from "@/components/tasks/pending-delete";
import { PriorityGlyph } from "@/components/priority-glyph";
import { TASK_PRIORITY_LABELS } from "@/lib/constants";
import { groupLabel } from "@/lib/tasks/groups";
import { describeSubTasks } from "@/lib/tasks/sub-tasks";
import type { TaskListItem } from "@/lib/tasks/types";
import { AssigneeStack } from "./assignee-stack";
import { CloserChip } from "./closer-chip";
import { DueLabel } from "./due-label";
import { TaskActionSheet, TaskMenu } from "./task-menu";
import { useLongPress } from "./use-long-press";

// A compact task card for a board column: title, next action, due, priority and assignee, with a "⋯"
// menu and the long-press action sheet. The whole card is the drag handle — 10px of movement starts a
// drag, less stays a click — so the stretched title link still opens the task. A card in a group (2026-11-11 log)
// names it, unless the column has already drawn the group's border round it (`inGroup`). Since 2026-12-05 the card
// reads top to bottom: title (two lines), next action, chips (part of, group, sub-tasks), then the due date as a pill,
// urgent or high priority named, and the people, all inside the card.

/** A small grey pill: the card's chips and its priority. */
const CHIP = "inline-flex h-[22px] max-w-full min-w-0 items-center gap-1 rounded-md bg-muted px-1.5 text-[12px] text-muted-foreground";
export function TaskCard({
   task,
   today,
   readOnly = false,
   overlay = false,
   inGroup = false,
}: {
   task: TaskListItem;
   today: string;
   readOnly?: boolean;
   overlay?: boolean;
   inGroup?: boolean;
}) {
   const statuses = useStatusCatalog(task.project?.id);
   const [sheetOpen, setSheetOpen] = useState(false);
   const { handlers, swallowClick } = useLongPress(() => setSheetOpen(true));
   // A card deleted with Undo still waiting (components/tasks/pending-delete.ts) leaves the column at once.
   if (useHiddenTaskIds().has(task.id) && !overlay) return null;
   return (
      <KanbanItem value={task.id} disabled={readOnly}>
         <KanbanItemHandle
            cursor={!overlay}
            className={cn(
               "group relative block rounded-lg border bg-card p-3 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
               overlay ? "rotate-1 shadow-lg ring-2 ring-ring/30" : "hover:bg-accent/60",
            )}
         >
            <div {...(overlay ? {} : handlers)}>
               <div className="flex items-start gap-2">
                  <Link
                     href={`/tasks/${task.id}`}
                     prefetch={false}
                     data-task-link
                     onClick={swallowClick}
                     className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug font-medium outline-none after:absolute after:inset-0 after:rounded-lg after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring"
                  >
                     {task.title}
                  </Link>
                  {readOnly || overlay ? null : <TaskMenu task={task} className="-mt-1 -mr-1 size-6" />}
               </div>
               {task.proposal === "pending" || task.proposal === "declined" ? (
                  <span className={cn("mt-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium", task.proposal === "pending" ? "bg-status-amber-bg text-status-amber-fg" : "bg-status-red-bg text-status-red-fg")}>
                     <ClipboardCheck className="size-3" aria-hidden />
                     {task.proposal === "pending" ? "Waiting for sign-off" : "Declined"}
                  </span>
               ) : null}
               {task.goalCloser && task.goal ? <CloserChip goal={task.goal} variant="card" className="mt-1" /> : null}
               {task.nextAction ? <p className="mt-1 line-clamp-1 text-[13px] text-muted-foreground">{task.nextAction}</p> : null}
               {task.parent !== null || (task.group !== null && !inGroup) || task.subTasks > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                     {task.parent !== null ? (
                        <span className={CHIP} data-part-of-chip>
                           <CornerDownRight className="size-3 shrink-0" aria-hidden />
                           <span className="truncate">Part of {task.parent.title}</span>
                        </span>
                     ) : null}
                     {task.group !== null && !inGroup ? (
                        <span className={CHIP} data-group-chip={task.group.id}>
                           <Group className="size-3 shrink-0 text-primary" aria-hidden />
                           <span className="truncate">
                              {groupLabel(task.group)} · {task.group.size}
                           </span>
                        </span>
                     ) : null}
                     {task.subTasks > 0 ? (
                        <span className={CHIP} data-sub-tasks-chip>
                           <GitMerge className="size-3 shrink-0" aria-hidden />
                           {describeSubTasks(task.subTasks)}
                        </span>
                     ) : null}
                  </div>
               ) : null}
               {/* The bottom row wraps rather than overflowing: in a narrow column the people drop under the date and
                   stay inside the card. */}
               <div className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-2">
                  <DueLabel due={task.dueDate} today={today} status={statusDef(statuses, task.status)} pill />
                  {task.priority === "urgent" || task.priority === "high" ? (
                     <span className={cn(CHIP, "relative")}>
                        <PriorityGlyph priority={task.priority} className="-ml-0.5 size-3.5" />
                        <span aria-hidden>{TASK_PRIORITY_LABELS[task.priority]}</span>
                     </span>
                  ) : (
                     <PriorityGlyph priority={task.priority} className="relative" />
                  )}
                  <AssigneeStack assignees={task.assignees} className="relative ml-auto" />
               </div>
               {overlay ? null : <TaskActionSheet task={task} open={sheetOpen} onOpenChange={setSheetOpen} readOnly={readOnly} />}
            </div>
         </KanbanItemHandle>
      </KanbanItem>
   );
}
