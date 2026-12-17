"use client";

import { Check, ChevronDown, Flag, Link2, MessageSquareText, MessageSquareWarning, Repeat, Siren } from "lucide-react";
import { useState, useTransition, type ReactNode, type RefObject } from "react";
import { updateProgress } from "@/actions/tasks";
import { EvidenceFields, emptyEvidence, evidenceToSend, type EvidenceDraft } from "@/components/tasks/evidence-fields";
import { CharacterCounter } from "@/components/character-counter";
import { NativeSelect } from "@/components/native-select";
import { StatusIcon } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Textarea } from "@/components/ui/textarea";
import { activeStatuses, backToWorkTarget, isClosedWithoutCompletion, requiresEditToEnter, statusDef, statusWord } from "@/lib/statuses";
import { LIMITS } from "@/lib/limits";
import { incompletePolicyCount, incompletePoliciesMessage } from "@/lib/tasks/policy-checklist";
import { closerHeldMessage, closerReadyMessage } from "@/lib/tasks/closer";
import { closingResolvesMessage, reopeningMessage } from "@/lib/tasks/comment-tasks";
import { nameOf, roleSuffix } from "@/lib/tasks/people";
import { openCommentsMessage } from "@/lib/tasks/transitions";
import type { UpdateContext } from "@/lib/tasks/types";
import { toastResult } from "@/lib/toast-result";
import { AssigneePicker } from "./assignee-picker";

// Update progress: the form behind the product's signature action. One Status control, with the same statuses
// every list, board and report uses (docs/PLAN.md, 2026-11-03 log): picking Blocked asks what blocks it,
// Awaiting approval asks who approves, Completed needs its summary (2026-11-07 log), Rejected and
// Cancelled each ask why.

type Choice = "" | string;

/**
 * What a status brings into the form (its boxes, its notes) slides in and out (2026-12-15) instead of snapping: the
 * form's row gap rides inside the slide (-mt-4 / pt-4). Its children are evaluated even while it closes, so they must
 * not lean on the condition that opened it.
 */
function FormSlot({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <Collapse open={open} className="-mt-4">
      <div className="pt-4">{children}</div>
    </Collapse>
  );
}

/** Every text box in the form is the same size (2026-12-15), the status-specific ones included: two lines, growing as written. */
const BOX_ROWS = 2;
const BOX = "min-h-16";

/**
 * The signature form (docs/BRIEF.md §6): latest progress and next action, then the optional evidence, handover and
 * status. Ctrl/⌘+Enter saves. Completing is held back while the task has open comments, and the form says so where
 * the choice is made.
 */
