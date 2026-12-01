import { cn } from "cn";
import { CheckCircle2, Clock, Flag, MessageSquareWarning, OctagonAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { RelativeTime } from "@/components/relative-time";
import { StatusIcon } from "@/components/status-badge";
import { LIMITS } from "@/lib/limits";
import { isClosedWithoutCompletion, statusDef, TONE_CLASSES, type StatusCatalog } from "@/lib/statuses";
import { closerHeldMessage, closerReadyMessage } from "@/lib/tasks/closer";
import { incompletePolicyCount } from "@/lib/tasks/policy-checklist";
import { nameOf } from "@/lib/tasks/people";
import type { EvidenceLink, TaskAbilities, TaskDetail, UpdateContext } from "@/lib/tasks/types";
import { EvidenceChips } from "../evidence-chips";
import { ProposalStrip } from "../proposal-strip";
import { LocalStrip } from "../send-local";
import { AddLink } from "./add-link";
import { InlineUpdate } from "./inline-update";
import { ApprovalActions, UnblockButton } from "./resume-actions";

// The Resume card: where a task stands, first on its page.

function Label({ children }: { children: ReactNode }) {
  return <p className="text-[13px] font-medium text-muted-foreground">{children}</p>;
}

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
          <p>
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
          {detail.completionSummary ? <p className="mt-0.5 whitespace-pre-line opacity-90">{detail.completionSummary}</p> : null}
        </div>
      </div>
    );
  }
  if (isClosedWithoutCompletion(status)) {
    return (
      <div className={cn("flex items-start gap-3 border-b px-5 py-3 text-base md:px-6", TONE_CLASSES[status.tone].badge)}>
        <StatusIcon status={status} className="mt-0.5 text-current" />
        <p>
          <span className="font-medium">{status.kind === "merged" ? (detail.rejectionReason ?? status.label) : status.label}</span>
          {status.kind !== "merged" && detail.rejectionReason ? ` · ${detail.rejectionReason}` : ""}
        </p>
      </div>
    );
  }
  return null;
}

/**
 * The Resume card (docs/PLAN.md §5, apex-ux §2), first on the task page: what happens next (largest type on the
 * page), what happened last, what is in the way, the proof, who updated it and when, and the form to add the
 * next update. An interrupted task can be picked up without reading its history.
 */
export function ResumeCard({
  detail,
  links,
  removableLinks,
  abilities,
  updateContext,
  statuses,
  localChain = [],
  timeZone,
  now,
}: {
  detail: TaskDetail;
  links: EvidenceLink[];
  removableLinks: string[];
  abilities: TaskAbilities;
  /** Present when the viewer may update progress: the inline form's context. */
  updateContext: UpdateContext | null;
  statuses: StatusCatalog;
  /** A local task: who would sign each step if it were sent now (empty when it would be published). */
  localChain?: string[];
  timeZone: string;
  now: Date;
}) {
  const closed = statusDef(statuses, detail.status).closed;
  const proposal = detail.proposalStatus === "pending" || detail.proposalStatus === "declined";
  const local = detail.proposalStatus === "local";
  return (
    <section aria-label="Where this task stands" className="overflow-hidden rounded-xl border bg-card">
      <StatusStrip statuses={statuses} detail={detail} abilities={abilities} localChain={localChain} timeZone={timeZone} now={now} />
      <div className="grid gap-5 px-5 py-5 md:px-6">
        <div className="grid gap-1.5">
          <Label>Next action</Label>
          {detail.nextAction ? (
            <p className="text-lg leading-snug font-semibold whitespace-pre-line">{detail.nextAction}</p>
          ) : (
            <p className="text-base text-muted-foreground">
              {local
                ? detail.needsSignOff
                  ? "Work starts once it is sent for sign-off and signed."
                  : "Work starts once it is published."
                : proposal
                  ? "Work starts once the proposal is signed off."
                  : closed
                    ? "Nothing left to do."
                    : abilities.progress
                      ? "No next action yet. Leave one below so you know where to pick up."
                      : "No next action recorded yet."}
            </p>
          )}
        </div>
        <div className="grid gap-1.5">
          <Label>Latest progress</Label>
          {detail.latestProgress ? (
            <p className="text-base leading-relaxed whitespace-pre-line">{detail.latestProgress}</p>
          ) : (
            <p className="text-base text-muted-foreground">No progress recorded yet.</p>
          )}
        </div>
        {links.length > 0 ? (
          <div className="grid gap-1.5">
            <Label>Evidence</Label>
            <EvidenceChips taskId={detail.id} links={links} removable={removableLinks} />
          </div>
        ) : null}
        {!closed && detail.openComments > 0 ? (
          <a href="#history-heading" className="flex items-center gap-2 rounded-md text-[13px] text-status-amber-fg underline-offset-4 hover:underline">
            <MessageSquareWarning className="size-4 shrink-0" aria-hidden />
            {detail.openComments === 1 ? "1 open comment" : `${detail.openComments} open comments`} to resolve before this task can be completed
            {detail.commentsWaitingOnTasks > 0
              ? ` (${detail.commentsWaitingOnTasks === detail.openComments ? (detail.openComments === 1 ? "it waits" : "they wait") : `${detail.commentsWaitingOnTasks} of them ${detail.commentsWaitingOnTasks === 1 ? "waits" : "wait"}`} for a task made from the comment)`
              : ""}
          </a>
        ) : null}
        {!closed && detail.goalCloser && detail.goal ? (
          <Link href={`/goals/${detail.goal.id}`} className="flex items-center gap-2 rounded-md text-[13px] text-primary underline-offset-4 hover:underline" data-closer-status>
            <Flag className="size-4 shrink-0" aria-hidden />
            {detail.closerWaitsFor > 0 ? closerHeldMessage(detail.closerWaitsFor, detail.goal.title) : closerReadyMessage(detail.goal.title)}
          </Link>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="text-[13px] text-muted-foreground">
            {detail.lastUpdate ? (
              <>
                Updated by {nameOf(detail.lastUpdate.author)} · <RelativeTime date={new Date(detail.lastUpdate.at)} timeZone={timeZone} now={now} />
              </>
            ) : (
              "No updates yet."
            )}
          </p>
          {abilities.progress ? <AddLink taskId={detail.id} max={updateContext?.evidenceLimit ?? LIMITS.evidenceLinks} /> : null}
        </div>
      </div>
      {updateContext && !proposal && !local ? <InlineUpdate context={updateContext} fresh={detail.lastUpdate === null} /> : null}
    </section>
  );
}
