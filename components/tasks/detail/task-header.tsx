"use client";

import { useStatusCatalog } from "@/components/status-catalog";

import { cn } from "cn";
import { ClipboardCheck, CornerDownRight, GitMerge, Link2, Lock, MessageSquareWarning, NotebookPen } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { editTask } from "@/actions/tasks";
import { BackLink } from "@/components/back-link";
import { CharacterCounter } from "@/components/character-counter";
import { PriorityGlyph } from "@/components/priority-glyph";
import { endedWithoutCompletion, statusDef } from "@/lib/statuses";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PROPOSAL_STATUS_LABELS, TASK_PRIORITIES, TASK_PRIORITY_LABELS } from "@/lib/constants";
import { LIMITS } from "@/lib/limits";
import { describeSubTasks } from "@/lib/tasks/sub-tasks";
import type { Person, TaskAbilities, TaskDetail, UpdateContext } from "@/lib/tasks/types";
import { toastResult } from "@/lib/toast-result";
import { AssigneeStack } from "../assignee-stack";
import { CloserChip } from "../closer-chip";
import { FOCUS_UPDATE_EVENT } from "../task-actions";
import { AddSubTaskButton } from "./add-sub-task";
import { AssigneesEditor, PickEditor, StatusEditor } from "./detail-editors";
import { CodeRedFlag } from "./code-red-flag";
import { InlineUpdate } from "./inline-update";
import { SHOW_COMMENTS_EVENT } from "./task-history";

// The task page header (2026-11-30): the back arrow (the browser's Back, components/back-link.tsx), then the top row
// (title, editable; copy link; Update progress; + for a sub-task), the Update progress area that opens under it, and
// the second row (status, assignees, priority).

/** The title, editable in place for people who may edit: Enter saves, Escape cancels. */
function TitleEditor({ detail, editable }: { detail: TaskDetail; editable: boolean }) {
  const statuses = useStatusCatalog();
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
  const title = <span className={cn(endedWithoutCompletion(statusDef(statuses, detail.status)) && "text-muted-foreground line-through", pending && "opacity-60")}>{value}</span>;
  return (
    <h1 className="text-xl leading-snug font-semibold tracking-tight md:text-2xl">
      {editable ? (
        <button type="button" className="rounded-md text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setEditing(true)} title="Click to edit the title">
          {title}
        </button>
      ) : (
        title
      )}
    </h1>
  );
}

/** One fact in the header's second row: a small label over its value or control. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1">
      <span className="text-[12px] font-medium text-muted-foreground">{label}</span>
      <div className="flex min-h-9 min-w-0 items-center">{children}</div>
    </div>
  );
}

/**
 * The top of the task page (2026-11-30): the title with the copy-link button, Update progress and the small + for a
 * sub-task; the Update progress area, which opens downward from that row; then the second row, status, assignees
 * and priority (editable for whoever may change them), with the chips that say what the task is part of.
 */
