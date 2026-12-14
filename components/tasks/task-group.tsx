"use client";

import { cn } from "cn";
import { ChevronDown, Group, MoreHorizontal, Pencil, Ungroup } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useTransition, type MouseEventHandler, type ReactNode } from "react";
import { dissolveGroup, groupTasks, renameGroup, setGroupStatus } from "@/actions/task-groups";
import { StatusBadge } from "@/components/status-badge";
import { useStatusCatalogs } from "@/components/status-catalog";
import { Checkbox } from "@/components/ui/checkbox";
import { catalogOf, statusOf, statusWord, type TaskStatusDef } from "@/lib/statuses";
import { asksReason } from "@/lib/tasks/transitions";
import { nameOf } from "@/lib/tasks/people";
import { NativeSelect } from "@/components/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useTaskFormOptions } from "./use-task-form-options";
import { statusSectionKey } from "@/lib/tasks/list-status";
import { useGroupPhase, useGroupSave } from "./group-save";
import { useTaskSelection } from "./selection";
import { StatusMenuItems } from "./status-menu";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/action-result";
import { LIMITS } from "@/lib/limits";
import { describeGroupCount, groupLabel } from "@/lib/tasks/groups";
import type { TaskGroupRef } from "@/lib/tasks/types";
import { toastResult } from "@/lib/toast-result";
import { AttachTaskDialog } from "./attach-task-dialog";

// Tasks grouped together (docs/PLAN.md, 2026-11-11 log): equals, on the same level, that every list draws side by
// side inside one border. This file is how a group looks and is managed: the bordered block a list wraps a group's
// rows in (its name, how many of it are here, Rename and Ungroup all), the chip a task carries when the rest of its
// group is not on the page, and the two small dialogs (name a new group, rename one).

/** The name field both dialogs share. */
function NameField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return (
    <Field id="group-name" label="Name" hint="Optional: what these tasks have in common." count={{ value, max: LIMITS.groupName }}>
      <Input id="group-name" value={value} onChange={(event) => onChange(event.target.value)} placeholder="e.g. Login revamp" maxLength={LIMITS.groupName} autoFocus />
    </Field>
  );
}

