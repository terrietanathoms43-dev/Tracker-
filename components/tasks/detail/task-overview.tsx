import { cn } from "cn";
import { CheckCircle2, Clock, Flag, OctagonAlert, Repeat } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { RelativeTime } from "@/components/relative-time";
import { StatusIcon } from "@/components/status-badge";
import type { PendingDueChange } from "@/lib/dal/due-changes";
import { describeRecurrence, formatTime } from "@/lib/recurrence";
import { isClosedWithoutCompletion, statusDef, TONE_CLASSES, type StatusCatalog } from "@/lib/statuses";
import { closerHeldMessage, closerReadyMessage } from "@/lib/tasks/closer";
import { nameOf } from "@/lib/tasks/people";
import { incompletePolicyCount } from "@/lib/tasks/policy-checklist";
import type { EvidenceLink, GoalOption, TaskAbilities, TaskDetail } from "@/lib/tasks/types";
import { DueLabel } from "../due-label";
import { EvidenceChips } from "../evidence-chips";
import { PolicyChecklist } from "../policy-checklist";
import { ApprovalChain, ProposalStrip } from "../proposal-strip";
import { LocalStrip } from "../send-local";
import { GroupField } from "../task-group";
import { DescriptionEditor, GoalEditor, ProjectEditor, RecurrenceEditor, TimeEditor } from "./detail-editors";
import { DueChangeEditor, PendingDueChangeCard } from "./due-change";
import { ApprovalActions, UnblockButton } from "./resume-actions";

// The task page's one card under the header (2026-11-30; it replaces the Resume card and the Details card): the strip
// for a state that needs someone, the description, the supporting facts in small type (due, project, goal, group,
// then the rarer ones), the evidence, and where the work stopped. Status, assignees and priority are in the header.

/** The strip at the top of the card for the states that need someone: local, a proposal, blocked, awaiting approval, or closed. */
function StatusStrip({ statuses, detail, abilities, localChain, timeZone, now }: { statuses: StatusCatalog; detail: TaskDetail; abilities: TaskAbilities; localChain: string[]; timeZone: string; now: Date }) {
  const status = statusDef(statuses, detail.status);
  if (detail.proposalStatus === "local") {
    return <LocalStrip taskId={detail.id} needsSignOff={detail.needsSignOff} chain={localChain} />;
  }
  if (detail.proposalStatus === "pending" || detail.proposalStatus === "declined") {
    return <ProposalStrip taskId={detail.id} status={detail.proposalStatus} steps={detail.approvals} canDecide={abilities.decideProposal} canResubmit={abilities.edit} version={detail.updatedAt} />;
  }
  if (status.kind === "blocked") {
    return (
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-status-red-dot/30 bg-status-red-bg px-5 py-3 text-status-red-fg md:px-6">
        <OctagonAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 basis-48 text-base">
          <p className="break-words">
            <span className="font-medium">{status.label}</span>
            {detail.blockedReason ? ` · ${detail.blockedReason}` : ""}
          </p>
          {detail.blockedBy ? <p className="mt-0.5 text-[13px] opacity-80">Who or what unblocks it: {detail.blockedBy}</p> : null}
        </div>
        {abilities.progress ? <UnblockButton taskId={detail.id} /> : null}
      </div>
    );
  }
  if (status.kind === "awaiting_approval") {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-status-amber-dot/30 bg-status-amber-bg px-5 py-3 text-status-amber-fg md:px-6">
        <Clock className="size-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1 basis-48 text-base">
          <span className="font-medium">{status.label}</span>
          {detail.approver ? ` from ${nameOf(detail.approver)}` : ""}
        </p>
        {abilities.approve ? <ApprovalActions taskId={detail.id} openComments={detail.openComments} commentsWaitingOnTasks={detail.commentsWaitingOnTasks} incompletePolicies={incompletePolicyCount(detail.policyChecklist)} /> : null}
      </div>
    );
  }
  if (status.kind === "completed") {
    return (
      <div className="flex items-start gap-3 border-b border-status-green-dot/30 bg-status-green-bg px-5 py-3 text-base text-status-green-fg md:px-6">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0">
          <p className="font-medium">
            {status.label}
            {detail.completedAt ? " " : ""}
            {detail.completedAt ? <RelativeTime date={new Date(detail.completedAt)} timeZone={timeZone} now={now} /> : null}
          </p>
          {detail.completionSummary ? <p className="mt-0.5 break-words whitespace-pre-line opacity-90">{detail.completionSummary}</p> : null}
        </div>
      </div>
    );
  }
  if (isClosedWithoutCompletion(status)) {
    return (
      <div className={cn("flex items-start gap-3 border-b px-5 py-3 text-base md:px-6", TONE_CLASSES[status.tone].badge)}>
        <StatusIcon status={status} className="mt-0.5 text-current" />
        <p className="min-w-0 break-words">
          <span className="font-medium">{status.kind === "merged" ? (detail.rejectionReason ?? status.label) : status.label}</span>
          {status.kind !== "merged" && detail.rejectionReason ? ` · ${detail.rejectionReason}` : ""}
        </p>
      </div>
    );
  }
  return null;
}

