"use client";

import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { CreateDefaults } from "@/lib/tasks/types";
import { CommandPalette, rememberRecentTask } from "./command-palette";
import { CreateTaskDialog, TransitionDialog, UpdateProgressDialog } from "./task-dialogs";
import { useShortcuts } from "./use-shortcuts";
import { prefetchTaskFormOptions } from "./use-task-form-options";

// The task actions every screen can reach: New task (N jumps to the page's quick-add bar, or opens the dialog
// where there is none), Update progress (U on a task page), the status
// dialogs and the command palette (⌘K). One provider in app/(app)/layout.tsx owns the dialogs, so a row on
// any page opens the same form.

/** Fired on the task page to scroll to and focus its inline Update progress form. */
export const FOCUS_UPDATE_EVENT = "trackwise:focus-update";

/** Fired on the task page (S, or the palette) to open the + button's "Add a sub-task" dialog. */
export const ADD_SUB_TASK_EVENT = "trackwise:add-sub-task";

/** The task page's + button carries this attribute; S and the palette act only where it is (a task that may have sub-tasks, for someone who may add them). */
export const ADD_SUB_TASK_ATTRIBUTE = "data-add-sub-task";

/** Whether the page shows a + for a sub-task (a page the router keeps hidden doesn't count). */
export function canAddSubTaskHere(): boolean {
  return [...document.querySelectorAll<HTMLElement>(`[${ADD_SUB_TASK_ATTRIBUTE}]`)].some((button) => button.checkVisibility?.() ?? button.offsetParent !== null);
}

/** The quick-add bar's text box carries this attribute, so N can find it. */
export const QUICK_ADD_ATTRIBUTE = "data-quick-add";

/** Focuses the page's quick-add bar; false when the page has none (a page the router keeps hidden doesn't count). */
function focusQuickAdd(): boolean {
  const input = [...document.querySelectorAll<HTMLElement>(`[${QUICK_ADD_ATTRIBUTE}]`)].find((box) => box.checkVisibility?.() ?? box.offsetParent !== null);
  if (input === undefined) return false;
  input.scrollIntoView({ block: "nearest" });
  input.focus();
  return true;
}

export type TaskActions = {
  /** `onCreated` runs once the dialog has created the task (the quick-add bar clears itself then). */
  openCreate: (defaults?: CreateDefaults, onCreated?: (id: string) => void) => void;
  openUpdate: (taskId: string) => void;
  openTransition: (taskId: string, status: string) => void;
  openPalette: () => void;
  /** The task whose page is open and which the viewer may update (registered by <CurrentTask>). */
  currentTaskId: string | null;
  setCurrentTask: (taskId: string | null) => void;
};

const TaskActionsContext = createContext<TaskActions | null>(null);

/** The task actions; any client component under the app shell may call them. */
export function useTaskActions(): TaskActions {
  const value = use(TaskActionsContext);
  if (value === null) throw new Error("useTaskActions must be used inside TaskActionsProvider");
  return value;
}

/**
 * Rendered by the task page so U and the palette know which task is open (reading the URL here would block
 * prerendering), and so the palette's Recent list remembers it.
 */
export function CurrentTask({ id, title, actionable = true }: { id: string; title: string; actionable?: boolean }) {
  const { setCurrentTask } = useTaskActions();
  useEffect(() => {
    rememberRecentTask({ id, title });
    if (!actionable) return;
    setCurrentTask(id);
    return () => setCurrentTask(null);
  }, [id, title, actionable, setCurrentTask]);
  return null;
}

export function TaskActionsProvider({ children }: { children: ReactNode }) {
  const [currentTaskId, setCurrentTaskId] = useState<string | null>(null);
  const [create, setCreate] = useState<{ open: boolean; defaults: CreateDefaults; onCreated?: (id: string) => void }>({ open: false, defaults: {} });
  const [updateTaskId, setUpdateTaskId] = useState<string | null>(null);
  const [transition, setTransition] = useState<{ taskId: string; status: string } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // The New task dialog's pickers are fetched once the page is idle, so the first N opens a ready form.
  useEffect(() => {
    const timer = window.setTimeout(prefetchTaskFormOptions, 1500);
    return () => window.clearTimeout(timer);
  }, []);

  const openUpdate = useCallback(
    (taskId: string) => {
      // On the task's own page the inline form is the place to write it.
      if (taskId === currentTaskId && document.getElementById("update-progress")) window.dispatchEvent(new Event(FOCUS_UPDATE_EVENT));
      else setUpdateTaskId(taskId);
    },
    [currentTaskId],
  );

  const actions = useMemo<TaskActions>(
    () => ({
      openCreate: (defaults = {}, onCreated) => setCreate({ open: true, defaults, onCreated }),
      openUpdate,
      openTransition: (taskId, status) => setTransition({ taskId, status }),
      openPalette: () => setPaletteOpen(true),
      currentTaskId,
      setCurrentTask: setCurrentTaskId,
    }),
    [openUpdate, currentTaskId],
  );

  useShortcuts({
    onCreate: () => {
      if (!focusQuickAdd()) setCreate({ open: true, defaults: {} });
    },
    onUpdate: () => {
      if (currentTaskId) openUpdate(currentTaskId);
    },
    onSubTask: () => {
      if (!canAddSubTaskHere()) return false;
      window.dispatchEvent(new Event(ADD_SUB_TASK_EVENT));
      return true;
    },
    onPalette: () => setPaletteOpen((open) => !open),
  });

  return (
    <TaskActionsContext value={actions}>
      {children}
      <CreateTaskDialog
        open={create.open}
        defaults={create.defaults}
        onCreated={create.onCreated}
        onClose={() => setCreate({ open: false, defaults: {} })}
      />
      <UpdateProgressDialog taskId={updateTaskId} onClose={() => setUpdateTaskId(null)} />
      <TransitionDialog target={transition} onClose={() => setTransition(null)} />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </TaskActionsContext>
  );
}
