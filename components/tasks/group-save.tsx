"use client";

import { createContext, use, useEffect, useOptimistic, useState, useTransition, type ReactNode } from "react";
import "./group-save.css";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-result";
import type { GroupChange } from "@/lib/tasks/group-preview";

type Outcome = { failed: { id: string }[] } | undefined;
type Feedback = { id?: string; removed: string[]; phase: "saved" | "failed"; failed: string[] };
type Save = (change: GroupChange, action: () => Promise<ActionResult<Outcome>>) => void;
const Context = createContext<{ change: GroupChange | null; feedback: Feedback | null; save: Save } | null>(null);
export const useGroupSave = () => use(Context);

export function useGroupPhase(id: string) {
  const state = useGroupSave();
  if (state?.change && state.change.kind !== "remove" && state.change.group.id === id) return "pending";
  if (state?.feedback?.id === id) return state.feedback.phase;
}

/** Lives above the rows so moving a group or closing the selection bar cannot interrupt a save. */
export function GroupSaveProvider({ children }: { children: ReactNode }) {
  const [change, preview] = useOptimistic<GroupChange | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 850);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const save: Save = (next, action) => {
    if (busy) return;
    setFeedback(null);
    start(async () => {
      preview(next);
      const id = next.kind === "remove" ? undefined : next.group.id;
      const removed = next.kind === "remove" ? next.members.map((member) => member.taskId) : [];
      try {
        const result = await action();
        const failed = result.ok ? result.data?.failed.map((row) => row.id) ?? [] : [];
        if (!result.ok) toast.error(result.error);
        else if (failed.length) toast.warning(result.message, { duration: 10000 });
        // The action refreshes server data in this transition. Drop the preview and show the result together.
        start(() => setFeedback({ id, removed, phase: result.ok ? "saved" : "failed", failed }));
      } catch {
        toast.error("Couldn’t confirm the group change. Refresh to check its status.");
        start(() => setFeedback({ id, removed, phase: "failed", failed: [] }));
      }
    });
  };
  return <Context value={{ change, feedback, save }}>{children}</Context>;
}
