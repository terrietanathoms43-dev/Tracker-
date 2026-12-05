"use client";

import { GitMerge, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AttachTaskDialog } from "../attach-task-dialog";
import { QuickAddTask } from "../quick-add-task";
import { ADD_SUB_TASK_EVENT } from "../task-actions";

// The small + beside Update progress on a task page (2026-11-30): the way to add a sub-task (2026-11-08 log). It opens
// the add bar made for this task, under "Attach an existing task…" (at the top since 2026-12-05) for work that already exists and belongs under it.
// The Sub-tasks section further down lists them; it has no add bar of its own. S, or "Add a sub-task" in the ⌘K
// palette, opens it too (ADD_SUB_TASK_EVENT); the key is named in the button's tooltip, not beside it.

export function AddSubTaskButton({
  task,
  subTaskIds,
  today,
}: {
  task: {
    id: string;
    title: string;
    projectId: string | null;
    goalId: string | null;
  };
  subTaskIds: string[];
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const [attaching, setAttaching] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(ADD_SUB_TASK_EVENT, show);
    return () => window.removeEventListener(ADD_SUB_TASK_EVENT, show);
  }, []);

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant="outline" size="icon" aria-label="Add a sub-task" aria-keyshortcuts="S" onClick={() => setOpen(true)} data-add-sub-task>
            <Plus />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          Add a sub-task
          <kbd className="ml-2 rounded border border-current/25 px-1 font-sans text-[11px] opacity-70">S</kbd>
        </TooltipContent>
      </Tooltip>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl" data-sub-task-dialog>
          <DialogHeader>
            <DialogTitle>Add a sub-task</DialogTitle>
            <DialogDescription className="break-words">It is attached to “{task.title}”, in its project and goal, and moves with it.</DialogDescription>
          </DialogHeader>
          {/* Attaching work that already exists comes first (2026-12-05), where it is seen before the add bar. */}
          <Button
            type="button"
            variant="outline"
            className="w-full justify-start border-primary/40 text-primary hover:text-primary"
            onClick={() => {
              setOpen(false);
              setAttaching(true);
            }}
            data-attach-existing
          >
            <GitMerge aria-hidden />
            Attach an existing task…
          </Button>
          <div className="flex items-center gap-3 text-[12px] text-muted-foreground" aria-hidden>
            <span className="h-px flex-1 bg-border" />
            or make a new one
            <span className="h-px flex-1 bg-border" />
          </div>
          <div className="min-w-0">
            <QuickAddTask
              today={today}
              defaults={{
                parentId: task.id,
                projectId: task.projectId ?? "",
                goalId: task.goalId ?? "",
              }}
            />
          </div>
        </DialogContent>
      </Dialog>
      {attaching ? <AttachTaskDialog parentId={task.id} excludeIds={[task.id, ...subTaskIds]} title="Pick the task that belongs under this one." onClose={() => setAttaching(false)} /> : null}
    </>
  );
}