export function UpdateProgressForm({
  context,
  onSaved,
  autoFocus = false,
  progressRef,
}: {
  context: UpdateContext;
  onSaved?: () => void;
  autoFocus?: boolean;
  progressRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const { task, people, abilities, statuses } = context;
  const [progress, setProgress] = useState("");
  // The next action starts as it stands (2026-12-15): most updates keep it, so it is there to edit, not to retype.
  const [nextAction, setNextAction] = useState(task.nextAction ?? "");
  const [status, setStatus] = useState<Choice>(task.status === "not_started" ? backToWorkTarget(statuses) : "");
  const [reason, setReason] = useState(statusDef(statuses, task.status).kind === "blocked" ? (task.blockedReason ?? "") : "");
  const [blockedBy, setBlockedBy] = useState(statusDef(statuses, task.status).kind === "blocked" ? (task.blockedBy ?? "") : "");
  const [showEvidence, setShowEvidence] = useState(false);
  const [evidence, setEvidence] = useState<EvidenceDraft[]>([emptyEvidence]);
  const [handOverTo, setHandOverTo] = useState<string[]>([]);
  const [approverId, setApproverId] = useState(context.defaultApprover ?? "");
  const [summary, setSummary] = useState("");
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [pending, startTransition] = useTransition();

  const field = (name: string) => `${name}-${task.id}`;
  const current = task.assigneeIds.map((id) => people.find((person) => person.id === id)).filter((person) => person !== undefined);
  // Who will be on the task after this update: the people it is handed over to, or whoever is on it now.
  const assigneesAfter = handOverTo.length > 0 ? handOverTo : task.assigneeIds;
  const keepLabel = current.length === 0 ? "Keep unassigned" : current.length === 1 ? `Keep with ${nameOf(current[0])}` : `Keep with ${current.map((person) => nameOf(person)).join(", ")}`;
  const currentDef = statusDef(statuses, task.status);
  const effectiveKey = status === "" ? task.status : status;
  const effective = statusDef(statuses, effectiveKey);
  const completing = effective.kind === "completed" && currentDef.kind !== "completed";
  const merging = effective.kind === "merged" && currentDef.kind !== "merged";
  /** Closing without completing: rejected, cancelled or a workspace's own closed status, each with its reason (a merge names its parent by itself). */
  const closingWithReason = isClosedWithoutCompletion(effective) && effective.kind !== "merged" && task.status !== effectiveKey;
  const closing = completing || closingWithReason || merging;
  // The same rules the server applies (lib/tasks/transitions.ts, sub-tasks), shown before the save instead of after it.
  const heldByComments = completing && task.openComments > 0;
  const heldBySubTasks = completing && task.openSubTasks > 0;
  // A goal's "Everything completed" task is its last step (2026-11-09 log): it waits for every other task under the goal.
  const heldByGoal = completing && task.closer !== null && task.closer.openOthers > 0;
  const missingPolicies = incompletePolicyCount(task.policyChecklist);
  const heldByPolicies = (effective.kind === "awaiting_approval" || completing) && missingPolicies > 0;
  const heldByStart = (effective.kind === "awaiting_approval" || completing) && task.requireStarted === true && task.startedAt === null && task.closer === null;
  const held = heldByComments || heldBySubTasks || heldByGoal || heldByPolicies || heldByStart;
  const summaryMissing = completing && !held && summary.trim() === "";
  // Made from a comment (2026-11-11 log): what closing or reopening it does to that comment, said before the save.
  const reopening = currentDef.closed && !effective.closed;
  const linkedComment = task.fromComment === null ? null : closing && !held && !currentDef.closed ? closingResolvesMessage(task.fromComment) : reopening ? reopeningMessage(task.fromComment) : null;
  // The statuses this person may move the task to: completing a task that waits for approval is approving it;
  // rejecting and cancelling are edit rights; only a sub-task can be merged.
  const choices = activeStatuses(statuses).filter((each) => {
    if (requiresEditToEnter(each)) return abilities.reject;
    if (each.kind === "completed" && currentDef.kind === "awaiting_approval") return abilities.approve;
    if (each.kind === "merged") return task.parent !== null;
    return true;
  });
  // A blocked task that stays blocked may still get its reason brought up to date.
  const blockedFields = effective.kind === "blocked";

  // Strict code red froze this task for the viewer (2026-12-01 log): the server refuses the save either way, so
  // the form says why instead of showing fields that cannot move.
  if (context.frozen) {
    return (
      <p className="flex items-start gap-2 rounded-lg border border-status-red-dot/40 bg-status-red-bg px-4 py-3 text-sm text-status-red-fg" role="alert" data-code-red-frozen>
        <Siren className="mt-0.5 size-4 shrink-0" aria-hidden />
        Code red is on for this project: only tasks flagged as code red can be worked on until it&apos;s lifted.
      </p>
    );
  }

  function submit() {
    startTransition(async () => {
      const result = await updateProgress({
        taskId: task.id,
        progress,
        // Closing leaves no next action unless one was written for it: the old one, untouched, is not carried over.
        nextAction: closing && nextAction === (task.nextAction ?? "") ? "" : nextAction,
        status,
        reason: blockedFields || closingWithReason ? reason : "",
        blockedBy: blockedFields ? blockedBy : "",
        evidence: showEvidence ? evidenceToSend(evidence) : [],
        handOverTo,
        approverId: status !== "" && statusDef(statuses, status).kind === "awaiting_approval" ? approverId : "",
        summary: completing ? summary : "",
      });
      if (!result.ok) {
        setErrors(result.fieldErrors ?? {});
        if (!result.fieldErrors) toastResult(result);
        return;
      }
      toastResult(result);
      setErrors({});
      setProgress("");
      setNextAction("");
      setEvidence([emptyEvidence]);
      setShowEvidence(false);
      setHandOverTo([]);
      setSummary("");
      onSaved?.();
    });
  }

  function closeEvidence() {
    setShowEvidence(false);
  }

  const error = (key: string) =>
    errors[key]?.[0] ? (
      <p className="text-[13px] text-destructive" id={`${field(key)}-error`}>
        {errors[key]?.[0]}
      </p>
    ) : null;

  return (
    // A flex column, not a grid (2026-12-15): the sliding slots take the gap inside their slide with a negative margin,
    // which a grid row ignores (it snapped the gap in and out at the ends of every slide).
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          submit();
        }
      }}
    >
      <div className="grid gap-2">
        {/* Who has it sits at the top right (2026-12-15): faces and a reassign mark beside the first field's label. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <Label htmlFor={field("progress")}>Latest progress</Label>
          <div className="flex items-center gap-2">
            <Label htmlFor={field("handover")} className="text-[13px] font-normal text-muted-foreground">
              Hand over to
            </Label>
            {/* Faces, not names (2026-12-15): who has it now and a reassign mark; once someone is picked, "now → after". */}
            <AssigneePicker
              id={field("handover")}
              label={handOverTo.length > 0 ? `Hand over to ${handOverTo.map((id) => nameOf(people.find((person) => person.id === id))).join(", ")}` : `Hand over to someone else (${keepLabel.toLowerCase()})`}
              value={handOverTo}
              onChange={setHandOverTo}
              options={{ people, viewerId: null }}
              placeholder={keepLabel}
              handOverFrom={task.assigneeIds}
              className="h-8 w-fit max-w-full gap-1.5 px-2"
            />
          </div>
        </div>
        <Textarea
          id={field("progress")}
          ref={progressRef}
          value={progress}
          onChange={(event) => setProgress(event.target.value)}
          placeholder="What did you get done?"
          rows={BOX_ROWS}
          className={BOX}
          autoFocus={autoFocus}
          maxLength={LIMITS.progressNote}
          aria-invalid={errors.progress ? true : undefined}
        />
        <div className="flex items-start justify-between gap-3">
          {error("progress") ?? <span />}
          <CharacterCounter value={progress} max={LIMITS.progressNote} />
        </div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={field("next")}>
          Next action
          {closing ? <span className="font-normal text-muted-foreground">(optional when closing)</span> : null}
        </Label>
        <Textarea
          id={field("next")}
          value={nextAction}
          onChange={(event) => setNextAction(event.target.value)}
          placeholder="What exactly happens next?"
          rows={BOX_ROWS}
          className={BOX}
          maxLength={LIMITS.nextAction}
          aria-invalid={errors.nextAction ? true : undefined}
        />
        <div className="flex items-start justify-between gap-3">
          {error("nextAction") ?? <span />}
          <CharacterCounter value={nextAction} max={LIMITS.nextAction} />
        </div>
      </div>

      {error("status")}
      <FormSlot open={heldByStart}>
        <p className="rounded-md border bg-muted/60 px-3 py-2 text-[12px] text-muted-foreground" role="status">
          Move this task to In progress before {effective.kind === "completed" ? "completing it" : "sending it for approval"}.
        </p>
      </FormSlot>
      <FormSlot open={heldByPolicies}>
        <p className="rounded-md border border-status-awaiting-dot/30 bg-status-awaiting-bg px-3 py-2 text-[12px] text-status-awaiting-fg" role="status">
          {incompletePoliciesMessage(missingPolicies)}
        </p>
      </FormSlot>

      <FormSlot open={blockedFields}>
        <>
          <div className="grid gap-2">
            <Label htmlFor={field("reason")}>What&apos;s blocking it</Label>
            <Textarea
              id={field("reason")}
              aria-label="What's blocking it?"
              placeholder="What's blocking it?"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={BOX_ROWS}
              className={BOX}
              maxLength={LIMITS.blockedReason}
              aria-invalid={errors.reason ? true : undefined}
            />
            <div className="flex items-start justify-between gap-3">
              {error("reason") ?? <span />}
              <CharacterCounter value={reason} max={LIMITS.blockedReason} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={field("blocked-by")}>
              Who can unblock it
              <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id={field("blocked-by")}
              aria-label="Who or what can unblock it?"
              placeholder="Who or what can unblock it?"
              value={blockedBy}
              onChange={(event) => setBlockedBy(event.target.value)}
              rows={BOX_ROWS}
              className={BOX}
              maxLength={LIMITS.blockedBy}
            />
            <div className="flex justify-end">
              <CharacterCounter value={blockedBy} max={LIMITS.blockedBy} />
            </div>
          </div>
        </>
      </FormSlot>

      <FormSlot open={closingWithReason}>
        <div className="grid gap-2">
          <Label htmlFor={field("reason")}>Reason</Label>
          <Textarea
            id={field("reason")}
            aria-label={`Why is it ${statusWord(effective)}?`}
            placeholder={`Why is it ${statusWord(effective)}? Kept in the task's history.`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={BOX_ROWS}
            className={BOX}
            maxLength={LIMITS.blockedReason}
            aria-invalid={errors.reason ? true : undefined}
          />
          <div className="flex items-start justify-between gap-3">
            {error("reason") ?? <span />}
            <CharacterCounter value={reason} max={LIMITS.blockedReason} />
          </div>
        </div>
      </FormSlot>

      <FormSlot open={status !== "" && statusDef(statuses, status).kind === "awaiting_approval"}>
        <div className="grid gap-2">
          <Label htmlFor={field("approver")}>Approver</Label>
          <NativeSelect id={field("approver")} value={approverId} onChange={(event) => setApproverId(event.target.value)} aria-invalid={errors.approverId ? true : undefined}>
            <option value="">Choose an approver…</option>
            {people
              .filter((person) => !assigneesAfter.includes(person.id))
              .map((person) => (
                <option key={person.id} value={person.id}>
                  {nameOf(person)}
                  {roleSuffix(person.role)}
                </option>
              ))}
          </NativeSelect>
          {error("approverId")}
        </div>
      </FormSlot>

      <FormSlot open={heldByComments}>
        <p className="flex items-start gap-2 rounded-md border border-status-amber-dot/30 bg-status-amber-bg px-3 py-2 text-[13px] text-status-amber-fg" role="status">
          <MessageSquareWarning className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {openCommentsMessage(task.openComments, task.commentsWaitingOnTasks)}{" "}
            {task.commentsWaitingOnTasks > 0
              ? `${task.openComments === 1 ? "It is" : "They are"} under Comments/Updates; keep the task open for now.`
              : "Resolve them under Comments/Updates, or keep the task open for now."}
          </span>
        </p>
      </FormSlot>
      <FormSlot open={linkedComment !== null}>
        <p className="flex items-start gap-2 rounded-md border bg-muted/60 px-3 py-2 text-[13px] text-muted-foreground" role="status" data-closes-comment>
          <MessageSquareText className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{linkedComment}</span>
        </p>
      </FormSlot>
      <FormSlot open={heldBySubTasks && !heldByComments}>
        <p className="flex items-start gap-2 rounded-md border border-status-amber-dot/30 bg-status-amber-bg px-3 py-2 text-[13px] text-status-amber-fg" role="status">
          <MessageSquareWarning className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Finish the {task.openSubTasks} open {task.openSubTasks === 1 ? "sub-task" : "sub-tasks"} first, or merge them: this task waits for them.
          </span>
        </p>
      </FormSlot>
      <FormSlot open={heldByGoal && !heldByComments && !heldBySubTasks && task.closer !== null}>
        <p className="flex items-start gap-2 rounded-md border border-status-amber-dot/30 bg-status-amber-bg px-3 py-2 text-[13px] text-status-amber-fg" role="status" data-closer-hold>
          <Flag className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{closerHeldMessage(task.closer?.openOthers ?? 0, task.closer?.goalTitle ?? null)}</span>
        </p>
      </FormSlot>
      <FormSlot open={merging && task.parent !== null}>
        <p className="text-[13px] text-muted-foreground" data-merge-note>
          Folded into <span className="font-medium text-foreground">{task.parent?.title}</span>: it closes as Merged and stays listed under it.
        </p>
      </FormSlot>
      <FormSlot open={completing && !held}>
        <div className="grid gap-2">
          <Label htmlFor={field("summary")}>Completion summary</Label>
          <Textarea
            id={field("summary")}
            aria-label="Completion summary"
            placeholder="What was done, and why it matters"
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            rows={BOX_ROWS}
            className={BOX}
            maxLength={LIMITS.completionSummary}
            aria-invalid={errors.summary ? true : undefined}
          />
          <div className="flex items-center justify-between gap-3">
            {error("summary") ??
              (task.repeats ? (
                <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                  <Repeat className="size-3.5" aria-hidden />
                  Repeats {task.repeats.toLowerCase()}: completing makes the next one.
                </span>
              ) : task.closer ? (
                <span className="flex items-center gap-1.5 text-[13px] font-medium text-primary" data-closer-note>
                  <Flag className="size-3.5 shrink-0" aria-hidden />
                  {closerReadyMessage(task.closer.goalTitle)}
                </span>
              ) : (
                <span className="text-[13px] text-muted-foreground">The sign-off words on the task: what was done.</span>
              ))}
            <CharacterCounter value={summary} max={LIMITS.completionSummary} />
          </div>
        </div>
      </FormSlot>

      {/* Slides open and shut (2026-12-15); what was typed is cleared once it has closed. The form's row gap rides inside
          the slide (-mt-4 / pt-4), or it would appear in one step and jolt the start. */}
      <Collapse open={showEvidence} onClosed={() => setEvidence([emptyEvidence])} className="-mt-4">
        <div className="pt-4">
          <EvidenceFields links={evidence} onChange={setEvidence} max={context.evidenceLimit} autoFocus error={errors.evidence?.[0]} onClose={closeEvidence} />
        </div>
      </Collapse>

      {/* One footer row (2026-12-15): the status after this update as a small control, a link for evidence, Save. What a
          status needs (a blocker, an approver, a summary, a reason) opens above it when that status is picked. */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Opens the evidence fields and folds them away again (2026-12-15); folded, nothing typed there is sent. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
              aria-label={showEvidence ? "Remove evidence links" : "Add evidence link"}
              aria-pressed={showEvidence}
              onClick={() => (showEvidence ? closeEvidence() : setShowEvidence(true))}
            >
              <Link2 aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{showEvidence ? "Remove evidence links" : "Add evidence link"}</TooltipContent>
        </Tooltip>
        {/* The status after this update, as its icon (2026-12-15): hovering or focusing it slides the label open, and it
            opens the same rounded menu as the status at the top of the page (not the browser's own list). It comes after
            the link button, so opening it pushes nothing out from under the pointer. */}
        <DropdownMenu>
          <DropdownMenuTrigger
            id={field("status")}
            aria-label={`Status after this update: ${status === "" ? `keep as ${statusWord(currentDef)}` : effective.label}`}
            aria-invalid={errors.status ? true : undefined}
            className="group/status inline-flex h-8 min-w-0 items-center rounded-md border border-transparent px-2 transition-colors outline-none hover:border-input hover:bg-accent/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:border-input data-[state=open]:bg-accent/60"
            data-status-pill
          >
            <StatusIcon status={effective} />
            <span
              className="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/status:grid-cols-[1fr] group-hover/status:opacity-100 group-focus-visible/status:grid-cols-[1fr] group-focus-visible/status:opacity-100 group-data-[state=open]/status:grid-cols-[1fr] group-data-[state=open]/status:opacity-100 motion-reduce:transition-none"
              aria-hidden
            >
              <span className="flex items-center gap-1 overflow-hidden pl-1.5 text-[13px] whitespace-nowrap">
                {status === "" ? `Keep as ${statusWord(currentDef)}` : effective.label}
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              </span>
            </span>
          </DropdownMenuTrigger>
          {/* Gone the moment a status is picked (2026-12-15): its fade-out would otherwise chase the pill down while the
              boxes that status asks for slide open above it. */}
          <DropdownMenuContent align="start" className="min-w-52 data-[state=closed]:animate-none!">
            {[{ key: "", label: `Keep as ${statusWord(currentDef)}`, def: currentDef }, ...choices.filter((each) => each.key !== task.status).map((each) => ({ key: each.key, label: each.label, def: each }))].map((item) => (
              <DropdownMenuItem key={item.key || "keep"} onSelect={() => setStatus(item.key as Choice)} data-status-key={item.key}>
                <StatusIcon status={item.def} />
                <span className="flex-1">{item.label}</span>
                {status === item.key ? <Check className="size-4 text-muted-foreground" aria-hidden /> : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="submit" className="ml-auto" disabled={pending || progress.trim() === "" || held || summaryMissing}>
              {pending ? "Saving…" : "Save update"}
            </Button>
          </TooltipTrigger>
          <TooltipContent>Ctrl+Enter</TooltipContent>
        </Tooltip>
      </div>
    </form>
  );
}
