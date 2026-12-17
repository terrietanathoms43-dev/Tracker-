import { cn } from "cn";
import { DeleteTaskButton } from "./delete-task-button";
import { CheckCircle2, Clock, Flag, OctagonAlert, Repeat } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Markdown } from "@/components/markdown";
import { RelativeTime } from "@/components/relative-time";
import { StatusIcon } from "@/components/status-badge";
import type { PendingDueChange } from "@/lib/dal/due-changes";
import { describeRecurrence } from "@/lib/recurrence";
import { isClosedWithoutCompletion, statusDef, TONE_CLASSES, type StatusCatalog } from "@/lib/statuses";
import { closerHeldMessage, closerReadyMessage } from "@/lib/tasks/closer";
import { nameOf } from "@/lib/tasks/people";
import { incompletePolicyCount } from "@/lib/tasks/policy-checklist";
import type { EvidenceLink, GoalOption, TaskAbilities, TaskDetail } from "@/lib/tasks/types";
import { PriorityGlyph } from "@/components/priority-glyph";
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS } from "@/lib/constants";
import { EvidenceChips } from "../evidence-chips";
import { PolicyChecklist } from "../policy-checklist";
import { ApprovalChain, ProposalStrip } from "../proposal-strip";
import { LocalStrip } from "../send-local";
import { GroupField } from "../task-group";
import { DescriptionEditor, GoalEditor, PickEditor, ProjectEditor, RecurrenceEditor, TimeEditor } from "./detail-editors";
import { PendingDueChangeCard } from "./due-change";
import { EditProgressButton } from "./inline-update";
import { AddLink } from "./add-link";
import { ApprovalActions, UnblockButton } from "./resume-actions";

// The task page's main card and its sidebar (2026-12-05 layout; the 2026-11-30 single card split in two): down the main
// column, the strip for a state that needs someone, the guidelines, the description and the evidence; in the sidebar
// on the right, where the work stopped and the administrative facts (assignees, priority, due, project, goal, group,
// then the rarer ones) with their controls. Title and status are in the header.