/** Renames a group, or clears its name. */
function RenameGroupDialog({ group, onClose }: { group: TaskGroupRef; onClose: () => void }) {
  const [name, setName] = useState(group.name ?? "");
  const [pending, startTransition] = useTransition();
  const save = () =>
    startTransition(async () => {
      if (toastResult(await renameGroup({ groupId: group.id, name }))) onClose();
    });
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md" data-group-rename-dialog>
        <DialogHeader>
          <DialogTitle>Rename group</DialogTitle>
          <DialogDescription>The name shows on the border around the group in every list. Leave it empty for a group without a name.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <NameField value={name} onChange={setName} />
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending} data-group-rename-save>
            {pending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Asks before a whole group is ungrouped: the tasks stay, only the border goes. */
function UngroupAllDialog({ group, onClose }: { group: TaskGroupRef; onClose: () => void }) {
  const [pending, startTransition] = useTransition();
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ungroup {group.size === 1 ? "this task" : `these ${group.size} tasks`}?</DialogTitle>
          <DialogDescription>The tasks stay exactly as they are, each where it is. Only the group goes: they stop showing together.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending}
            data-group-dissolve-confirm
            onClick={() =>
              startTransition(async () => {
                if (toastResult(await dissolveGroup({ groupId: group.id }))) onClose();
              })
            }
          >
            {pending ? "Working…" : "Ungroup all"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Rename and Ungroup all, behind a "⋯" on the group's border. */
export function GroupMenu({ group, className }: { group: TaskGroupRef; className?: string }) {
  const [dialog, setDialog] = useState<"rename" | "dissolve" | null>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Actions for the group ${groupLabel(group)}`}
          data-group-menu
          className={cn("grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", className)}
        >
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onSelect={() => setDialog("rename")} data-group-rename>
            <Pencil />
            Rename group…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog("dissolve")} data-group-dissolve>
            <Ungroup />
            Ungroup all
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "rename" ? <RenameGroupDialog group={group} onClose={() => setDialog(null)} /> : null}
      {dialog === "dissolve" ? <UngroupAllDialog group={group} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

type StatusFields = { reason: string; blockedBy: string; approverId: string; summary: string };

/**
 * Picking a group status asks the 12-09 question: only the group (it moves in the lists, its tasks keep their own
 * statuses), or the group and its tasks (each task goes through the same change the selection bar makes, with the
 * reason, approver or summary the status asks for; any that can't are named afterwards).
 */
function GroupStatusDialog({ group, status, already, onClose, onApply }: { group: TaskGroupRef; status: TaskStatusDef; already: boolean; onClose: () => void; onApply: (applyToTasks: boolean, fields: StatusFields) => void }) {
  const { options } = useTaskFormOptions();
  const [fields, setFields] = useState<StatusFields>({ reason: "", blockedBy: "", approverId: "", summary: "" });
  const set = (key: keyof StatusFields) => (value: string) => setFields((current) => ({ ...current, [key]: value }));
  const needsReason = asksReason(status);
  const ready = needsReason ? fields.reason.trim() !== "" : status.kind === "awaiting_approval" ? fields.approverId !== "" : status.kind === "completed" ? fields.summary.trim() !== "" : true;
  const tasks = group.size === 1 ? "its task" : `its ${group.size} tasks`;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md" data-group-status-dialog>
        <DialogHeader>
          <DialogTitle>{already ? `Set ${tasks} to ${status.label}` : `Move ${groupLabel(group)} to ${status.label}`}</DialogTitle>
          <DialogDescription>
            {already
              ? `The group is already ${status.label}. Set ${tasks} to it as well? Any that can't change are named.`
              : `Set ${tasks} to ${status.label} too, or only move the group? Tasks keep their own status unless you include them; any that can't change are named.`}
          </DialogDescription>
        </DialogHeader>
        {needsReason || status.kind === "awaiting_approval" || status.kind === "completed" ? (
          <div className="grid gap-3">
            {already ? null : <p className="text-[13px] text-muted-foreground">Needed only if the tasks change too:</p>}
            {needsReason ? (
              <Field id="group-status-reason" label={status.kind === "blocked" ? "What is blocking them?" : `Why are they ${statusWord(status)}?`} count={{ value: fields.reason, max: LIMITS.blockedReason }}>
                <Textarea id="group-status-reason" value={fields.reason} onChange={(event) => set("reason")(event.target.value)} rows={2} maxLength={LIMITS.blockedReason} />
              </Field>
            ) : null}
            {status.kind === "blocked" ? (
              <Field id="group-status-blocked-by" label="Who or what unblocks them?" hint="Optional." count={{ value: fields.blockedBy, max: LIMITS.blockedBy }}>
                <Input id="group-status-blocked-by" value={fields.blockedBy} onChange={(event) => set("blockedBy")(event.target.value)} maxLength={LIMITS.blockedBy} />
              </Field>
            ) : null}
            {status.kind === "awaiting_approval" ? (
              <Field id="group-status-approver" label="Who approves them?">
                <NativeSelect id="group-status-approver" value={fields.approverId} disabled={options === null} onChange={(event) => set("approverId")(event.target.value)}>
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
              <Field id="group-status-summary" label="Completion summary" hint="What was done, and why it matters." count={{ value: fields.summary, max: LIMITS.completionSummary }}>
                <Textarea id="group-status-summary" value={fields.summary} onChange={(event) => set("summary")(event.target.value)} rows={2} maxLength={LIMITS.completionSummary} />
              </Field>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          {already ? (
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
          ) : (
            <Button variant="outline" onClick={() => onApply(false, fields)} data-group-status-only>
              Only the group
            </Button>
          )}
          <Button onClick={() => onApply(true, fields)} disabled={!ready} data-group-status-all>
            {already ? `Set ${tasks}` : `Group and ${tasks}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The group's own status: where the lists place it. Picking one asks whether its tasks take it too. */
export function GroupStatus({ group, readOnly = false }: { group: TaskGroupRef; readOnly?: boolean }) {
  const catalogs = useStatusCatalogs();
  const state = useGroupSave();
  const [asking, setAsking] = useState<TaskStatusDef | null>(null);
  const change = state?.change;
  const saved = change?.kind === "status" && change.group.id === group.id ? change.value : group.listStatus;
  const def = saved && statusOf(catalogOf(catalogs, saved.projectId), saved.status);
  const editable = !readOnly && group.canManage && state;
  const badge = def ? <StatusBadge status={def} /> : (
    <span className="inline-flex h-6 items-center rounded-md border border-dashed border-muted-foreground/45 px-2 text-xs text-muted-foreground">
      {saved ? "Unavailable status" : editable ? "Set status" : "No group status"}
    </span>
  );
  if (!editable) return badge;
  const current = saved?.projectId === group.catalogProjectId ? saved.status : "";
  const apply = (next: TaskStatusDef, applyToTasks: boolean, fields: StatusFields) => {
    setAsking(null);
    const value = { status: next.key, projectId: group.catalogProjectId };
    state.save({ kind: "status", group, value, section: { key: statusSectionKey(next), label: next.label } },
      () => setGroupStatus({ groupId: group.id, ...value, applyToTasks, ...fields }));
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={!!change}
          aria-label={`Change group status for ${groupLabel(group)}, ${def?.label ?? "no status"}`}
          title="Set the group's status, and its tasks' too if you choose"
          data-group-status={group.id}
          className="inline-flex items-center gap-1 rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          {badge}
          <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <StatusMenuItems projectId={group.catalogProjectId} current={current} onPick={setAsking} />
        </DropdownMenuContent>
      </DropdownMenu>
      {asking ? <GroupStatusDialog group={group} status={asking} already={asking.key === current} onClose={() => setAsking(null)} onApply={(applyToTasks, fields) => apply(asking, applyToTasks, fields)} /> : null}
    </>
  );
}

/**
 * The strip along the top of a group's border: the mark, the name, how many are here, and the menu. With `fold`, a
 * chevron before the menu folds the group's rows away and back (a view choice only, so read-only lists get it too).
 */
export function GroupHeading({ group, shown, readOnly = false, fold, className }: { group: TaskGroupRef; shown: number; readOnly?: boolean; fold?: { folded: boolean; toggle: () => void }; className?: string }) {
  const selection = useTaskSelection();
  const unregister = readOnly ? undefined : selection?.unregisterGroup;
  useEffect(() => () => unregister?.(group.id), [unregister, group.id]);
  const destination = selection?.groups[0];
  const checked = selection?.groups.some((entry) => entry.id === group.id);
  return (
    <div className={cn("flex flex-wrap items-center gap-2 border-b border-primary/20 bg-primary/[0.07] px-3 py-1.5 text-[13px] sm:px-4", checked && "bg-primary/15", className)} data-group-heading data-group-header={group.id}>
      <div className="flex min-w-0 flex-1 basis-full items-center gap-2 sm:basis-40">
        {selection && !readOnly && (group.canManage || destination) ? (
          <Checkbox aria-label={`Select group ${groupLabel(group)}`} data-select-group={group.id}
            checked={checked} onCheckedChange={() => selection.toggleGroup(group)} />
        ) : null}
        <Group className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 truncate font-medium text-foreground" data-group-name title={groupLabel(group)}>
          {groupLabel(group)}
        </span>
        <span className="shrink-0 text-muted-foreground tabular-nums" data-group-count>
          {describeGroupCount(shown, group.size)}
        </span>
      </div>
      {destination?.id === group.id ? <span className="text-xs font-medium text-primary">Destination</span> : null}
      <GroupStatus group={group} readOnly={readOnly} />
      {fold ? (
        <button
          type="button"
          aria-expanded={!fold.folded}
          aria-label={`${fold.folded ? "Show" : "Hide"} the tasks of the group ${groupLabel(group)}`}
          title={fold.folded ? "Show the group's tasks" : "Hide the group's tasks"}
          onClick={fold.toggle}
          className={cn("ml-auto grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:ml-0", readOnly && "-mr-1")}
          data-group-fold
        >
          <ChevronDown className={cn("size-4 transition-transform duration-200", fold.folded && "-rotate-90")} aria-hidden />
        </button>
      ) : null}
      {readOnly || !group.canManage ? null : <GroupMenu group={group} className="-mr-1" />}
    </div>
  );
}

/**
 * A group's rows inside one border, as one item of a list of rows: put `TaskRow`s inside. The border is the point:
 * these tasks are on the same level and belong together.
 */
export function TaskGroupBlock({ group, shown, readOnly = false, fold, children }: { group: TaskGroupRef; shown: number; readOnly?: boolean; fold?: { folded: boolean; toggle: () => void }; children: ReactNode }) {
  const phase = useGroupPhase(group.id);
  const folded = fold?.folded ?? false;
  return (
    <li className="p-1.5 sm:p-2" data-task-group={group.id} data-group-shown={shown}>
      <section data-group-save={phase} aria-busy={phase === 'pending'} aria-label={`Group: ${groupLabel(group)}, ${describeGroupCount(shown, group.size)}`} className="overflow-hidden rounded-lg border-2 border-primary/35 bg-primary/[0.025]">
        <GroupHeading group={group} shown={shown} readOnly={readOnly} fold={fold} className={cn("transition-[border-color] duration-300", folded && "border-b-transparent")} />
        {/* Folding glides: the rows' height goes to nothing (a 0fr grid row) and they fade, opening a little slower than
            folding (450ms against 300ms); inert while folded. */}
        <div className={cn("grid transition-[grid-template-rows,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none", folded ? "grid-rows-[0fr] opacity-0 duration-300" : "grid-rows-[1fr] duration-[450ms]")} inert={folded || undefined}>
          <ul className="min-h-0 divide-y divide-primary/15 overflow-hidden">{children}</ul>
        </div>
      </section>
    </li>
  );
}

/**
 * What a task carries when the rest of its group is not on the page (a filter, another section): the group's name
 * and size, linking to the task page's Group section, where all of it is listed.
 */
export function GroupChip({ taskId, group, onClick, className }: { taskId: string; group: TaskGroupRef; onClick?: MouseEventHandler<HTMLAnchorElement>; className?: string }) {
  return (
    <Link
      href={`/tasks/${taskId}#group`}
      prefetch={false}
      onClick={onClick}
      title={group.size === 1 ? groupLabel(group) : `Grouped with ${group.size - 1} other ${group.size - 1 === 1 ? "task" : "tasks"}`}
      className={cn("inline-flex h-5 min-w-0 max-w-[40%] shrink items-center gap-1 rounded-md border border-primary/35 bg-primary/[0.05] px-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground", className)}
      data-group-chip={group.id}
    >
      <Group className="size-3 shrink-0 text-primary" aria-hidden />
      <span className="truncate">{groupLabel(group)}</span>
      <span className="shrink-0 tabular-nums">· {group.size}</span>
    </Link>
  );
}

/**
 * The Group line of a task page's Details: the group it is in (a link to the page's Group section), or, for someone
 * who may group it, "Group with a task…", which opens the search and puts the two together.
 */
export function GroupField({ taskId, title, group, canGroup }: { taskId: string; title: string; group: TaskGroupRef | null; canGroup: boolean }) {
  const [picking, setPicking] = useState(false);
  if (group !== null) {
    return (
      <a href="#group" className="text-link underline-offset-4 hover:underline" data-group-field>
        {groupLabel(group)} · {describeGroupCount(group.size, group.size)}
      </a>
    );
  }
  if (!canGroup) return <span className="text-muted-foreground">Not grouped</span>;
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)} data-group-with>
        <Group aria-hidden />
        Group with a task…
      </Button>
      {picking ? <AttachTaskDialog mode="group" taskIds={[taskId]} title={title} onClose={() => setPicking(false)} /> : null}
    </>
  );
}

type BulkOutcome = { done: number; failed: { id: string; title: string; error: string }[] };

/**
 * "Group together" on the selection bar: an optional name, then the ticked tasks become one new group. `run` is the bar's own runner, so the outcome is told the way every bulk action is.
 */
export function GroupTogetherDialog({ taskIds, pending, onClose, run }: { taskIds: string[]; pending: boolean; onClose: () => void; run: (action: () => Promise<ActionResult<BulkOutcome>>) => void }) {
  const [name, setName] = useState("");
  const count = taskIds.length;
  const apply = () => run(() => groupTasks({ taskIds, name }));
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md" data-group-dialog>
        <DialogHeader>
          <DialogTitle>Group {count} tasks together</DialogTitle>
          <DialogDescription>
            The tasks will appear together and keep their own statuses. Sub-tasks follow their parent.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          <NameField value={name} onChange={setName} />
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={apply} disabled={pending} data-group-apply>
            {pending ? "Working…" : "Group together"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
