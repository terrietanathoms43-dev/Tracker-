"use client";

import { cn } from "cn";
import { ChevronDown, ChevronRight, ChevronUp, ClipboardCheck, CornerDownRight, GitMerge, Lock, MessageSquareText, Repeat, Siren, Trash2, XCircle } from "lucide-react";
import { use, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { TaskLink, TaskPanelHref, useOpenTask } from "./task-link";
import { PriorityGlyph } from "@/components/priority-glyph";
import { StatusIcon } from "@/components/status-badge";
import { Checkbox } from "@/components/ui/checkbox";
import { useStatusCatalog } from "@/components/status-catalog";
import { PROPOSAL_STATUS_LABELS } from "@/lib/constants";
import { endedWithoutCompletion, statusDef } from "@/lib/statuses";
import { describeAssignees } from "@/lib/tasks/assignees";
import { taskLabel } from "@/lib/tasks/closer";
import { codeRedDimmed } from "@/lib/tasks/code-red";
import { groupLabel } from "@/lib/tasks/groups";
import { describeSubTasks } from "@/lib/tasks/sub-tasks";
import type { TaskListItem } from "@/lib/tasks/types";
import { formatTime } from "@/lib/recurrence";
import { AssigneeStack } from "./assignee-stack";
import { CloserChip } from "./closer-chip";
import { useTaskActions } from "./task-actions";
import { DueLabel } from "./due-label";
import { ReasonChip } from "./reason-chip";
import { useTaskSelection } from "./selection";
import { SendLocalButton } from "./send-local";
import { useGroupSave } from "./group-save";
import { GroupChip } from "./task-group";
import { deleteWording, useHiddenTaskIds } from "./pending-delete";
import { DeleteDialog, TaskActionSheet, TaskMenu } from "./task-menu";
import { useLongPress } from "./use-long-press";

// One dense task row that opens up in place (docs/PLAN.md, 2026-11-03 log): the title is the link to the task
// page; clicking anywhere else on the row shows the description, who is on it, where it sits and what happened
// last, so the facts are a glance away without leaving the list.

/** Anything inside the row that handles its own click (links, buttons, the menu's portal) must not toggle the row. */
const interactive = (event: MouseEvent) => (event.target as HTMLElement).closest("a, button, input, [role=menu], [role=dialog], [data-no-expand]") !== null;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 text-[13px]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </div>
  );
}

/**
 * One dense row (apex-ui list row): status · title · next action · reason · due · priority · assignees, with a
 * hover "⋯" menu on desktop and a long-press sheet on touch. `readOnly` drops the actions (a stakeholder reading).
 * A screen that has more to say about a row (the Active scope report, 2026-11-07 log) adds a `badge` beside the
 * title, wrapping `context` beside it, a `note` line under it, something `trailing` after the due date, and
 * `attributes` on the row itself.
 * A sub-task drawn under its parent (2026-11-08 log) is `nested`: indented with a corner mark; one drawn away from
 * its parent carries a "Part of" link instead, and a parent a count of its sub-tasks. A goal's "Everything
 * completed" task (2026-11-09 log) carries a chip naming the goal it marks achieved, right beside its title.
 * A task in a group (2026-11-11 log) is drawn inside the group's border by the list (`inGroup`); where the rest of
 * its group is not on the page it carries a chip naming the group instead. A task made from a comment carries a
 * "From a comment" chip (2026-11-11 log): closing it resolves that comment.
 */
