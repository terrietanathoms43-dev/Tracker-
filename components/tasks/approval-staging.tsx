"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { cn } from "cn";
import { Check, ChevronDown, ClipboardCheck, ExternalLink, MessageSquareWarning, ShieldCheck, Undo2 } from "lucide-react";
import { decideProposal } from "@/actions/proposals";
import { changeStatus } from "@/actions/tasks";
import { Field } from "@/components/field";
import { useStatusCatalogs } from "@/components/status-catalog";
import { PriorityGlyph } from "@/components/priority-glyph";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { ProposalListItem } from "@/lib/dal/approvals";
import type { ApprovalStagingTask } from "@/lib/dal/tasks";
import { LIMITS } from "@/lib/limits";
import { backToWorkTarget, catalogOf, keyOfKind } from "@/lib/statuses";
import { describeAssignees } from "@/lib/tasks/assignees";
import { nameOf } from "@/lib/tasks/people";
import { incompletePolicyCount, incompletePoliciesMessage } from "@/lib/tasks/policy-checklist";
import { APPROVAL_NOTE_REQUIRED, openCommentsMessage } from "@/lib/tasks/transitions";
import { toastResult } from "@/lib/toast-result";
import { FOLD_ALL_EVENT, type FoldAllDetail } from "./fold-all";

// "Waiting for approval" (Home's Overview and the List tab, 2026-12-06): everything that waits for someone's
// signature, in one section. Two kinds sit in it:
//  - proposals: tasks submitted for sign-off (a goal's or project's chain, a stakeholder's task). The people whose
//    step is up, and admins, sign from here at once (decideProposal, which records who signed); declining needs a
//    note, so it stays on the Proposals page.
//  - finished work in Awaiting approval, with the facts (progress, summary, evidence, open comments, policy checks)
//    in front of the Approve button, so nothing is approved on a hunch. Its named approver, or a leader, approves
//    with a sign-off note (the server requires one) or sends it back.
// Everyone who works in the workspace sees the section, narrowed by the navigation's project; the buttons only show
// to those who may use them. Its header folds it, and the List tab's Collapse all / Expand all reach it too.

