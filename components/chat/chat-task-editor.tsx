"use client";

import { ArrowUpRight, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { StatusBadge } from "@/components/status-badge";
import { useStatusDefFor } from "@/components/status-catalog";
import { AssigneesEditor, DescriptionEditor, PickEditor, ProjectEditor, TimeEditor } from "@/components/tasks/detail/detail-editors";
import { DueChangeEditor } from "@/components/tasks/detail/due-change";
import { TitleEditor } from "@/components/tasks/detail/task-header";
import { SHOW_COMMENTS_EVENT } from "@/components/tasks/detail/task-history";
import { TaskLink } from "@/components/tasks/task-link";
import { useTaskFormOptions } from "@/components/tasks/use-task-form-options";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { chatHref } from "@/lib/chat";
import { PROPOSAL_STATUS_LABELS, TASK_PRIORITIES, TASK_PRIORITY_LABELS } from "@/lib/constants";
import { formatTime } from "@/lib/recurrence";
import { describeAssignees } from "@/lib/tasks/assignees";
import type { TaskDetail } from "@/lib/tasks/types";
import { formatDay } from "@/lib/time";
import { useActiveRoom, useChat } from "./chat-session";

type PanelTask = {
  detail: TaskDetail; today: string; waiting: boolean; immediate: boolean;
  editable: boolean; lockedBy: string | null;
};

const label = "mb-2 block text-sm font-medium text-muted-foreground";

function EditFields({ task: { detail, today, waiting, immediate }, closed }: { task: PanelTask; closed: boolean }) {
  const { options, error } = useTaskFormOptions();
  const project = detail.project;
  const projects = options?.projects ?? [];
  return <>
    {error && <p role="alert">{error}</p>}
    <div>
      <span className={label}>Assigned to</span>
      {options && <AssigneesEditor key={detail.assignees.map((p) => p.id).join(",")} taskId={detail.id}
        assignees={detail.assignees} people={options.people} viewerId={options.viewerId} />}
    </div>
    <div><span className={label}>Project</span>
      {detail.parent || detail.goalCloser ? project?.name ?? "No project" : options && <ProjectEditor taskId={detail.id}
        value={project?.id ?? ""} options={project && !projects.some((p) => p.id === project.id) ? [project, ...projects] : projects}
        pinned={options.pinnedProjects} className="w-full" />}
    </div>
    <div><span className={label}>Priority</span>
      <PickEditor taskId={detail.id} field="priority" label="Priority" value={detail.priority} className="w-full"
        options={TASK_PRIORITIES.map((value) => ({ value, label: TASK_PRIORITY_LABELS[value] }))} />
    </div>
    <div><span className={label}>Due date and time</span>
      <div className="flex flex-wrap items-center gap-2">
        <DueChangeEditor key={detail.dueDate} taskId={detail.id} due={detail.dueDate} today={today} immediate={immediate}
          waiting={waiting} repeats={!!detail.recurrence} pill closed={closed} />
        <TimeEditor taskId={detail.id} time={detail.dueTime} />
      </div>
      {waiting && <p className="mt-2 text-sm text-muted-foreground">A date change is waiting for approval.</p>}
    </div>
  </>;
}

function Fields(task: PanelTask) {
  const { detail, today, editable, lockedBy } = task;
  const status = useStatusDefFor({ status: detail.status, projectId: detail.project?.id ?? null });
  const due = [detail.dueDate && formatDay(detail.dueDate, today), detail.dueTime && formatTime(detail.dueTime)].filter(Boolean).join(" · ");
  return <div className="grid min-w-0 grid-cols-1 gap-5 px-5">
    <div className="space-y-2 wrap-anywhere">
      <TitleEditor key={detail.title} detail={detail} editable={editable} />
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {detail.proposalStatus && detail.proposalStatus !== "approved"
          ? PROPOSAL_STATUS_LABELS[detail.proposalStatus] : <StatusBadge status={status} />}
        {detail.goalCloser && detail.goal && <span>Goal: {detail.goal.title}</span>}
        {detail.parent && <TaskLink href={"/tasks/" + detail.parent.id} className="text-link hover:underline">
          Part of {detail.parent.title}
        </TaskLink>}
      </div>
      {lockedBy && <p className="text-sm text-muted-foreground" role="status">{lockedBy} is editing this task.</p>}
    </div>
    {editable ? <EditFields task={task} closed={status.closed} /> : <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm wrap-anywhere">
      <dt className="text-muted-foreground">Assigned to</dt><dd>{describeAssignees(detail.assignees)}</dd>
      <dt className="text-muted-foreground">Project</dt><dd>{detail.project?.name ?? "No project"}</dd>
      <dt className="text-muted-foreground">Priority</dt><dd>{TASK_PRIORITY_LABELS[detail.priority]}</dd>
      {due && <><dt className="text-muted-foreground">Due</dt><dd>{due}</dd></>}
    </dl>}
    <div className="min-w-0 wrap-anywhere"><span className={label}>Description</span>
      <DescriptionEditor key={detail.description} taskId={detail.id} description={detail.description} editable={editable} />
    </div>
    <Link className="flex w-fit items-center gap-1 text-sm font-medium text-primary" href={"/tasks/" + detail.id}>
      Open full task <ArrowUpRight aria-hidden className="size-4" />
    </Link>
  </div>;
}

export function ChatTaskEditor({ task, children }: { task: PanelTask | null; children?: ReactNode }) {
  const router = useRouter();
  const room = useActiveRoom();
  const { refresh } = useChat();
  const count = task?.detail.openComments ?? 0;
  useEffect(() => {
    const anchor = location.hash.slice(1);
    if (anchor === "group" || anchor === "sub-tasks") document.getElementById(anchor)?.scrollIntoView({ block: "start" });
  }, [task?.detail.id]);
  return <Sheet open onOpenChange={(open) => {
    if (!open) {
      router.replace(room ? chatHref(room) : "/chat", { scroll: false });
      refresh();
    }
  }}>
    <SheetContent aria-describedby={undefined} className="w-full gap-0 sm:max-w-md">
      <SheetHeader className="shrink-0 flex-row items-center justify-between gap-2 border-b py-2.5 pr-12">
        <SheetTitle>{task?.editable ? "Edit task" : "Task details"}</SheetTitle>
        {task && <button type="button" aria-controls="history-heading"
          onClick={() => window.dispatchEvent(new Event(SHOW_COMMENTS_EVENT))}
          className="flex min-h-8 items-center gap-1.5 rounded-full bg-muted px-3 text-xs font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[open=true]:bg-status-amber-bg data-[open=true]:text-status-amber-fg"
          data-open={count > 0}>
          <MessageCircle aria-hidden className="size-4" />
          {count ? count + (count === 1 ? " open comment" : " open comments") : "Comments"}
        </button>}
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain pt-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        {task ? <>
          <Fields {...task} />
          {children}
        </> : <p className="px-5">This task is no longer available.</p>}
      </div>
    </SheetContent>
  </Sheet>;
}