export function TaskRow({
  task,
  today,
  showReason = true,
  readOnly = false,
  nested = false,
  inGroup = false,
  compact = false,
  badge = task.listMeta?.badge ? <span className="inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-md border px-1.5 text-[11px]">{task.listMeta.badge}</span> : undefined,
  context = task.listMeta?.context,
  note = task.listMeta?.note,
  trailing = task.listMeta?.trailing ? <span className="hidden text-[13px] text-muted-foreground sm:inline">{task.listMeta.trailing}</span> : undefined,
  attributes = task.listMeta?.attributes,
  subTasksFold,
  folded: foldedProp = false,
}: {
  task: TaskListItem;
  today: string;
  showReason?: boolean;
  readOnly?: boolean;
  nested?: boolean;
  inGroup?: boolean;
  /** A narrow embedded list needs to stack its metadata even on wide screens. */
  compact?: boolean;
  badge?: ReactNode;
  context?: ReactNode;
  note?: ReactNode;
  trailing?: ReactNode;
  attributes?: Record<string, string>;
  /** Set by the list when this row's sub-tasks are drawn under it: a chevron beside the chip folds them away. */
  subTasksFold?: { folded: boolean; toggle: () => void };
  /** Folded away under its parent: the row glides shut (its height to nothing, fading) and is inert until opened. */
  folded?: boolean;
}) {
  const statuses = useStatusCatalog(task.project?.id);
  const panel = use(TaskPanelHref);
  const openTask = useOpenTask();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [open, setOpen] = useState(false);
  // The details mount on the first open and stay, so opening and closing both glide (the same 0fr/1fr grid glide as
  // folding a group or sub-tasks: 450ms open, 300ms closed); rows never opened render none of it.
  const [everOpened, setEverOpened] = useState(false);
  if (open && !everOpened) setEverOpened(true);
  const { handlers, swallowClick } = useLongPress(() => setSheetOpen(true));
  const { openTransition } = useTaskActions();
  // Code red (2026-12-01 log): unflagged work in a code-red project greys out; `frozen` (strict, for this viewer)
  // drops the row's actions like readOnly — the row still opens for reading.
  const actionsOff = readOnly || task.frozen;
  // A task deleted with Undo still waiting (components/tasks/pending-delete.ts) folds away like a hidden group row.
  const hiddenIds = useHiddenTaskIds();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const folded = foldedProp || hiddenIds.has(task.id);
  const dimmed = codeRedDimmed(task);
  const canOpenCompletion = !actionsOff && (task.proposal === null || task.proposal === "approved") && (statusDef(statuses, task.status).kind === "open" || statusDef(statuses, task.status).kind === "in_progress");
  // Ticking rows (docs/PLAN.md, 2026-11-04 log): only where the page put a selection around its lists.
  const selection = useTaskSelection();
  const selectable = selection !== null && !actionsOff;
  const selected = selectable && selection.selected.has(task.id);
  const groupSave = useGroupSave();
  const removing = groupSave?.change?.kind === "remove" && groupSave.change.members.some((m) => m.taskId === task.id);
  const removal = groupSave?.feedback?.removed.includes(task.id) ? groupSave.feedback : null;
  const register = selectable ? selection.register : null;
  const local = task.proposal === "local";
  useEffect(() => register?.(task.id, local, task.group?.id, task.contextOnly), [register, task.id, local, task.group?.id, task.contextOnly]);
  // "Overdue" is already said by the red due label, so that chip would say it twice.
  const reason = showReason && task.reason !== "Overdue" ? task.reason : undefined;
  const detailsId = `task-${task.id}-details`;
  const where = [task.project?.name, task.goal?.title].filter(Boolean).join(" › ");
  const closedWithoutCompleting = endedWithoutCompletion(statusDef(statuses, task.status));
  // Urgent open work stands out in every list (2026-12-14, the priority task): a red edge on the row and a named chip,
  // so it is seen before the overdue reds around it. Closed urgent work goes back to the plain glyph.
  const urgent = task.priority === "urgent" && !statusDef(statuses, task.status).closed;
  // What a screen reader hears for the row's controls: a goal's closer with its goal, never the bare title.
  const label = taskLabel(task);
  const metadata = <>
    {task.repeats ? <Repeat className="hidden size-3.5 shrink-0 text-muted-foreground sm:block" aria-label={task.repeats} role="img" /> : null}
    <DueLabel due={task.dueDate} today={today} status={statusDef(statuses, task.status)} className="relative shrink-0" />
    {!compact && trailing}
    {urgent ? (
      <span className="relative inline-flex shrink-0 items-center gap-0.5 rounded-md bg-status-red-bg px-1 py-0.5 text-[11px] font-semibold text-priority-urgent sm:px-1.5" data-urgent-chip>
        <PriorityGlyph priority="urgent" className="size-3.5" />
        <span className="hidden sm:inline" aria-hidden>Urgent</span>
      </span>
    ) : (
      <PriorityGlyph priority={task.priority} className="relative" />
    )}
    <AssigneeStack assignees={task.assignees} className="relative" />
  </>;

  return (
    <li
      inert={folded || undefined}
      aria-hidden={folded || undefined}
      className={cn(
        // Opening is a little slower than folding (450ms against 300ms), so the rows coming back can be followed.
        "group relative grid transition-[grid-template-rows,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        folded ? "grid-rows-[0fr] border-b-0! opacity-0 duration-300" : "grid-rows-[1fr] duration-[450ms]",
        selected && "bg-sidebar-accent/50", task.proposal === "pending" && "bg-status-amber-bg/40", task.proposal === "declined" && "bg-status-red-bg/30", local && "bg-local-bg/50 shadow-[inset_3px_0_0_var(--color-local-edge)]", urgent && "shadow-[inset_3px_0_0_var(--priority-urgent)]", !folded && dimmed && "opacity-55",
        !folded && task.contextOnly && !dimmed && !selected && !open && "opacity-65 hover:opacity-100 focus-within:opacity-100")}
      {...handlers}
      data-task-row={task.id}
      data-urgent={urgent || undefined}
      data-group-save={removing ? "pending" : removal?.failed.includes(task.id) ? "failed" : removal?.phase}
      data-group-refused={groupSave?.feedback?.failed.includes(task.id) || undefined}
      data-context-only={task.contextOnly || undefined}
      data-local-task={local || undefined}
      data-expanded={open || undefined}
      data-selected={selected || undefined}
      data-proposal={task.proposal ?? undefined}
      data-nested={nested || undefined}
      data-parent={task.parent?.id}
      data-group={task.group?.id}
      {...attributes}
    >
      <div className="min-h-0 overflow-hidden">
      <div
        className={cn("flex cursor-pointer items-center transition-colors hover:bg-accent/60", open && "bg-accent/40",
          compact ? "gap-1 px-2 py-3" : "gap-3 px-3 py-2.5 sm:px-4", nested && "bg-muted/20", nested && (compact ? "pl-4" : "pl-8 sm:pl-11"))}
        onClick={(event) => {
          if (panel) {
            // The mobile tray itself is a dialog. Only skip controls inside the row and its portaled menus.
            if (!event.currentTarget.contains(event.target as Node) || (event.target as HTMLElement).closest("a,button,input,[data-no-expand]")) return;
            swallowClick(event);
            if (!event.defaultPrevented) openTask(task.id);
            return;
          }
          if (interactive(event)) return;
          swallowClick(event);
          setOpen((value) => !value);
        }}
      >
        {selectable ? (
          <span data-no-expand className={cn("-ml-1 flex items-center", selected || selection.selected.size > 0 || selection.groups.length > 0 ? "opacity-100" : "opacity-60 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100")}>
            <Checkbox checked={selected} onCheckedChange={() => selection.toggle(task.id)} aria-label={`Select ${label}`} data-select-task={task.id} />
          </span>
        ) : null}
        {nested ? <CornerDownRight className="-ml-1 size-3.5 shrink-0 text-muted-foreground" aria-label="Sub-task of the task above" role="img" /> : null}
        {task.proposal === "pending" ? (
          <ClipboardCheck className="size-4 shrink-0 text-status-amber-fg" aria-label="Waiting for sign-off" role="img" />
        ) : task.proposal === "declined" ? (
          <XCircle className="size-4 shrink-0 text-status-red-fg" aria-label="Declined" role="img" />
        ) : local ? (
          <Lock className="size-4 shrink-0 text-local-fg" aria-label="Local: not on the main board" role="img" />
        ) : canOpenCompletion ? (
          <button
            type="button"
            aria-label={`Complete ${label}`}
            title="Open task completion"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              openTransition(task.id, "completed");
            }}
            className="relative grid size-4 shrink-0 place-items-center rounded-full outline-none after:absolute after:-inset-2 after:rounded-full after:content-[''] hover:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <StatusIcon status={statusDef(statuses, task.status)} />
          </button>
        ) : (
          <StatusIcon status={statusDef(statuses, task.status)} />
        )}
        <div className={cn("flex min-w-0 flex-1", compact ? "flex-wrap items-center gap-x-1.5 gap-y-1 pl-1.5" : context ? "flex-wrap items-baseline gap-x-3 gap-y-0.5" : "flex-col gap-0.5 md:flex-row md:items-baseline md:gap-3")}>
          <TaskLink
            href={`/tasks/${task.id}`}
            prefetch={false}
            data-task-link
            onClick={swallowClick}
            className={cn("text-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring",
              compact ? "line-clamp-2 w-full wrap-anywhere" : "truncate md:max-w-[55%] md:shrink-0", context && "max-w-full", closedWithoutCompleting && "text-muted-foreground line-through")}
          >
            {task.title}
          </TaskLink>
          {context ? <span className="min-w-0 max-w-full text-[13px] text-muted-foreground [overflow-wrap:anywhere]" data-task-context>{context}</span> : null}
          {task.codeRed ? (
            <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md bg-status-red-bg px-1.5 text-[11px] font-medium text-status-red-fg" title="Flagged as the critical work while its project is under code red" data-code-red-chip>
              <Siren className="size-3" aria-hidden />
              <span className="sr-only sm:not-sr-only">Code red</span>
            </span>
          ) : null}
          {task.goalCloser && task.goal ? <CloserChip goal={task.goal} onClick={swallowClick} className={compact ? "max-w-full" : "self-start md:max-w-[45%] md:shrink md:self-auto"} /> : null}
          {task.subTasks > 0 ? (
            <TaskLink href={`/tasks/${task.id}#sub-tasks`} prefetch={false} onClick={swallowClick} className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground" data-sub-tasks-chip>
              <GitMerge className="size-3" aria-hidden />
              {describeSubTasks(task.subTasks)}
            </TaskLink>
          ) : null}
          {subTasksFold ? (
            <button
              type="button"
              aria-expanded={!subTasksFold.folded}
              aria-label={`${subTasksFold.folded ? "Show" : "Hide"} the sub-tasks of ${label}`}
              title={subTasksFold.folded ? "Show sub-tasks" : "Hide sub-tasks"}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                subTasksFold.toggle();
              }}
              className="-ml-1.5 grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              data-sub-tasks-fold
            >
              <ChevronDown className={cn("size-3.5 transition-transform duration-200", subTasksFold.folded && "-rotate-90")} aria-hidden />
            </button>
          ) : null}
          {task.parent !== null && !nested ? (
            <TaskLink href={`/tasks/${task.parent.id}`} prefetch={false} onClick={swallowClick} className="inline-flex h-5 min-w-0 max-w-[40%] shrink items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground" data-part-of-chip title={`Part of ${task.parent.title}`}>
              <CornerDownRight className="size-3 shrink-0" aria-hidden />
              <span className="truncate">Part of {task.parent.title}</span>
            </TaskLink>
          ) : null}
          {task.group !== null && !inGroup ? <GroupChip taskId={task.id} group={task.group} onClick={swallowClick} /> : null}
          {task.fromComment ? (
            <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium text-muted-foreground" title="Made from a comment: the comment resolves itself when this task is closed" data-from-comment-chip>
              <MessageSquareText className="size-3" aria-hidden />
              <span className="sr-only sm:not-sr-only">From a comment</span>
            </span>
          ) : null}
          {badge}
          {(!compact && task.nextAction) || reason || task.proposal === "pending" || task.proposal === "declined" || local ? (
            <span className="flex min-w-0 items-center gap-1.5">
              {reason ? <ReasonChip reason={reason} className="sm:hidden" /> : null}
              {local ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-local-bg px-1.5 py-0.5 text-[11px] font-medium text-local-fg" data-proposal-chip>
                  <Lock className="size-3" aria-hidden />
                  Local
                </span>
              ) : task.proposal === "pending" ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-status-amber-bg px-1.5 py-0.5 text-[11px] font-medium text-status-amber-fg" data-proposal-chip>
                  <ClipboardCheck className="size-3" aria-hidden />
                  Waiting for sign-off
                </span>
              ) : task.proposal === "declined" ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-status-red-bg px-1.5 py-0.5 text-[11px] font-medium text-status-red-fg" data-proposal-chip>
                  <XCircle className="size-3" aria-hidden />
                  Declined
                </span>
              ) : null}
              {task.nextAction ? <span className="truncate text-[13px] text-muted-foreground md:text-sm">{task.nextAction}</span> : null}
            </span>
          ) : null}
          {compact && <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-1">
            {task.project && <span className="max-w-full truncate text-xs text-muted-foreground">{task.project.name}</span>}
            {metadata}
          </div>}
        </div>
        {reason ? <ReasonChip reason={reason} className="relative hidden sm:inline-flex" /> : null}
        {compact ? trailing : metadata}
        {actionsOff ? null : <TaskMenu task={task} className={compact ? "grid" : "hidden opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 md:grid"} />}
        {compact || actionsOff || !task.canDelete ? null : (
          // Asks first, then the toast's Undo can bring it back for 30 seconds (2026-12-17). Desktop shows it on hover beside the
          // chevron; phones keep it in the long-press sheet, so lists never carry a red icon on every row.
          <button
            type="button"
            aria-label={`${deleteWording(task).verb}: ${label}`}
            title={deleteWording(task).verb}
            onClick={() => setConfirmDelete(true)}
            data-row-delete
            className="mr-1 hidden size-7 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 transition-[color,background-color,opacity] outline-none group-hover:opacity-100 hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring md:grid"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        )}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label={open ? "Hide details" : "Show details"}
          onClick={() => setOpen((value) => !value)}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {compact ? (open ? <ChevronUp className="size-4" /> : <ChevronRight className="size-4" />)
            : <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />}
        </button>
        {confirmDelete ? <DeleteDialog task={task} onClose={() => setConfirmDelete(false)} /> : null}
        <TaskActionSheet task={task} open={sheetOpen} onOpenChange={setSheetOpen} readOnly={actionsOff} />
      </div>
      {note ? (
        <div className="-mt-1.5 px-3 pb-2 pl-10 text-[13px] text-muted-foreground sm:px-4 sm:pl-11" data-task-note>
          {note}
        </div>
      ) : null}
      <div
        id={detailsId}
        inert={!open || undefined}
        className={cn("grid transition-[grid-template-rows,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none", open ? "grid-rows-[1fr] duration-[450ms]" : "grid-rows-[0fr] opacity-0 duration-300")}
      >
      <div className="min-h-0 overflow-hidden">
      {everOpened ? (
        <div className={cn("border-t bg-muted/30 px-4 py-3", compact ? "wrap-anywhere" : "sm:px-5 sm:pl-12")} data-task-details={open || undefined}>
          {task.description ? <p className="max-w-prose text-sm leading-relaxed whitespace-pre-line">{task.description}</p> : <p className="text-sm text-muted-foreground">No description.</p>}
          <dl className={cn("mt-3 grid gap-3", compact ? "grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-4")}>
            {compact && task.nextAction && <Fact label="Next action">{task.nextAction}</Fact>}
            <Fact label="Assigned to">{describeAssignees(task.assignees)}</Fact>
            <Fact label="Where">
              {task.parent !== null ? (
                <span className="block">
                  Part of{" "}
                  <TaskLink href={`/tasks/${task.parent.id}`} prefetch={false} className="text-link underline-offset-4 hover:underline">
                    {task.parent.title}
                  </TaskLink>
                </span>
              ) : null}
              {where || (task.parent === null ? "Standalone task" : null)}
              {task.group !== null ? (
                <span className="block text-muted-foreground">
                  Grouped:{" "}
                  <TaskLink href={`/tasks/${task.id}#group`} prefetch={false} className="text-link underline-offset-4 hover:underline">
                    {groupLabel(task.group)}
                  </TaskLink>{" "}
                  ({task.group.size} tasks)
                </span>
              ) : null}
            </Fact>
            <Fact label="Due">
              {task.dueDate ? (
                <>
                  <DueLabel due={task.dueDate} today={today} status={statusDef(statuses, task.status)} />
                  {task.dueTime ? ` · ${formatTime(task.dueTime)}` : ""}
                </>
              ) : (
                "No due date"
              )}
              {task.repeats ? <span className="block text-muted-foreground">{task.repeats}</span> : null}
            </Fact>
            <Fact label={local ? "Local task" : task.proposal === "pending" || task.proposal === "declined" ? "Proposal" : "Latest progress"}>
              {local
                ? task.needsSignOff
                  ? "Only you can see it. Sending it for sign-off puts it on the main board as waiting."
                  : "Only you can see it. No sign-off applies here, so publishing makes it live at once."
                : task.proposal === "pending" || task.proposal === "declined"
                  ? PROPOSAL_STATUS_LABELS[task.proposal]
                  : task.latestProgress
                    ? <span className="line-clamp-3">{task.latestProgress}</span>
                    : "No progress recorded yet."}
            </Fact>
          </dl>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <TaskLink href={`/tasks/${task.id}`} prefetch={false} className="inline-block text-[13px] font-medium text-link underline-offset-4 hover:underline">
              Open the task
            </TaskLink>
            {local && !readOnly ? <SendLocalButton taskId={task.id} needsSignOff={task.needsSignOff} variant="outline" /> : null}
          </div>
        </div>
      ) : null}
      </div>
      </div>
      </div>
    </li>
  );
}