function ProposalCard({ item, pending, onApprove }: { item: ProposalListItem; pending: boolean; onApprove: () => void }) {
  const step = item.current;
  const who = step === null ? null : step.users.length === 0 ? "any leader" : step.users.map((person) => nameOf(person)).join(" or ");
  return (
    <div className="p-4 transition-colors hover:bg-muted/20" data-approval-proposal={item.id}>
      <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-start @2xl:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/tasks/${item.id}`} className="text-base font-semibold text-foreground hover:underline">
              {item.title}
            </Link>
            <PriorityGlyph priority={item.priority} className="relative" />
            <span className="inline-flex items-center gap-1 rounded-md bg-status-amber-bg px-2 py-0.5 text-[11px] font-medium text-status-amber-fg">
              <ClipboardCheck className="size-3" aria-hidden />
              Waiting for sign-off
            </span>
            {item.project ? <span className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">{item.project.name}</span> : null}
            {item.goal ? (
              <Link href={`/goals/${item.goal.id}`} className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground hover:underline">
                Goal: {item.goal.title}
              </Link>
            ) : null}
          </div>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            Proposed by <span className="font-medium text-foreground">{nameOf(item.proposer)}</span>
            {step ? ` · step ${step.position} of ${item.steps.length}, waiting for ${who}` : ""}
            {item.dueDate ? ` · Due ${item.dueDate}` : ""}
          </p>
          {item.description ? <p className="mt-2 line-clamp-3 text-[13px] whitespace-pre-wrap text-foreground">{item.description}</p> : null}
        </div>
        <div className="flex items-center gap-2 @2xl:shrink-0">
          <Button asChild size="sm" variant="outline">
            <Link href="/proposals">{item.canDecide ? "Decline…" : "Open Proposals"}</Link>
          </Button>
          {item.canDecide ? (
            <Button size="sm" disabled={pending} onClick={onApprove} data-approve-proposal>
              <Check className="size-3.5" aria-hidden />
              {pending ? "Approving…" : "Approve"}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function ApprovalStaging({ tasks, proposals = [], hideWhenEmpty = false, limit }: { tasks: ApprovalStagingTask[]; proposals?: ProposalListItem[]; hideWhenEmpty?: boolean; limit?: number }) {
  const [sendingBack, setSendingBack] = useState<ApprovalStagingTask | null>(null);
  const [approving, setApproving] = useState<ApprovalStagingTask | null>(null);
  const [note, setNote] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [folded, setFolded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const catalogs = useStatusCatalogs();
  const [, startTransition] = useTransition();

  useEffect(() => {
    const onFoldAll = (event: Event) => setFolded((event as CustomEvent<FoldAllDetail>).detail.folded);
    window.addEventListener(FOLD_ALL_EVENT, onFoldAll);
    return () => window.removeEventListener(FOLD_ALL_EVENT, onFoldAll);
  }, []);

  const handleApproveProposal = (item: ProposalListItem) => {
    setPendingId(item.id);
    startTransition(async () => {
      toastResult(await decideProposal({ taskId: item.id, decision: "approved", seen: item.updatedAt }));
      setPendingId(null);
    });
  };

  const handleApprove = () => {
    if (!approving || note.trim() === "") return;
    const taskId = approving.id;
    setPendingId(taskId);
    startTransition(async () => {
      const ok = toastResult(await changeStatus({ taskId, status: keyOfKind(catalogOf(catalogs, approving.project?.id), "completed") ?? "completed", via: "approve", note: note.trim() }));
      if (ok) {
        setApproving(null);
        setNote("");
      }
      setPendingId(null);
    });
  };

  const handleSendBack = () => {
    if (!sendingBack || note.trim() === "") return;
    const taskId = sendingBack.id;
    setPendingId(taskId);
    startTransition(async () => {
      const ok = toastResult(await changeStatus({ taskId, status: backToWorkTarget(catalogOf(catalogs, sendingBack.project?.id)), via: "send_back", note: note.trim() }));
      if (ok) {
        setSendingBack(null);
        setNote("");
      }
      setPendingId(null);
    });
  };

  const count = tasks.length + proposals.length;
  // A `limit` keeps the first few rows (My Work: ~5); "Show all" expands the rest in place.
  const capped = limit !== undefined && !showAll && count > limit;
  const shownProposals = capped ? proposals.slice(0, limit) : proposals;
  const shownTasks = capped ? tasks.slice(0, Math.max(0, limit - shownProposals.length)) : tasks;
  if (count === 0) {
    if (hideWhenEmpty) return null;
    return (
      <div className="flex items-center gap-3 rounded-lg border bg-card p-4 text-[13px] text-muted-foreground" data-approval-section="empty">
        <ShieldCheck className="size-5 shrink-0 text-status-green-dot" aria-hidden />
        <div>
          <span className="font-medium text-foreground">Nothing is waiting for approval.</span> Tasks submitted for sign-off and work sent for approval show up here.
        </div>
      </div>
    );
  }

  return (
    <section aria-labelledby="approval-section-heading" className="@container overflow-hidden rounded-lg border bg-card" data-approval-section>
      <h2 id="approval-section-heading" className={cn("border-b transition-[border-color] duration-300", folded && "border-b-transparent")}>
        <button
          type="button"
          aria-expanded={!folded}
          onClick={() => setFolded((value) => !value)}
          title={folded ? "Show what is waiting" : "Hide what is waiting"}
          className="flex w-full flex-wrap items-center gap-2 px-4 py-2.5 text-left transition-colors outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          data-approval-fold
        >
          <ShieldCheck className="size-4 text-status-amber-dot" aria-hidden />
          <span className="text-base font-semibold">Waiting for approval</span>
          <span className="rounded-md bg-status-amber-bg px-2 py-0.5 text-xs font-semibold text-status-amber-fg tabular-nums">{count}</span>
          <span className="ml-auto hidden text-[12px] font-normal text-muted-foreground sm:inline">Read the evidence before signing off</span>
          <ChevronDown className={cn("ml-auto size-4 sm:ml-0 text-muted-foreground transition-transform duration-200", folded && "-rotate-90")} aria-hidden />
        </button>
      </h2>

      {/* The same glide as the List's sections: height to nothing and a fade; inert while folded. */}
      <div className={cn("grid transition-[grid-template-rows,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none", folded ? "grid-rows-[0fr] opacity-0 duration-300" : "grid-rows-[1fr] duration-[450ms]")} inert={folded || undefined}>
        <div className="min-h-0 divide-y overflow-hidden">
          {shownProposals.map((item) => (
            <ProposalCard key={item.id} item={item} pending={pendingId === item.id} onApprove={() => handleApproveProposal(item)} />
          ))}
          {shownTasks.map((task) => {
            const isPending = pendingId === task.id;
            const held = task.openComments > 0;
            const missingPolicies = incompletePolicyCount(task.policyChecklist);

            return (
        <div key={task.id} className="p-4 transition-colors hover:bg-muted/20" data-approval-task={task.id}>
          <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-start @2xl:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/tasks/${task.id}`} className="text-base font-semibold text-foreground hover:underline">
                  {task.title}
                </Link>
                <PriorityGlyph priority={task.priority} className="relative" />
                {/* What the decision touches: the project and the goal the task serves. */}
                {task.project ? <span className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">{task.project.name}</span> : null}
                {task.goal ? (
                  <Link href={`/goals/${task.goal.id}`} className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground hover:underline">
                    Goal: {task.goal.title}
                  </Link>
                ) : null}
              </div>

              <p className="mt-0.5 text-[12px] text-muted-foreground">
                Assigned: <span className="font-medium text-foreground">{describeAssignees(task.assignees)}</span>
                {task.dueDate ? ` · Due ${task.dueDate}` : ""}
              </p>

              <div className="mt-3 rounded-md border border-border/80 bg-muted/40 p-3 text-[13px]">
                <div className="text-[12px] font-semibold text-muted-foreground">Delivered work and progress</div>
                <div className="mt-1 whitespace-pre-wrap text-foreground">{task.completionSummary || task.latestProgress || "No written progress summary provided."}</div>
                {task.nextAction ? (
                  <div className="mt-2 text-[12px] text-muted-foreground">
                    <span className="font-medium text-foreground">Next action:</span> {task.nextAction}
                  </div>
                ) : null}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <span className="text-[12px] font-medium text-muted-foreground">Evidence:</span>
                {task.evidence.length === 0 ? (
                  <span className="text-[12px] text-muted-foreground italic">No evidence links attached</span>
                ) : (
                  task.evidence.map((link, idx) => (
                    <a
                      key={idx}
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-foreground shadow-2xs hover:bg-accent"
                    >
                      <ExternalLink className="size-3 text-muted-foreground" aria-hidden />
                      <span>{link.label || link.url}</span>
                    </a>
                  ))
                )}
              </div>

              {task.policyChecklist.length > 0 ? (
                <div className="mt-2.5 rounded-md border bg-background p-3 text-[12px]" aria-label="Required policy checks">
                  <div className="mb-1 font-semibold">Policy checks · {task.policyChecklist.length - missingPolicies} of {task.policyChecklist.length} met</div>
                  <ul className="grid gap-1">
                    {task.policyChecklist.map((item) => <li key={item.id} className={item.checkedAt ? "text-muted-foreground" : "font-medium text-status-awaiting-fg"}>{item.checkedAt ? "✓" : "○"} {item.label}</li>)}
                  </ul>
                </div>
              ) : null}
              {held ? (
                <Link href={`/tasks/${task.id}#history-heading`} className="mt-2.5 inline-flex items-center gap-1.5 text-[13px] font-medium text-status-amber-fg underline-offset-4 hover:underline">
                  <MessageSquareWarning className="size-4" aria-hidden />
                  {openCommentsMessage(task.openComments, task.commentsWaitingOnTasks)}
                </Link>
              ) : null}
              {missingPolicies > 0 ? (
                <Link href={`/tasks/${task.id}`} className="mt-2.5 block text-[13px] font-medium text-status-awaiting-fg underline-offset-4 hover:underline">
                  {incompletePoliciesMessage(missingPolicies)}
                </Link>
              ) : null}
            </div>

            {task.canApprove ? (
              <div className="flex items-center gap-2 @2xl:shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isPending}
                  onClick={() => {
                    setSendingBack(task);
                    setNote("");
                  }}
                >
                  <Undo2 className="size-3.5" aria-hidden />
                  Send back
                </Button>
                <Button
                  size="sm"
                  disabled={isPending || held || missingPolicies > 0}
                  title={held ? openCommentsMessage(task.openComments, task.commentsWaitingOnTasks) : missingPolicies > 0 ? incompletePoliciesMessage(missingPolicies) : undefined}
                  onClick={() => {
                    setApproving(task);
                    setNote("");
                  }}
                  data-approve-task
                >
                  <Check className="size-3.5" aria-hidden />
                  {isPending ? "Approving…" : "Approve"}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
            );
          })}
          {capped ? (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="flex w-full items-center justify-center gap-1.5 px-4 py-2.5 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <ChevronDown className="size-4" aria-hidden />
              Show all {count} waiting
            </button>
          ) : null}
        </div>
      </div>

      <Dialog open={approving !== null} onOpenChange={(open) => !open && setApproving(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Approve “{approving?.title}”</DialogTitle>
            <DialogDescription>{APPROVAL_NOTE_REQUIRED}</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              handleApprove();
            }}
          >
            <Field id="staging-approve-note" label="Sign-off note" count={{ value: note, max: LIMITS.approvalNote }}>
              <Textarea id="staging-approve-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={LIMITS.approvalNote} autoFocus placeholder="e.g. Checked the PR and the dashboard numbers; matches the brief." />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setApproving(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={note.trim() === "" || pendingId !== null}>
                {pendingId ? "Approving…" : "Approve"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={sendingBack !== null} onOpenChange={(open) => !open && setSendingBack(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Send back for revisions</DialogTitle>
            <DialogDescription>Explain what changes or additional evidence are required before this task can be approved.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              handleSendBack();
            }}
          >
            <Field id="staging-sendback-note" label="What needs to change?" count={{ value: note, max: LIMITS.sendBackNote }}>
              <Textarea
                id="staging-sendback-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={LIMITS.sendBackNote}
                autoFocus
                placeholder="e.g. Please attach the test results or fix the edge case in the handler."
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setSendingBack(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={note.trim() === "" || pendingId !== null}>
                {pendingId ? "Sending…" : "Send back to In progress"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
