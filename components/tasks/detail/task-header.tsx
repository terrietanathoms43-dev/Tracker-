"use client";

import { useStatusCatalog } from "@/components/status-catalog";

import { cn } from "cn";
import { ClipboardCheck, CornerDownRight, GitMerge, Link2, Lock, MessageSquareWarning } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { editTask } from "@/actions/tasks";
import { BackLink } from "@/components/back-link";
import { CharacterCounter } from "@/components/character-counter";
import { endedWithoutCompletion, statusDef } from "@/lib/statuses";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PROPOSAL_STATUS_LABELS } from "@/lib/constants";
import { LIMITS } from "@/lib/limits";
import { stripMarkdown } from "@/lib/markdown";
import { formatTime } from "@/lib/recurrence";
import { describeSubTasks } from "@/lib/tasks/sub-tasks";
import type { Person, TaskAbilities, TaskDetail, UpdateContext } from "@/lib/tasks/types";
import { toastResult } from "@/lib/toast-result";
import { AssigneesInline } from "../assignee-stack";
import { CloserChip } from "../closer-chip";
import { DueLabel } from "../due-label";
import { FOCUS_UPDATE_EVENT } from "../task-actions";
import { AddSubTaskButton } from "./add-sub-task";
import { AssigneesEditor, StatusEditor } from "./detail-editors";
import { CodeRedFlag } from "./code-red-flag";
import { DueChangeEditor } from "./due-change";
import { CLOSE_UPDATE_EVENT, InlineUpdate, UPDATE_OPEN_EVENT } from "./inline-update";
import { SHOW_COMMENTS_EVENT } from "./task-history";

// The task page header (2026-11-30): the back arrow (the browser's Back, components/back-link.tsx), then the top row
// (title, editable; copy link and + for a sub-task), the Update progress area that opens under it, and the status
// with who it is assigned to beside it (2026-12-15: assignees came back up from the sidebar, and the big Update
// progress button gave way to the small Edit on the sidebar's Latest progress card, which opens the same area).

/** The title, editable in place for people who may edit: Enter saves, Escape cancels. */
export function TitleEditor({ detail, editable }: { detail: TaskDetail; editable: boolean }) {
  const statuses = useStatusCatalog(detail.project?.id);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(detail.title);
  const [pending, startTransition] = useTransition();
  const save = () => {
    const next = value.trim();
    setEditing(false);
    if (next === "" || next === detail.title) return setValue(detail.title);
    startTransition(async () => {
      if (!toastResult(await editTask({ taskId: detail.id, field: "title", value: next }))) setValue(detail.title);
    });
  };
  if (editing) {
    return (
      <div>
        <Input
          aria-label="Title"
          value={value}
          autoFocus
          maxLength={LIMITS.taskTitle}
          onChange={(event) => setValue(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === "Enter") save();
            if (event.key === "Escape") {
              setValue(detail.title);
              setEditing(false);
            }
          }}
          className="h-auto py-1 text-lg font-semibold md:text-xl"
        />
        <div className="mt-1 flex justify-end">
          <CharacterCounter value={value} max={LIMITS.taskTitle} />
        </div>
      </div>
    );
  }
  // Shown without Markdown's marks (2026-12-05): a title taken from a description may carry them; editing shows them as typed.
  const title = (
    <span className={cn(endedWithoutCompletion(statusDef(statuses, detail.status)) && "text-muted-foreground line-through", pending && "opacity-60")}>{stripMarkdown(value) || value}</span>
  );
  return (
    <h1 className="text-xl leading-snug font-semibold tracking-tight md:text-2xl">
      {editable ? (
        <button
          type="button"
          className="rounded-md text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setEditing(true)}
          title="Click to edit the title"
        >
          {title}
        </button>
      ) : (
        title
      )}
    </h1>
  );
}

/**
 * One cell of the key controls strip (2026-12-15): its label in the weight of a card heading and the control. On a wide
 * screen the cells sit side by side, an equal third each, with the label above the control, so Status, Assigned to and Due fit in one row; on a
 * phone they stack, each label beside its control.
 */
function KeyControl({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-3 px-4 py-2.5 sm:min-w-56 sm:flex-1 sm:basis-0 sm:flex-col sm:items-start sm:gap-1 sm:px-3.5">
      <span className="shrink-0 text-[13px] font-semibold text-foreground">{label}</span>
      <div className="flex min-h-9 min-w-0 items-center sm:w-full">{children}</div>
    </div>
  );
}

/**
 * The top of the task page: the title with the copy-link button and the small + for a sub-task; the Update progress
 * area, which opens downward from that row (asked for by the Latest progress card's Edit, U or the palette); then the
 * status and the assignees (editable for whoever may change them), with the chips that say what the task is part of.
 * Priority and the rest are in the sidebar.
 */
