"use client";

import { CheckCheck, CheckSquare, FolderInput, GitMerge, Group, ListChecks, Trash2, UserPlus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, use, useCallback, useLayoutEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { bulkAssign, bulkChangeStatus, bulkDelete, bulkMove, bulkSendLocal } from "@/actions/tasks";
import { Field } from "@/components/field";
import { GoalPicker } from "@/components/goals/goal-picker";
import { NativeSelect } from "@/components/native-select";
import { ProjectPicker } from "@/components/projects/project-picker";
import { Segmented } from "@/components/segmented";
import { StatusIcon } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { AttachTaskDialog } from "./attach-task-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/action-result";
import { useStatusCatalog } from "@/components/status-catalog";
import { activeStatuses, isClosedWithoutCompletion, statusWord, type TaskStatusDef } from "@/lib/statuses";
import { asksReason, needsInput } from "@/lib/tasks/transitions";
import { LIMITS } from "@/lib/limits";
import { nameOf } from "@/lib/tasks/people";
import { AssigneePicker } from "./assignee-picker";
import { GroupTogetherDialog } from "./task-group";
import { useTaskFormOptions } from "./use-task-form-options";

// Several tasks at once (docs/PLAN.md, 2026-11-04 log): tick rows, and a bar at the foot of the screen sets a
// status, assigns people, moves them to a project or goal, groups them together, or deletes them. Every task is
// checked by the same rules as on its own page, one transaction each, and the bar says which ones could not change
// and why; those stay ticked so they can be put right and tried again. Two different things sit side by side here
// (2026-11-11 log): **Group together** makes the ticked tasks one group of equals that every list draws inside one
// border; **Make sub-tasks of…** attaches them under one task, parent and child (it was "Group under…").

type Selection = {
  selected: ReadonlySet<string>;
  toggle: (taskId: string) => void;
  clear: () => void;
  selectAll: () => void;
  /** Rows on the page right now, so "Select all" knows how many. */
  register: (taskId: string, local?: boolean) => () => void;
  locals: ReadonlySet<string>;
  shown: number;
  canDelete: boolean;
  /** The task ticked last: the desktop bar sits beside its row. */
  anchor: string | null;
};

const SelectionContext = createContext<Selection | null>(null);

/** The selection this row belongs to, or null where rows aren't selectable (a stakeholder, a panel). */
export function useTaskSelection(): Selection | null {
  return use(SelectionContext);
}

type BulkOutcome = { done: number; failed: { id: string; title: string; error: string }[] };

/**
 * Wraps a page's task lists so rows can be ticked. Nothing shows until the first tick; then the bar appears with
 * the count and the actions this person may take. `bar={false}` keeps the ticking and leaves the actions to the
 * wrapper (the Local section's header has its own).
 */
export function SelectionProvider({ enabled = true, canDelete = false, bar = true, children }: { enabled?: boolean; canDelete?: boolean; bar?: boolean; children: ReactNode }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const mounted = useRef(new Set<string>());
  const [locals, setLocals] = useState<ReadonlySet<string>>(() => new Set());
  const [shown, setShown] = useState(0);
  const [anchor, setAnchor] = useState<string | null>(null);
  const toggle = useCallback((taskId: string) => {
    setAnchor(taskId);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }, []);
  const clear = useCallback(() => setSelected(new Set()), []);
  const selectAll = useCallback(() => setSelected(new Set(mounted.current)), []);
  const register = useCallback((taskId: string, local = false) => {
    if (local) setLocals((current) => new Set([...current, taskId]));
    mounted.current.add(taskId);
    setShown(mounted.current.size);
    return () => {
      mounted.current.delete(taskId);
      if (local) setLocals((current) => { const next = new Set(current); next.delete(taskId); return next; });
      setShown(mounted.current.size);
      // A row that left the page (completed and hidden, deleted) leaves the selection too.
      setSelected((current) => {
        if (!current.has(taskId)) return current;
        const next = new Set(current);
        next.delete(taskId);
        return next;
      });
    };
  }, []);
  const value = useMemo<Selection>(() => ({ selected, toggle, clear, selectAll, register, shown, canDelete, anchor, locals }), [selected, toggle, clear, selectAll, register, shown, canDelete, anchor, locals]);
  if (!enabled) return <>{children}</>;
  return (
    <SelectionContext value={value}>
      {children}
      {bar && selected.size > 0 ? <SelectionBar selection={value} /> : null}
    </SelectionContext>
  );
}

/** Statuses that need a reason, an approver or a summary: they go through the dialog, the rest run at once. */
const needsDialog = (status: TaskStatusDef) => needsInput(status) || isClosedWithoutCompletion(status);

/** Where the desktop bar sits: left of the list, its middle level with the anchor row's, kept inside the window. */
const BAR_GAP = 12;
const EDGE = 8;

/**
 * The bar: count, Select all, the actions, Clear. On a phone a strip fixed above the tabs; from `md` up (2026-12-05) a
 * vertical toolbar that pops up at the left of the list, centred on the height of the task ticked last (or, once that
 * one is unticked, the last still ticked), following it as the page scrolls. Placed by measuring the row and written
 * straight to the element, so scrolling doesn't re-render the bar.
 */
function SelectionBar({ selection }: { selection: Selection }) {
  const barRef = useRef<HTMLDivElement>(null);
  const placedOnce = useRef(false);
  const anchorId = selection.anchor !== null && selection.selected.has(selection.anchor) ? selection.anchor : ([...selection.selected].at(-1) ?? null);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar || anchorId === null) return;
    const desktop = window.matchMedia("(min-width: 768px)");
    const place = (glide: boolean) => {
      if (!desktop.matches) {
        bar.style.top = bar.style.left = bar.style.transition = "";
        return;
      }
      const row = document.querySelector<HTMLElement>(`[data-task-row="${CSS.escape(anchorId)}"]`);
      if (!row) return;
      const rect = row.getBoundingClientRect();
      const list = row.closest("ul")?.getBoundingClientRect() ?? rect;
      const { offsetWidth: width, offsetHeight: height } = bar;
      const left = Math.max(EDGE, list.left - width - BAR_GAP);
      const top = Math.min(Math.max(EDGE, rect.top + rect.height / 2 - height / 2), window.innerHeight - height - EDGE);
      bar.style.transition = glide && placedOnce.current ? "top 260ms cubic-bezier(0.22,1,0.36,1), left 260ms cubic-bezier(0.22,1,0.36,1)" : "none";
      bar.style.left = `${left}px`;
      bar.style.top = `${top}px`;
      placedOnce.current = true;
    };
    place(true);
    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => place(false));
    };
    window.addEventListener("scroll", follow, { capture: true, passive: true });
    window.addEventListener("resize", follow);
    desktop.addEventListener("change", follow);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", follow, { capture: true });
      window.removeEventListener("resize", follow);
      desktop.removeEventListener("change", follow);
    };
  }, [anchorId, selection.selected.size]);

  const statuses = useStatusCatalog();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<{ kind: "status"; status: TaskStatusDef } | { kind: "assign" } | { kind: "move" } | { kind: "group" } | { kind: "attach" } | { kind: "delete" } | null>(null);
  const ids = [...selection.selected];
  const count = ids.length;

  /** Runs a bulk action, tells the person what happened, refreshes, and keeps only what failed ticked. */
  function run(action: () => Promise<ActionResult<BulkOutcome>>, affected = ids) {
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      const failed = new Set(result.data.failed.map((each) => each.id));
      if (failed.size > 0) toast.warning(result.message ?? "Some tasks couldn't change.", { duration: 8000 });
      else toast.success(result.message ?? "Done.");
      setDialog(null);
      router.refresh();
      for (const taskId of affected) if (!failed.has(taskId)) selection.toggle(taskId);
    });
  }

  return (
    <>
      <div
        ref={barRef}
        role="region"
        aria-label={`${count} selected`}
        data-selection-bar
        className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex flex-wrap items-center gap-1.5 rounded-xl border bg-card/95 px-3 py-2 shadow-lg backdrop-blur animate-in fade-in zoom-in-95 duration-200 md:inset-x-auto md:bottom-auto md:w-52 md:flex-col md:flex-nowrap md:items-stretch md:p-2 md:slide-in-from-left-2 md:[&>button]:justify-start"
      >
        <div className="flex items-center gap-1.5 md:justify-between md:pl-1">
          <span className="inline-flex items-center gap-1.5 pr-1 text-sm font-semibold whitespace-nowrap tabular-nums">
            <CheckSquare className="size-4 text-primary" aria-hidden />
            {count} selected
          </span>
          <Button variant="ghost" size="icon-sm" aria-label="Clear selection" onClick={selection.clear} disabled={pending} className="hidden md:inline-flex">
            <X aria-hidden />
          </Button>
        </div>
        {selection.shown > count ? (
          // A real button, outlined in the site's blue with its own icon, so it doesn't read as a caption to the count.
          <Button variant="outline" size="sm" className="border-primary/40 text-primary hover:bg-primary/10 hover:text-primary" onClick={selection.selectAll} disabled={pending} data-select-all>
            <CheckCheck aria-hidden />
            Select all {selection.shown}
          </Button>
        ) : null}
        <span className="mx-1 hidden h-px bg-border md:my-0.5 md:block" aria-hidden />
        {ids.some((id) => selection.locals.has(id)) ? <Button variant="outline" size="sm" disabled={pending} data-local-send onClick={() => { const localIds = ids.filter((id) => selection.locals.has(id)); run(() => bulkSendLocal({ taskIds: localIds }), localIds); }}>Send / publish local tasks</Button> : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" disabled={pending} data-bulk-status>
              <ListChecks aria-hidden />
              Set status
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="right" className="w-52">
            {activeStatuses(statuses).map((status) => (
              <DropdownMenuItem
                key={status.key}
                className="gap-2"
                data-bulk-status-choice={status.key}
                onSelect={() => {
                  if (needsDialog(status)) setDialog({ kind: "status", status });
                  else run(() => bulkChangeStatus({ taskIds: ids, status: status.key }));
                }}
              >
                <StatusIcon status={status} />
                {status.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" size="sm" disabled={pending} onClick={() => setDialog({ kind: "assign" })} data-bulk-assign>
          <UserPlus aria-hidden />
          Assign
        </Button>
        <Button variant="outline" size="sm" disabled={pending} onClick={() => setDialog({ kind: "move" })} data-bulk-move>
          <FolderInput aria-hidden />
          Move
        </Button>
        <Button variant="outline" size="sm" disabled={pending || count < 2} title={count < 2 ? "Tick two or more tasks to group them together" : "Show these tasks together, inside one border, in every list"} onClick={() => setDialog({ kind: "group" })} data-bulk-group>
          <Group aria-hidden />
          Group together
        </Button>
        <Button variant="outline" size="sm" disabled={pending} title="Attach these tasks under one task, as its sub-tasks" onClick={() => setDialog({ kind: "attach" })} data-bulk-attach>
          <GitMerge aria-hidden />
          Make sub-tasks of…
        </Button>
        {selection.canDelete ? (
          <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" disabled={pending} onClick={() => setDialog({ kind: "delete" })} data-bulk-delete>
            <Trash2 aria-hidden />
            Delete
          </Button>
        ) : null}
        <Button variant="ghost" size="icon-sm" aria-label="Clear selection" onClick={selection.clear} disabled={pending} className="ml-auto md:hidden">
          <X aria-hidden />
        </Button>
      </div>
      {dialog?.kind === "status" ? <BulkStatusDialog status={dialog.status} count={count} pending={pending} onClose={() => setDialog(null)} onApply={(fields) => run(() => bulkChangeStatus({ taskIds: ids, status: dialog.status.key, ...fields }))} /> : null}
      {dialog?.kind === "assign" ? <BulkAssignDialog count={count} pending={pending} onClose={() => setDialog(null)} onApply={(fields) => run(() => bulkAssign({ taskIds: ids, ...fields }))} /> : null}
      {dialog?.kind === "move" ? <BulkMoveDialog count={count} pending={pending} onClose={() => setDialog(null)} onApply={(fields) => run(() => bulkMove({ taskIds: ids, ...fields }))} /> : null}
      {dialog?.kind === "group" ? <GroupTogetherDialog taskIds={ids} pending={pending} onClose={() => setDialog(null)} run={run} /> : null}
      {dialog?.kind === "attach" ? (
        <AttachTaskDialog
          taskIds={ids}
          onClose={() => setDialog(null)}
          onDone={() => {
            selection.clear();
            router.refresh();
          }}
        />
      ) : null}
      {dialog?.kind === "delete" ? <BulkDeleteDialog count={count} pending={pending} onClose={() => setDialog(null)} onApply={() => run(() => bulkDelete({ taskIds: ids }))} /> : null}
    </>
  );
}

const plural = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

function Shell({ title, description, children, onClose, onApply, pending, applyLabel, destructive = false, ready = true }: { title: string; description: string; children?: ReactNode; onClose: () => void; onApply: () => void; pending: boolean; applyLabel: string; destructive?: boolean; ready?: boolean }) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children ? (
          <form
            id="bulk-form"
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (ready) onApply();
            }}
          >
            {children}
          </form>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant={destructive ? "destructive" : "default"} disabled={pending || !ready} onClick={onApply} data-bulk-apply>
            {pending ? "Working…" : applyLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type StatusFields = { reason: string; blockedBy: string; approverId: string; summary: string };

/** The same questions the Update progress form asks for these statuses, once for every ticked task. */
function BulkStatusDialog({ status, count, pending, onClose, onApply }: { status: TaskStatusDef; count: number; pending: boolean; onClose: () => void; onApply: (fields: StatusFields) => void }) {
  const { options } = useTaskFormOptions();
  const [reason, setReason] = useState("");
  const [blockedBy, setBlockedBy] = useState("");
  const [approverId, setApproverId] = useState("");
  const [summary, setSummary] = useState("");
  const needsReason = asksReason(status);
  const ready = needsReason ? reason.trim() !== "" : status.kind === "awaiting_approval" ? approverId !== "" : status.kind === "completed" ? summary.trim() !== "" : true;
  const verb = statusWord(status);
  const closeVerb = status.closed ? "close" : "update";
  return (
    <Shell
      title={`${status.label}: ${plural(count)}`}
      description={
        status.kind === "completed"
          ? "Each task is completed with the same summary. A task with open comments, or one you may not complete, is left as it is and named."
          : status.kind === "blocked"
            ? "Each task is marked blocked with the same reason."
            : status.kind === "awaiting_approval"
              ? "Each task is sent to the same approver. A task that person is assigned to is left as it is and named."
              : `Each task is ${verb}${needsReason ? " with the same reason" : ""}. One you may not ${closeVerb} is left as it is and named.`
      }
      onClose={onClose}
      onApply={() => onApply({ reason, blockedBy, approverId, summary })}
      pending={pending}
      ready={ready}
      applyLabel={`${status.label} ${count === 1 ? "it" : "all"}`}
    >
      {needsReason ? (
        <Field id="bulk-reason" label={status.kind === "blocked" ? "What is blocking them?" : `Why are they ${verb}?`} count={{ value: reason, max: LIMITS.blockedReason }}>
          <Textarea id="bulk-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={LIMITS.blockedReason} autoFocus />
        </Field>
      ) : null}
      {status.kind === "blocked" ? (
        <Field id="bulk-blocked-by" label="Who or what unblocks them?" hint="Optional." count={{ value: blockedBy, max: LIMITS.blockedBy }}>
          <Input id="bulk-blocked-by" value={blockedBy} onChange={(event) => setBlockedBy(event.target.value)} maxLength={LIMITS.blockedBy} />
        </Field>
      ) : null}
      {status.kind === "awaiting_approval" ? (
        <Field id="bulk-approver" label="Who approves them?">
          <NativeSelect id="bulk-approver" value={approverId} disabled={options === null} onChange={(event) => setApproverId(event.target.value)}>
            <option value="">{options === null ? "Loading…" : "Choose an approver…"}</option>
            {(options?.people ?? []).map((person) => (
              <option key={person.id} value={person.id}>
                {nameOf(person)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      ) : null}
      {status.kind === "completed" ? (
        <Field id="bulk-summary" label="Completion summary" hint="Required: what was done, and why it matters." count={{ value: summary, max: LIMITS.completionSummary }}>
          <Textarea id="bulk-summary" value={summary} onChange={(event) => setSummary(event.target.value)} rows={2} maxLength={LIMITS.completionSummary} autoFocus />
        </Field>
      ) : null}
    </Shell>
  );
}

function BulkAssignDialog({ count, pending, onClose, onApply }: { count: number; pending: boolean; onClose: () => void; onApply: (fields: { assigneeIds: string[]; mode: "replace" | "add" }) => void }) {
  const { options } = useTaskFormOptions();
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [mode, setMode] = useState<"replace" | "add">("replace");
  return (
    <Shell
      title={`Assign ${plural(count)}`}
      description="Pick who the tasks go to. Replace puts exactly these people on each task; Add keeps whoever is on it."
      onClose={onClose}
      onApply={() => onApply({ assigneeIds, mode })}
      pending={pending}
      ready={options !== null && (mode === "add" ? assigneeIds.length > 0 : true)}
      applyLabel={mode === "add" ? "Add them" : assigneeIds.length === 0 ? "Unassign all" : "Assign"}
    >
      <Segmented
        label="How"
        value={mode}
        onChange={setMode}
        className="w-fit"
        options={[
          { value: "replace", label: "Replace" },
          { value: "add", label: "Add" },
        ]}
      />
      <Field id="bulk-assignees" label={mode === "add" ? "Add these people" : "Assigned to"}>
        <AssigneePicker id="bulk-assignees" value={assigneeIds} onChange={setAssigneeIds} options={options ? { people: options.people, viewerId: options.viewerId } : null} placeholder={mode === "add" ? "Pick people…" : "Unassigned"} />
      </Field>
    </Shell>
  );
}

function BulkMoveDialog({ count, pending, onClose, onApply }: { count: number; pending: boolean; onClose: () => void; onApply: (fields: { projectId: string; goalId: string }) => void }) {
  const { options } = useTaskFormOptions();
  const [projectId, setProjectId] = useState("");
  const [goalId, setGoalId] = useState("");
  return (
    <Shell
      title={`Move ${plural(count)}`}
      description="Put the tasks in a project, and in a goal if you like. No project makes them standalone tasks."
      onClose={onClose}
      onApply={() => onApply({ projectId, goalId })}
      pending={pending}
      ready={options !== null}
      applyLabel={projectId === "" && goalId === "" ? "Make standalone" : "Move"}
    >
      <Field id="bulk-project" label="Project">
        <ProjectPicker
          id="bulk-project"
          value={projectId}
          options={options?.projects ?? null}
          pinned={options?.pinnedProjects ?? []}
          noneLabel="No project (standalone)"
          onChange={(next) => {
            setProjectId(next);
            if (goalId && !options?.goals.some((goal) => goal.id === goalId && goal.projectId === next)) setGoalId("");
          }}
        />
      </Field>
      <Field id="bulk-goal" label="Goal" hint={projectId ? undefined : "Picking a goal puts the tasks in that goal's project."}>
        <GoalPicker
          id="bulk-goal"
          value={goalId}
          goals={options?.goals ?? null}
          projects={options?.projects ?? []}
          projectId={projectId}
          onChange={(next) => {
            setGoalId(next);
            const goal = options?.goals.find((each) => each.id === next);
            if (goal) setProjectId(goal.projectId);
          }}
        />
      </Field>
    </Shell>
  );
}

function BulkDeleteDialog({ count, pending, onClose, onApply }: { count: number; pending: boolean; onClose: () => void; onApply: () => void }) {
  return <Shell title={`Delete ${plural(count)}?`} description="Each task and all of its progress updates, comments and history will be removed permanently." onClose={onClose} onApply={onApply} pending={pending} applyLabel={`Delete ${count === 1 ? "it" : "all"}`} destructive />;
}