/** The strip at the top of the card for the states that need someone: local, a proposal, blocked, awaiting approval, or closed. */
function StatusStrip({
  statuses,
  detail,
  abilities,
  localChain,
  timeZone,
  now,
}: {
  statuses: StatusCatalog;
  detail: TaskDetail;
  abilities: TaskAbilities;
  localChain: string[];
  timeZone: string;
  now: Date;
}) {
  const status = statusDef(statuses, detail.status);
  if (detail.proposalStatus === "local") {
    // On a local task the edit right is the maker's alone, so it doubles as "your own local task".
    return <LocalStrip taskId={detail.id} needsSignOff={detail.needsSignOff} chain={localChain} mine={abilities.edit} />;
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
        {abilities.progress ? <UnblockButton taskId={detail.id} projectId={detail.project?.id} /> : null}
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
        {abilities.approve ? (
          <ApprovalActions
            taskId={detail.id}
            openComments={detail.openComments}
            commentsWaitingOnTasks={detail.commentsWaitingOnTasks}
            incompletePolicies={incompletePolicyCount(detail.policyChecklist)}
           projectId={detail.project?.id} />
        ) : null}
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

/** One supporting fact in the sidebar: a small label over its value or control. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1 py-2">
      <dt className="text-[12px] font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </div>
  );
}

const link = "text-link underline-offset-4 hover:underline";
const picker = "h-8 w-full text-[13px]";
const CARD = "min-w-0 overflow-hidden rounded-xl border bg-card";
const CARD_HEADING = "border-b px-4 py-2.5 text-[13px] font-semibold";

/** Keeps the task's current choice in a picker even when it is no longer offered (an archived project). */
function withCurrent<T extends { id: string }>(options: T[], current: T | null): T[] {
  return current && !options.some((option) => option.id === current.id) ? [current, ...options] : options;
}

/**
 * The main card of the task page (2026-12-05 layout: the work itself flows down the main column): the strip for a
 * state that needs someone, the guidelines it is held to (a closer's goal, the policy checklist), the description and
 * the evidence. Who it is with and the rest of its facts are in the sidebar (TaskSidebar).
 */
export function TaskOverview({
  detail,
  links,
  removableLinks,
  abilities,
  statuses,
  localChain = [],
  timeZone,
  now,
  evidenceLimit,
}: {
  detail: TaskDetail;
  links: EvidenceLink[];
  removableLinks: string[];
  abilities: TaskAbilities;
  statuses: StatusCatalog;
  /** A local task: who would sign each step if it were sent now (empty when it would be published). */
  localChain?: string[];
  timeZone: string;
  now: Date;
  /** How many links one "Add link" attaches (the workspace's limit). */
  evidenceLimit?: number;
}) {
  const status = statusDef(statuses, detail.status);
  const closed = status.closed;
  // Evidence without an update (2026-12-15): added here, beside the links, not from the Update progress window.
  const canAddEvidence = abilities.progress && (detail.proposalStatus === null || detail.proposalStatus === "approved");
  const guidelines = detail.policyChecklist.length > 0 || (!closed && detail.goalCloser && detail.goal !== null);
  return (
    <section aria-label="About this task" className={CARD} data-task-overview>
      <StatusStrip statuses={statuses} detail={detail} abilities={abilities} localChain={localChain} timeZone={timeZone} now={now} />
      <div className="grid min-w-0 gap-5 px-5 py-5 md:px-6">
        {guidelines ? (
          <div className="grid min-w-0 gap-3" data-task-guidelines>
            {!closed && detail.goalCloser && detail.goal ? (
              <Link href={`/goals/${detail.goal.id}`} className="flex items-center gap-2 rounded-md text-[13px] text-primary underline-offset-4 hover:underline" data-closer-status>
                <Flag className="size-4 shrink-0" aria-hidden />
                {detail.closerWaitsFor > 0 ? closerHeldMessage(detail.closerWaitsFor, detail.goal.title) : closerReadyMessage(detail.goal.title)}
              </Link>
            ) : null}
            <PolicyChecklist taskId={detail.id} items={detail.policyChecklist} editable={abilities.progress && status.kind !== "awaiting_approval" && !closed} />
          </div>
        ) : null}

        <div className="grid min-w-0 gap-2">
          <h2 className="text-[13px] font-medium text-muted-foreground">Description</h2>
          <DescriptionEditor key={detail.description ?? ""} taskId={detail.id} description={detail.description} editable={abilities.edit} />
        </div>

        {links.length > 0 || canAddEvidence ? (
          <div className="grid min-w-0 gap-1.5" data-task-evidence>
            <p className="text-[13px] font-medium text-muted-foreground">Evidence</p>
            {links.length > 0 ? <EvidenceChips taskId={detail.id} links={links} removable={removableLinks} /> : null}
            {canAddEvidence ? (
              <div className="-ml-2 flex flex-wrap items-center">
                <AddLink taskId={detail.id} max={evidenceLimit} />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/**
 * The task page's sidebar (2026-12-05): where the work stands (next action, latest progress, who updated it last, and
 * the small Edit that opens Update progress), then the administrative facts and their controls: priority, due, project,
 * goal and group (assignees are in the header beside the status since 2026-12-15),
 * then the rarer ones (repeat, approver, sign-off, created). Editors get inline controls; everyone else reads text.
 */
export function TaskSidebar({
  detail,
  abilities,
  statuses,
  canGroup = false,
  canUpdate = false,
  dueChange = null,
  viewerId,
  viewerIsAdmin = false,
  projects,
  pinnedProjects,
  goals,
  today,
  timeZone,
  now,
  canDelete = false,
}: {
  detail: TaskDetail;
  abilities: TaskAbilities;
  statuses: StatusCatalog;
  /** Whether the viewer may put this task in a group: an editor, on a live top-level task that is not a goal's closer. */
  canGroup?: boolean;
  /** Whether the page has the Update progress area, which the Latest progress card's Edit opens. */
  canUpdate?: boolean;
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
  /** Whether the viewer may delete this task (canDeleteTask, never a goal's closer): the button under Details. */
  canDelete?: boolean;
}) {
  const edit = abilities.edit;
  const status = statusDef(statuses, detail.status);
  const closed = status.closed;
  const proposal = detail.proposalStatus === "pending" || detail.proposalStatus === "declined";
  const local = detail.proposalStatus === "local";
  // A sub-task lives where its parent lives (2026-11-08 log): its project and goal are read here, changed on the parent.
  // A goal's "Everything completed" task stays with its goal (2026-11-09 log), and it is the goal that repeats.
  const canPlace = edit && detail.parent === null && !detail.goalCloser;
  // The task's own goal stays offered even when it is no longer active (the picker needs it to show the name).
  const goalChoices = withCurrent(goals, detail.goal ? { ...detail.goal, projectId: detail.project?.id ?? "" } : null);
  return (
    <>
      <section aria-labelledby="where-it-stands-heading" className={CARD} data-where-it-stands>
        <div className={cn(CARD_HEADING, "flex items-center justify-between gap-2")}>
          <h2 id="where-it-stands-heading">Latest progress</h2>
          {canUpdate ? <EditProgressButton /> : null}
        </div>
        <div className="grid min-w-0 gap-3 px-4 py-3">
          <div className="grid gap-0.5">
            <p className="text-[12px] font-medium text-muted-foreground">Next action</p>
            {detail.nextAction ? (
              <p className="text-[15px] leading-snug font-semibold break-words whitespace-pre-line">{detail.nextAction}</p>
            ) : (
              <p className="text-[13px] text-muted-foreground">
                {local
                  ? detail.needsSignOff
                    ? edit
                      ? "Work starts once it is sent for sign-off and signed."
                      : "Work starts once its maker sends it for sign-off and it is signed."
                    : edit
                      ? "Work starts once it is published."
                      : "Work starts once its maker publishes it."
                  : proposal
                    ? "Work starts once the proposal is signed off."
                    : closed
                      ? "Nothing left to do."
                      : abilities.progress
                        ? "No next action yet. Leave one with Edit so you know where to pick up."
                        : "No next action recorded yet."}
              </p>
            )}
          </div>
          <div className="grid gap-0.5">
            <p className="text-[12px] font-medium text-muted-foreground">Latest progress</p>
            {detail.latestProgress ? (
              <Markdown text={detail.latestProgress} className="gap-1.5 text-[13px] leading-relaxed" />
            ) : (
              <p className="text-[13px] text-muted-foreground">No progress recorded yet.</p>
            )}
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
      </section>

      <section aria-labelledby="task-details-heading" className={CARD} data-task-details-card>
        <h2 id="task-details-heading" className={CARD_HEADING}>
          Details
        </h2>
        {/* Small type, controls included: every button, input and select in the facts is the compact size. */}
        <dl className="grid min-w-0 divide-y px-4 py-1 text-[13px] [&_button]:h-8 [&_button]:text-[13px] [&_input]:h-8 [&_input]:text-[13px] [&_select]:h-8 [&_select]:text-[13px]" data-task-facts>
          <Fact label="Priority">
            {edit ? (
              <PickEditor
                taskId={detail.id}
                field="priority"
                label="Priority"
                value={detail.priority}
                options={[...TASK_PRIORITIES].reverse().map((priority) => ({
                  value: priority,
                  label: TASK_PRIORITY_LABELS[priority],
                }))}
                className="w-full"
              />
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <PriorityGlyph priority={detail.priority} />
                {TASK_PRIORITY_LABELS[detail.priority]}
              </span>
            )}
          </Fact>
          {/* The date itself is in the key controls strip under the title (2026-12-15); here the time of day and a change
              waiting for an admin. */}
          {(edit && detail.dueDate) || dueChange !== null ? (
            <Fact label={dueChange !== null && !(edit && detail.dueDate) ? "Due date change" : "Due time"}>
              <div className="grid min-w-0 gap-2">
                {edit && detail.dueDate ? <TimeEditor taskId={detail.id} time={detail.dueTime} /> : null}
                {dueChange !== null ? <PendingDueChangeCard change={dueChange} today={today} canDecide={viewerIsAdmin} canWithdraw={edit || dueChange.requestedBy.id === viewerId} /> : null}
              </div>
            </Fact>
          ) : null}
          <Fact label="Project">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {canPlace ? (
                <ProjectEditor taskId={detail.id} value={detail.project?.id ?? ""} options={withCurrent(projects, detail.project)} pinned={pinnedProjects} className={picker} />
              ) : detail.project ? null : (
                <span className="text-muted-foreground">Standalone task</span>
              )}
              {detail.project ? (
                <Link href={`/projects/${detail.project.id}`} className={cn(link, "min-w-0 break-words")}>
                  {canPlace ? "Open project" : detail.project.name}
                </Link>
              ) : null}
              {detail.parent !== null ? <span className="text-muted-foreground">Follows its parent task</span> : null}
              {detail.goalCloser ? <span className="text-muted-foreground">Follows its goal</span> : null}
            </div>
          </Fact>
          <Fact label="Goal">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {canPlace ? (
                <GoalEditor
                  taskId={detail.id}
                  value={detail.goal?.id ?? ""}
                  goals={goalChoices}
                  projects={withCurrent(projects, detail.project)}
                  projectId={detail.project?.id ?? ""}
                  className={picker}
                />
              ) : detail.goal ? null : (
                <span className="text-muted-foreground">No goal</span>
              )}
              {detail.goal ? (
                <Link href={`/goals/${detail.goal.id}`} className={cn(link, "min-w-0 break-words")}>
                  {canPlace ? "Open goal" : detail.goal.title}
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
          {edit && !detail.goalCloser && !(detail.parent && detail.fromComment?.task?.id === detail.parent.id) ? (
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
      </section>
      {canDelete ? <DeleteTaskButton task={{ id: detail.id, title: detail.title, proposal: detail.proposalStatus }} /> : null}
    </>
  );
}