/** One supporting fact in small type: the label, then the value or its control. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-1.5 sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-center sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </div>
  );
}

const link = "text-link underline-offset-4 hover:underline";
const picker = "h-8 w-full max-w-64 text-[13px]";

/** Keeps the task's current choice in a picker even when it is no longer offered (an archived project). */
function withCurrent<T extends { id: string }>(options: T[], current: T | null): T[] {
  return current && !options.some((option) => option.id === current.id) ? [current, ...options] : options;
}

/**
 * Everything about the task under its header, top down: the strip for a state that needs someone, the description,
 * the supporting facts (due, project, goal and group first; then repeat, approver, sign-off, created, started), the
 * evidence, then where the work stopped (next action, latest progress, who updated it last) and what holds it (a
 * closer's goal, the checklist). Open comments are warned of in the header, beside the status (2026-11-30). Editors get inline controls; everyone else reads text.
 */
export function TaskOverview({
  detail,
  links,
  removableLinks,
  abilities,
  statuses,
  localChain = [],
  canGroup = false,
  dueChange = null,
  viewerId,
  viewerIsAdmin = false,
  projects,
  pinnedProjects,
  goals,
  today,
  timeZone,
  now,
}: {
  detail: TaskDetail;
  links: EvidenceLink[];
  removableLinks: string[];
  abilities: TaskAbilities;
  statuses: StatusCatalog;
  /** A local task: who would sign each step if it were sent now (empty when it would be published). */
  localChain?: string[];
  /** Whether the viewer may put this task in a group: an editor, on a live top-level task that is not a goal's closer. */
  canGroup?: boolean;
  /** A due-date change waiting for an admin (2026-11-24 log), shown with the due date and the buttons the viewer may press. */
  dueChange?: PendingDueChange | null;
  viewerId: string;
  /** An admin decides due-date changes, and an admin's own change takes effect at once. */
  viewerIsAdmin?: boolean;
  projects: { id: string; name: string }[];
  /** The viewer's pinned projects, first in the picker. */
  pinnedProjects: string[];
  goals: GoalOption[];
  today: string;
  timeZone: string;
  now: Date;
}) {
  const edit = abilities.edit;
  const status = statusDef(statuses, detail.status);
  const closed = status.closed;
  const live = detail.proposalStatus === null || detail.proposalStatus === "approved";
  const proposal = detail.proposalStatus === "pending" || detail.proposalStatus === "declined";
  const local = detail.proposalStatus === "local";
  // A sub-task lives where its parent lives (2026-11-08 log): its project and goal are read here, changed on the parent.
  // A goal's "Everything completed" task stays with its goal (2026-11-09 log), and it is the goal that repeats.
  const canPlace = edit && detail.parent === null && !detail.goalCloser;
  // The task's own goal stays offered even when it is no longer active (the picker needs it to show the name).
  const goalChoices = withCurrent(goals, detail.goal ? { ...detail.goal, projectId: detail.project?.id ?? "" } : null);
  return (
    <section aria-label="About this task" className="min-w-0 overflow-hidden rounded-xl border bg-card" data-task-overview>
      <StatusStrip statuses={statuses} detail={detail} abilities={abilities} localChain={localChain} timeZone={timeZone} now={now} />
      <div className="grid min-w-0 gap-4 px-5 py-5 md:px-6">
        <DescriptionEditor key={detail.description ?? ""} taskId={detail.id} description={detail.description} editable={edit} />

        {/* Small type, controls included: every button, input and select in the facts is the compact size. */}
        <dl
          className="min-w-0 border-t pt-2 text-[13px] [&_button]:h-8 [&_button]:text-[13px] [&_input]:h-8 [&_input]:text-[13px] [&_select]:h-8 [&_select]:text-[13px]"
          data-task-facts
        >
          <Fact label="Due">
            <div className="grid min-w-0 gap-2">
              {edit ? (
                <div className="flex flex-wrap items-center gap-2">
                  <DueChangeEditor key={detail.dueDate ?? ""} taskId={detail.id} due={detail.dueDate} today={today} immediate={viewerIsAdmin || !live} waiting={dueChange !== null} repeats={detail.recurrence !== null} />
                  {detail.dueDate ? <TimeEditor taskId={detail.id} time={detail.dueTime} /> : null}
                </div>
              ) : detail.dueDate ? (
                <span>
                  <DueLabel due={detail.dueDate} today={today} status={status} />
                  {detail.dueTime ? ` · ${formatTime(detail.dueTime)}` : ""}
                </span>
              ) : (
                <span className="text-muted-foreground">No due date</span>
              )}
              {dueChange !== null ? <PendingDueChangeCard change={dueChange} today={today} canDecide={viewerIsAdmin} canWithdraw={edit || dueChange.requestedBy.id === viewerId} /> : null}
            </div>
          </Fact>
          <Fact label="Project">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {canPlace ? (
                <ProjectEditor taskId={detail.id} value={detail.project?.id ?? ""} options={withCurrent(projects, detail.project)} pinned={pinnedProjects} className={picker} />
              ) : detail.project ? null : (
                <span className="text-muted-foreground">Standalone task</span>
              )}
              {detail.project ? (
                <Link href={`/projects/${detail.project.id}`} className={cn(link, "min-w-0 break-words")}>
                  {canPlace ? "Open" : detail.project.name}
                </Link>
              ) : null}
              {detail.parent !== null ? <span className="text-muted-foreground">Follows its parent task</span> : null}
              {detail.goalCloser ? <span className="text-muted-foreground">Follows its goal</span> : null}
            </div>
          </Fact>
          <Fact label="Goal">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {canPlace ? (
                <GoalEditor taskId={detail.id} value={detail.goal?.id ?? ""} goals={goalChoices} projects={withCurrent(projects, detail.project)} projectId={detail.project?.id ?? ""} className={picker} />
              ) : detail.goal ? null : (
                <span className="text-muted-foreground">No goal</span>
              )}
              {detail.goal ? (
                <Link href={`/goals/${detail.goal.id}`} className={cn(link, "min-w-0 break-words")}>
                  {canPlace ? "Open" : detail.goal.title}
                </Link>
              ) : null}
              {detail.goalCloser ? <span className="text-muted-foreground">Completing this task marks the goal achieved</span> : null}
            </div>
          </Fact>
          {detail.group !== null || canGroup ? (
            <Fact label="Group">
              <GroupField taskId={detail.id} title={detail.title} group={detail.group} canGroup={canGroup} />
            </Fact>
          ) : null}
          {edit && !detail.goalCloser ? (
            <Fact label="Repeat">
              <RecurrenceEditor key={JSON.stringify(detail.recurrence)} taskId={detail.id} recurrence={detail.recurrence} dueDate={detail.dueDate} />
            </Fact>
          ) : detail.recurrence ? (
            <Fact label="Repeat">
              <span className="inline-flex items-center gap-1.5">
                <Repeat className="size-3.5 text-muted-foreground" aria-hidden />
                {describeRecurrence(detail.recurrence, detail.dueDate)}
              </span>
            </Fact>
          ) : null}
          {detail.approver ? <Fact label="Approver">{nameOf(detail.approver)}</Fact> : null}
          {detail.approvals.length > 0 ? (
            <Fact label="Sign-off">
              <ApprovalChain steps={detail.approvals} currentId={detail.approvals.find((step) => step.decision === null)?.id ?? null} />
            </Fact>
          ) : null}
          <Fact label={detail.proposalStatus && detail.proposalStatus !== "local" ? "Proposed" : "Created"}>
            <span className="text-muted-foreground">
              by <span className="text-foreground">{nameOf(detail.creator)}</span> · <RelativeTime date={new Date(detail.createdAt)} timeZone={timeZone} now={now} />
              {detail.startedAt ? (
                <>
                  {" "}
                  · started <RelativeTime date={new Date(detail.startedAt)} timeZone={timeZone} now={now} />
                </>
              ) : null}
            </span>
          </Fact>
        </dl>

        {links.length > 0 ? (
          <div className="grid min-w-0 gap-1.5" data-task-evidence>
            <p className="text-[13px] font-medium text-muted-foreground">Evidence</p>
            <EvidenceChips taskId={detail.id} links={links} removable={removableLinks} />
          </div>
        ) : null}

        <div className="grid min-w-0 gap-3 rounded-lg bg-muted/50 px-4 py-3" data-where-it-stands>
          <div className="grid gap-0.5">
            <p className="text-[12px] font-medium text-muted-foreground">Next action</p>
            {detail.nextAction ? (
              <p className="text-base leading-snug font-semibold break-words whitespace-pre-line">{detail.nextAction}</p>
            ) : (
              <p className="text-[13px] text-muted-foreground">
                {local
                  ? detail.needsSignOff
                    ? "Work starts once it is sent for sign-off and signed."
                    : "Work starts once it is published."
                  : proposal
                    ? "Work starts once the proposal is signed off."
                    : closed
                      ? "Nothing left to do."
                      : abilities.progress
                        ? "No next action yet. Leave one with Update progress so you know where to pick up."
                        : "No next action recorded yet."}
              </p>
            )}
          </div>
          <div className="grid gap-0.5">
            <p className="text-[12px] font-medium text-muted-foreground">Latest progress</p>
            {detail.latestProgress ? <p className="text-[13px] leading-relaxed break-words whitespace-pre-line">{detail.latestProgress}</p> : <p className="text-[13px] text-muted-foreground">No progress recorded yet.</p>}
          </div>
          <p className="text-[12px] text-muted-foreground">
            {detail.lastUpdate ? (
              <>
                Updated by {nameOf(detail.lastUpdate.author)} · <RelativeTime date={new Date(detail.lastUpdate.at)} timeZone={timeZone} now={now} />
              </>
            ) : (
              "No updates yet."
            )}
          </p>
        </div>

        {!closed && detail.goalCloser && detail.goal ? (
          <Link href={`/goals/${detail.goal.id}`} className="flex items-center gap-2 rounded-md text-[13px] text-primary underline-offset-4 hover:underline" data-closer-status>
            <Flag className="size-4 shrink-0" aria-hidden />
            {detail.closerWaitsFor > 0 ? closerHeldMessage(detail.closerWaitsFor, detail.goal.title) : closerReadyMessage(detail.goal.title)}
          </Link>
        ) : null}
        <PolicyChecklist taskId={detail.id} items={detail.policyChecklist} editable={abilities.progress && status.kind !== "awaiting_approval" && !closed} />
      </div>
    </section>
  );
}
