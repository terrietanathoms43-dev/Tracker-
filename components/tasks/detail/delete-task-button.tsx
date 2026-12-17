"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteWording } from "@/components/tasks/pending-delete";
import { DeleteDialog, deleteTaskWithUndo } from "@/components/tasks/task-menu";
import { canGoBackInApp } from "@/lib/in-app-history";
import type { TaskListItem } from "@/lib/tasks/types";

/**
 * The task page's delete (2026-12-17): under the Details card, an outlined red button the width of the sidebar. It leaves for the screen the
 * person came from at once; the toast there offers Undo, which brings them back to the task, and the delete is
 * only sent when that runs out.
 */
export function DeleteTaskButton({ task }: { task: Pick<TaskListItem, "id" | "title" | "proposal"> }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <button
        type="button"
        data-task-delete
        onClick={() => setConfirming(true)}
        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-destructive/30 bg-card text-sm font-medium text-destructive transition-colors outline-none hover:border-destructive/50 hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-destructive/40"
      >
        <Trash2 className="size-4" aria-hidden />
        {deleteWording(task).verb}
      </button>
      {confirming ? (
        <DeleteDialog
          task={task}
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            deleteTaskWithUndo(task, () => router.push(`/tasks/${task.id}`));
            if (canGoBackInApp()) router.back();
            else router.push("/home");
          }}
        />
      ) : null}
    </>
  );
}