export function TaskHeader({
  detail,
  abilities,
  today,
  updateContext,
  subTaskIds,
  works = abilities.progress,
  canFlagCodeRed = false,
  dueImmediate = false,
  dueWaiting = false,
  people,
  viewerId,
}: {
  detail: TaskDetail;
  abilities: TaskAbilities;
  today: string;
  /** Present when the viewer may update progress: the Update progress area's context. */
  updateContext: UpdateContext | null;
  /** The task's sub-tasks when it may have them (a live top-level task); null when it may not. */
  subTaskIds: string[] | null;
  /** Whether the viewer works on this task when no one else has it open (the arrow's fallback goes to the tasks). */
  works?: boolean;
  /** Leaders and admins flag the task as its project's critical work (code red, 2026-12-01 log). */
  canFlagCodeRed?: boolean;
  /** The due date's control in the key controls strip (2026-12-15): whether the viewer's change applies at once (an
   * admin, or a task not live yet) and whether one already waits for an admin. */
  dueImmediate?: boolean;
  dueWaiting?: boolean;
  /** Who the task may be assigned to. */
  people: Person[];
  viewerId: string;
}) {
  const statuses = useStatusCatalog(detail.project?.id);
  const [updating, setUpdating] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  // Where the arrow leads when there is no screen to go back to (a new tab, an emailed link): a proposal belongs on
  // the Proposals page; a local task is in its maker's lists; a stakeholder's way around is the goals.
  const proposal = detail.proposalStatus === "pending" || detail.proposalStatus === "declined";
  const local = detail.proposalStatus === "local";
  const back = proposal ? { href: "/proposals", label: "Proposals" } : local || works ? { href: "/home?view=list", label: "Tasks" } : { href: "/goals", label: "Goals" };
  const canUpdate = updateContext !== null && !proposal && !local;
  const canAddSubTask = abilities.edit && subTaskIds !== null;
  const currentStatus = statusDef(statuses, detail.status);

  // U, the palette and the Latest progress card's Edit all ask for the form with FOCUS_UPDATE_EVENT: open it and bring
  // the cursor there.
  useEffect(() => {
    if (!canUpdate) return;
    function open() {
      setUpdating(true);
      setFocusKey((key) => key + 1);
    }
    const close = () => setUpdating(false);
    window.addEventListener(FOCUS_UPDATE_EVENT, open);
    window.addEventListener(CLOSE_UPDATE_EVENT, close);
    return () => {
      window.removeEventListener(FOCUS_UPDATE_EVENT, open);
      window.removeEventListener(CLOSE_UPDATE_EVENT, close);
    };
  }, [canUpdate]);

  // Tell the Latest progress card's button whether the area is open, so it reads Close and folds it on a second press.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(UPDATE_OPEN_EVENT, { detail: updating }));
  }, [updating]);

  const status = currentStatus;
  // The key controls strip's wash: the status's own colour; a proposal is amber, a local task teal (2026-12-17: the
  // local-task colour, --color-local-* in globals.css, the same as its rows in every list).
  const tone = local ? "teal" : proposal ? "amber" : status.tone;
  return (
    <header className="mb-5 min-w-0">
      <BackLink href={back.href} label={back.label} />
      <div className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <TitleEditor key={detail.title} detail={detail} editable={abilities.edit} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/* The siren, first of the page's buttons (2026-12-15): leaders and admins flag or clear it on any task; everyone
              sees it lit on a flagged one. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label="Copy link"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(window.location.href);
                    toast.success("Link copied.");
                  } catch {
                    toast.error("Couldn't copy the link. Copy it from the address bar instead.");
                  }
                }}
              >
                <Link2 />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Copy link</TooltipContent>
          </Tooltip>
          {canAddSubTask ? (
            <AddSubTaskButton
              task={{
                id: detail.id,
                title: detail.title,
                projectId: detail.project?.id ?? null,
                goalId: detail.goal?.id ?? null,
              }}
              subTaskIds={subTaskIds}
              today={today}
            />
          ) : null}
        </div>
      </div>
      {canUpdate ? <InlineUpdate context={updateContext} open={updating} focusKey={focusKey} onClose={() => setUpdating(false)} /> : null}
      {/* The key controls (2026-12-15): what state the task is in and who has it, side by side under the title. While
          the Update progress form is open (it has its own status and hand-over) they fade and fold away as it slides
          open above them, gone by the time it is fully open, and come back the same way when it closes. */}
      <Collapse open={!updating} appear={false}>
        <div className="pt-4">
          <div
            className="flex flex-col rounded-xl border sm:flex-row sm:flex-wrap sm:items-stretch"
            style={
              tone
                ? {
                    // A faint wash of the status colour (2026-12-15): the state reads at a glance, before a word.
                    backgroundColor: `color-mix(in oklab, var(--status-${tone}-bg) 55%, transparent)`,
                    borderColor: `color-mix(in oklab, var(--status-${tone}-dot) 30%, var(--border))`,
                  }
                : undefined
            }
            data-task-key-controls
            data-tone={tone ?? undefined}
          >
            <KeyControl label="Status">
              {local ? (
                <span className="inline-flex h-9 items-center gap-2 rounded-md bg-local-bg px-3 text-[14px] font-medium whitespace-nowrap text-local-fg" data-local-chip>
                  <Lock className="size-4" aria-hidden />
                  {/* Just the word in its third of the strip (2026-12-17); the teal notice below says who can change it. */}
                  {PROPOSAL_STATUS_LABELS.local}
                </span>
              ) : proposal ? (
                <span className="inline-flex h-9 items-center gap-2 rounded-md bg-status-amber-bg px-3 text-[14px] font-medium whitespace-nowrap text-status-amber-fg">
                  <ClipboardCheck className="size-4" aria-hidden />
                  {PROPOSAL_STATUS_LABELS[detail.proposalStatus!]}
                </span>
              ) : abilities.progress ? (
                <StatusEditor taskId={detail.id} status={detail.status} allowReject={abilities.reject} hasParent={detail.parent !== null} projectId={detail.project?.id} />
              ) : (
                <StatusBadge status={status} size="lg" />
              )}
            </KeyControl>
            <div className="h-px bg-current/10 sm:h-auto sm:w-px" aria-hidden />
            {/* Who has it, written out (2026-12-15): faces with names; the reassign mark shows on hover. */}
            <KeyControl label="Assigned to">
              {abilities.edit ? (
                <AssigneesEditor key={JSON.stringify(detail.assignees)} taskId={detail.id} assignees={detail.assignees} people={people} viewerId={viewerId} faces className="max-w-full" />
              ) : (
                <AssigneesInline assignees={detail.assignees} className="text-[14px]" />
              )}
            </KeyControl>
            <div className="h-px bg-current/10 sm:h-auto sm:w-px" aria-hidden />
            {/* When it is due (2026-12-15): the date is the button that opens Change date; read-only for the rest. */}
            <KeyControl label="Due">
              {abilities.edit ? (
                <DueChangeEditor
                  key={detail.dueDate ?? ""}
                  taskId={detail.id}
                  due={detail.dueDate}
                  today={today}
                  immediate={dueImmediate}
                  waiting={dueWaiting}
                  repeats={detail.recurrence !== null}
                  time={detail.dueTime}
                  closed={status.closed}
                  pill
                />
              ) : detail.dueDate ? (
                <span className="text-[14px]">
                  <DueLabel due={detail.dueDate} today={today} status={status} className="text-[14px]" />
                  {detail.dueTime ? <span className="text-muted-foreground"> · {formatTime(detail.dueTime)}</span> : null}
                </span>
              ) : (
                <span className="text-[14px] text-muted-foreground">No due date</span>
              )}
            </KeyControl>
          </div>
        </div>
      </Collapse>
      {/* What holds the task, where you act on it (2026-11-30): beside the status, not at the foot of the card. */}
      {!status.closed && detail.openComments > 0 ? (
        <a
          href="#history-heading"
          onClick={(event) => {
            event.preventDefault();
            window.dispatchEvent(new Event(SHOW_COMMENTS_EVENT));
          }}
          className="mt-3 flex w-fit max-w-full items-start gap-2 rounded-md bg-status-amber-bg px-2.5 py-1.5 text-[13px] text-status-amber-fg underline-offset-4 hover:underline"
          data-open-comments-warning
        >
          <MessageSquareWarning className="mt-px size-4 shrink-0" aria-hidden />
          <span className="min-w-0">
            {detail.openComments === 1 ? "1 open comment" : `${detail.openComments} open comments`} to resolve before this task can be completed
            {detail.commentsWaitingOnTasks > 0
              ? ` (${detail.commentsWaitingOnTasks === detail.openComments ? (detail.openComments === 1 ? "it waits" : "they wait") : `${detail.commentsWaitingOnTasks} of them ${detail.commentsWaitingOnTasks === 1 ? "waits" : "wait"}`} for a task made from the comment)`
              : ""}
          </span>
        </a>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted-foreground empty:hidden">
        {/* Code red (2026-12-15: back to its own button, as it was), right under the status. */}
        {detail.codeRed || canFlagCodeRed ? <CodeRedFlag taskId={detail.id} flagged={detail.codeRed} canManage={canFlagCodeRed} /> : null}
        {detail.parent !== null ? (
          <Link
            href={`/tasks/${detail.parent.id}`}
            prefetch={false}
            className="inline-flex h-6 min-w-0 max-w-full items-center gap-1 rounded-md border px-2 text-[13px] font-medium text-muted-foreground hover:text-foreground"
            data-part-of
          >
            <CornerDownRight className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">Part of {detail.parent.title}</span>
          </Link>
        ) : null}
        {detail.subTasks > 0 ? (
          <a href="#sub-tasks" className="inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[13px] font-medium text-muted-foreground hover:text-foreground" data-sub-tasks-count>
            <GitMerge className="size-3.5" aria-hidden />
            {describeSubTasks(detail.subTasks)}
          </a>
        ) : null}
        {detail.goalCloser && detail.goal ? <CloserChip goal={detail.goal} variant="header" /> : null}
      </div>
    </header>
  );
}