export function TaskHeader({
  detail,
  abilities,
  today,
  updateContext,
  people,
  viewerId,
  subTaskIds,
  canFlagCodeRed = false,
}: {
  detail: TaskDetail;
  abilities: TaskAbilities;
  today: string;
  /** Present when the viewer may update progress: the Update progress area's context. */
  updateContext: UpdateContext | null;
  people: Person[];
  viewerId: string;
  /** The task's sub-tasks when it may have them (a live top-level task); null when it may not. */
  subTaskIds: string[] | null;
  /** Leaders and admins flag the task as its project's critical work (code red, 2026-12-01 log). */
  canFlagCodeRed?: boolean;
}) {
  const statuses = useStatusCatalog();
  const [updating, setUpdating] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  // Where the arrow leads when there is no screen to go back to (a new tab, an emailed link): a proposal belongs on
  // the Proposals page; a local task is in its maker's lists; a stakeholder's way around is the goals.
  const proposal = detail.proposalStatus === "pending" || detail.proposalStatus === "declined";
  const local = detail.proposalStatus === "local";
  const back = proposal ? { href: "/proposals", label: "Proposals" } : local || abilities.progress ? { href: "/home?view=list", label: "Tasks" } : { href: "/goals", label: "Goals" };
  const canUpdate = updateContext !== null && !proposal && !local;
  const canAddSubTask = abilities.edit && subTaskIds !== null;
  // One filled button at a time (2026-11-30): Update progress is the page's main action, unless the banner holds the
  // viewer's own move (Mark unblocked on a blocked task, Approve on one awaiting their approval) or the task is closed.
  const currentStatus = statusDef(statuses, detail.status);
  const bannerAction = (currentStatus.kind === "blocked" && abilities.progress) || (currentStatus.kind === "awaiting_approval" && abilities.approve);
  const updateIsPrimary = !currentStatus.closed && !bannerAction;

  // U, the palette and the button all ask for the form with FOCUS_UPDATE_EVENT: open it and bring the cursor there.
  useEffect(() => {
    if (!canUpdate) return;
    function open() {
      setUpdating(true);
      setFocusKey((key) => key + 1);
    }
    window.addEventListener(FOCUS_UPDATE_EVENT, open);
    return () => window.removeEventListener(FOCUS_UPDATE_EVENT, open);
  }, [canUpdate]);

  const status = currentStatus;
  return (
    <header className="mb-5 min-w-0">
      <BackLink href={back.href} label={back.label} />
      <div className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <TitleEditor key={detail.title} detail={detail} editable={abilities.edit} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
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
          {canUpdate ? (
            <Button
              variant={updateIsPrimary ? "default" : updating ? "secondary" : "outline"}
              aria-expanded={updating}
              aria-controls="update-progress"
              onClick={() => {
                if (updating) return setUpdating(false);
                setUpdating(true);
                setFocusKey((key) => key + 1);
              }}
              data-update-progress-toggle
            >
              <NotebookPen aria-hidden />
              Update progress
              {/* On the filled button the key takes the label's own colour at full strength (white on the light theme's
                  blue, the dark label on the dark theme's lighter blue): the muted look is unreadable there. */}
              <kbd className={cn("ml-1 hidden rounded border px-1 font-sans text-[11px] sm:inline", updateIsPrimary ? "border-primary-foreground/50 bg-transparent text-primary-foreground" : "border-current/20 opacity-60")}>U</kbd>
            </Button>
          ) : null}
          {canAddSubTask ? <AddSubTaskButton task={{ id: detail.id, title: detail.title, projectId: detail.project?.id ?? null, goalId: detail.goal?.id ?? null }} subTaskIds={subTaskIds} today={today} /> : null}
        </div>
      </div>
      {canUpdate ? <InlineUpdate context={updateContext} fresh={detail.lastUpdate === null} open={updating} focusKey={focusKey} onClose={() => setUpdating(false)} /> : null}
      <div className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-3 text-[13px] text-muted-foreground">
        <Fact label="Status">
          {local ? (
            <span className="inline-flex h-6 items-center gap-1.5 rounded-md bg-muted px-2 text-[13px] font-medium whitespace-nowrap text-muted-foreground" data-local-chip>
              <Lock className="size-3.5" aria-hidden />
              {PROPOSAL_STATUS_LABELS.local} · only you can see it
            </span>
          ) : proposal ? (
            <span className="inline-flex h-6 items-center gap-1.5 rounded-md bg-status-amber-bg px-2 text-[13px] font-medium whitespace-nowrap text-status-amber-fg">
              <ClipboardCheck className="size-3.5" aria-hidden />
              {PROPOSAL_STATUS_LABELS[detail.proposalStatus!]}
            </span>
          ) : abilities.progress ? (
            <StatusEditor taskId={detail.id} status={detail.status} allowReject={abilities.reject} hasParent={detail.parent !== null} />
          ) : (
            <StatusBadge status={status} />
          )}
        </Fact>
        <Fact label="Assigned to">
          {abilities.edit ? (
            <AssigneesEditor key={JSON.stringify(detail.assignees)} taskId={detail.id} assignees={detail.assignees} people={people} viewerId={viewerId} className="w-52 max-w-full" />
          ) : detail.assignees.length > 0 ? (
            <AssigneeStack assignees={detail.assignees} names />
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-5 rounded-full border border-dashed" aria-hidden />
              <span className="text-foreground">Unassigned</span>
            </span>
          )}
        </Fact>
        <Fact label="Priority">
          {abilities.edit ? (
            <PickEditor taskId={detail.id} field="priority" label="Priority" value={detail.priority} options={[...TASK_PRIORITIES].reverse().map((priority) => ({ value: priority, label: TASK_PRIORITY_LABELS[priority] }))} className="w-32" />
          ) : (
            <span className="inline-flex items-center gap-1.5 text-base text-foreground">
              <PriorityGlyph priority={detail.priority} />
              {TASK_PRIORITY_LABELS[detail.priority]}
            </span>
          )}
        </Fact>
        {detail.codeRed || canFlagCodeRed ? (
          <Fact label="Code red">
            <CodeRedFlag taskId={detail.id} flagged={detail.codeRed} canManage={canFlagCodeRed} />
          </Fact>
        ) : null}
      </div>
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
        {detail.parent !== null ? (
          <Link href={`/tasks/${detail.parent.id}`} prefetch={false} className="inline-flex h-6 min-w-0 max-w-full items-center gap-1 rounded-md border px-2 text-[13px] font-medium text-muted-foreground hover:text-foreground" data-part-of>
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
