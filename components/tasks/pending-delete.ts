"use client";

import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-result";
import type { TaskListItem } from "@/lib/tasks/types";

// Delete with Undo (2026-12-17, the owner's "tasks are too hard to delete"). After the confirm, a delete hides the
// task at once and shows "Deleted … · Undo" for 30 seconds; only when that runs out is the delete sent, through the same
// server action and rules as before. Undo before then simply shows the task again: nothing was deleted yet.
// No schema change: there is no trash and nothing to restore once the delete has gone through.

export const UNDO_MS = 30_000;

type Pending = { ids: string[]; timer: ReturnType<typeof setTimeout>; send: () => void };

const pending = new Map<string, Pending>();
let hidden: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function setHidden(next: Set<string>) {
  hidden = next;
  for (const listener of listeners) listener();
}
function hide(ids: string[]) {
  setHidden(new Set([...hidden, ...ids]));
}
function show(ids: string[]) {
  const next = new Set(hidden);
  for (const id of ids) next.delete(id);
  setHidden(next);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const EMPTY: ReadonlySet<string> = new Set();

/** Ids waiting to be deleted (or already deleted this session): lists and cards leave them out. */
export function useHiddenTaskIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => hidden, () => EMPTY);
}

/** What the delete is called for this task: a proposal is withdrawn, a local task is the maker's own. */
export function deleteWording(task: Pick<TaskListItem, "proposal">): { verb: string; done: string } {
  if (task.proposal === "pending" || task.proposal === "declined") return { verb: "Withdraw proposal", done: "Proposal withdrawn" };
  if (task.proposal === "local") return { verb: "Delete local task", done: "Local task deleted" };
  return { verb: "Delete task", done: "Task deleted" };
}

type Failed = { id: string; title: string; error: string };

/**
 * Hides `ids`, offers Undo for UNDO_MS, then runs `send`. A refusal shows the task again with the reason;
 * a bulk result's `failed` entries come back one by one. Pages that unload first send at once (best effort).
 */
export function deleteWithUndo({
  ids,
  message,
  send,
  onUndo,
}: {
  ids: string[];
  message: string;
  send: () => Promise<ActionResult<unknown>>;
  /** After Undo, e.g. the task page's delete returns to the task it left. */
  onUndo?: () => void;
}) {
  if (ids.length === 0) return;
  const key = ids.join(",");
  hide(ids);
  const run = async () => {
    pending.delete(key);
    try {
      const result = await send();
      if (!result.ok) {
        show(ids);
        toast.error(result.error);
        return;
      }
      const failed = (result.data as { failed?: Failed[] } | undefined)?.failed ?? [];
      if (failed.length > 0) {
        show(failed.map((f) => f.id));
        toast.error(`Couldn't delete ${failed.map((f) => `“${f.title}”`).join(", ")}: ${failed[0].error}`);
      }
      // A deleted task stays hidden: the refreshed page no longer has it, and nothing flickers back meanwhile.
    } catch {
      show(ids);
      toast.error("The delete didn't go through. Try again.");
    }
  };
  const timer = setTimeout(run, UNDO_MS);
  pending.set(key, { ids, timer, send: run });
  toast(message, {
    id: `delete-${key}`,
    duration: UNDO_MS,
    action: {
      label: "Undo",
      onClick: () => {
        const entry = pending.get(key);
        if (!entry) return;
        clearTimeout(entry.timer);
        pending.delete(key);
        show(entry.ids);
        onUndo?.();
      },
    },
  });
}

// Leaving the site (closing the tab, a full reload) would lose a waiting delete: send it now instead.
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    for (const entry of [...pending.values()]) {
      clearTimeout(entry.timer);
      entry.send();
    }
  });
}
