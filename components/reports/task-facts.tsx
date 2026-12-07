import { ExternalLink } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { PanelEmpty } from "@/components/dashboard/panel";
import { StatusIcon } from "@/components/status-badge";
import { AssigneeStack } from "@/components/tasks/assignee-stack";
import { DueLabel } from "@/components/tasks/due-label";
import { statusDefFor, type StatusCatalogs } from "@/lib/statuses";
import type { ReportTask } from "@/lib/reports/data";
import { describeAssignees } from "@/lib/tasks/assignees";
import { formatDay } from "@/lib/time";

// The report's task sections as rows of facts: who (as avatar circles, stacked when the work was shared), when,
// what was said, and the evidence. On paper the circles give way to names, links lose their colour and evidence
// chips print their address. The title, the contributors and the evidence are shared with the Active scope view
// (components/reports/active-scope.tsx), so its rows read the same.

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function TaskTitle({ task }: { task: ReportTask }) {
  return (
    <Link href={`/tasks/${task.id}`} prefetch={false} className="text-sm font-medium break-words underline-offset-4 hover:underline">
      {task.title}
    </Link>
  );
}

/** The contributors as stacked circles on screen, and as names on paper (where nothing can be hovered). */
export function Contributors({ task }: { task: ReportTask }) {
  return (
    <>
      <AssigneeStack assignees={task.assignees} max={4} className="print:hidden" />
      <span className="hidden text-[13px] text-muted-foreground print:inline">{describeAssignees(task.assignees)}</span>
    </>
  );
}

export function EvidenceLinks({ evidence }: { evidence: ReportTask["evidence"] }) {
  if (evidence.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Evidence">
      {evidence.map((link) => (
        <li key={link.url} className="max-w-full">
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            title={link.url}
            className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-background px-2 py-0.5 text-[13px] transition-colors hover:bg-accent"
          >
            <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">{link.label ?? hostOf(link.url)}</span>
            <span className="hidden print:inline">({link.url})</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Delivered: title, who delivered it (circles), the day it was completed, its completion summary and evidence. */
export function DeliveredList({ tasks, today }: { tasks: ReportTask[]; today: string }) {
  if (tasks.length === 0) return <PanelEmpty>Nothing was completed in this range.</PanelEmpty>;
  return (
    <ul className="divide-y">
      {tasks.map((task) => (
        <li key={task.id} className="px-4 py-3 break-inside-avoid">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <TaskTitle task={task} />
            <span className="inline-flex items-center gap-2 text-[13px] whitespace-nowrap text-muted-foreground">
              <Contributors task={task} />
              <span>Completed {task.completedDay ? formatDay(task.completedDay, today) : ""}</span>
            </span>
          </div>
          {task.completionSummary ? <p className="mt-1 text-sm text-muted-foreground">{task.completionSummary}</p> : null}
          <EvidenceLinks evidence={task.evidence} />
        </li>
      ))}
    </ul>
  );
}

/** One open task: status, title, the people on it and the status in words, the due date, and one line of detail. */
function OpenRow({ catalogs, task, today, detail }: { catalogs: StatusCatalogs; task: ReportTask; today: string; detail: ReactNode }) {
  const status = statusDefFor(catalogs, { projectId: task.project?.id, status: task.status });
  return (
    <li className="flex items-start gap-3 px-4 py-2.5 break-inside-avoid">
      <StatusIcon status={status} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <TaskTitle task={task} />
        <p className="mt-0.5 flex items-center gap-2 text-[13px] text-muted-foreground">
          <Contributors task={task} />
          <span>{status.label}</span>
        </p>
        {detail}
      </div>
      <DueLabel due={task.dueDate} today={today} status={status} className="mt-0.5 shrink-0" />
    </li>
  );
}

/** Open commitments: open work due in the range or overdue, soonest first, with the next action. */
export function OpenList({ catalogs, tasks, today }: { catalogs: StatusCatalogs; tasks: ReportTask[]; today: string }) {
  if (tasks.length === 0) return <PanelEmpty>No open work is due in this range, and nothing is overdue.</PanelEmpty>;
  return (
    <ul className="divide-y">
      {tasks.map((task) => (
        <OpenRow
          key={task.id}
          catalogs={catalogs}
          task={task}
          today={today}
          detail={task.nextAction ? <p className="mt-1 text-sm text-muted-foreground">Next: {task.nextAction}</p> : null}
        />
      ))}
    </ul>
  );
}

/** Blocked and overdue: the reason and who or what unblocks it; overdue work shows its next action instead. */
export function BlockedList({ catalogs, tasks, today }: { catalogs: StatusCatalogs; tasks: ReportTask[]; today: string }) {
  if (tasks.length === 0) return <PanelEmpty>Nothing is blocked or overdue.</PanelEmpty>;
  return (
    <ul className="divide-y">
      {tasks.map((task) => (
        <OpenRow
          key={task.id}
          catalogs={catalogs}
          task={task}
          today={today}
          detail={
            statusDefFor(catalogs, { projectId: task.project?.id, status: task.status }).kind === "blocked" ? (
              <p className="mt-1 text-sm text-status-red-fg">
                {task.blockedReason ?? "Blocked"}
                {task.blockedBy ? <span className="text-muted-foreground"> · Waiting on {task.blockedBy}</span> : null}
              </p>
            ) : task.nextAction ? (
              <p className="mt-1 text-sm text-muted-foreground">Next: {task.nextAction}</p>
            ) : null
          }
        />
      ))}
    </ul>
  );
}

/** Days since anything changed on the task, from its ISO `updatedAt`. */
const quietDays = (task: ReportTask) => Math.max(0, Math.floor((Date.now() - Date.parse(task.updatedAt)) / 86_400_000));

/** Stalled: in progress but untouched for a week or more, the quietest first, with how long it has sat. */
export function StalledList({ catalogs, tasks, today }: { catalogs: StatusCatalogs; tasks: ReportTask[]; today: string }) {
  if (tasks.length === 0) return <PanelEmpty>Nothing in progress has gone quiet.</PanelEmpty>;
  return (
    <ul className="divide-y">
      {tasks.map((task) => (
        <OpenRow
          key={task.id}
          catalogs={catalogs}
          task={task}
          today={today}
          detail={
            <p className="mt-1 text-sm text-status-amber-fg">
              No change for {quietDays(task)} days
              {task.nextAction ? <span className="text-muted-foreground"> · Next: {task.nextAction}</span> : null}
            </p>
          }
        />
      ))}
    </ul>
  );
}
