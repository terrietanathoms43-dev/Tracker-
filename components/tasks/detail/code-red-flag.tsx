"use client";

import { Siren } from "lucide-react";
import { useTransition } from "react";
import { setTaskCodeRed } from "@/actions/tasks";
import { toastResult } from "@/lib/toast-result";

// The task page's code-red flag (2026-12-01 log): a leader or admin marks the task as the critical work while its
// project is under code red — it leads My Work and the Active scope and, under strict, keeps moving while the
// rest of the project is frozen. Others read the flag; they cannot set it.

/** The flag itself: a red chip when it is set (leaders click it to clear), a quiet button while it is not. */
export function CodeRedFlag({ taskId, flagged, canManage }: { taskId: string; flagged: boolean; canManage: boolean }) {
  const [pending, startTransition] = useTransition();
  const toggle = () => startTransition(async () => void toastResult(await setTaskCodeRed({ taskId, codeRed: !flagged })));

  if (!flagged && !canManage) return null;
  if (flagged) {
    return canManage ? (
      <button type="button" disabled={pending} onClick={toggle} title="Clear the code-red flag" data-code-red-flag="on" className="inline-flex h-6 items-center gap-1.5 rounded-md bg-status-red-bg px-2 text-[13px] font-medium whitespace-nowrap text-status-red-fg transition-colors hover:bg-status-red-dot/20">
        <Siren className="size-3.5" aria-hidden />
        Code red
      </button>
    ) : (
      <span className="inline-flex h-6 items-center gap-1.5 rounded-md bg-status-red-bg px-2 text-[13px] font-medium whitespace-nowrap text-status-red-fg" data-code-red-flag="on">
        <Siren className="size-3.5" aria-hidden />
        Code red
      </span>
    );
  }
  return (
    <button type="button" disabled={pending} onClick={toggle} title="Flag as the project's critical work" data-code-red-flag="off" className="inline-flex h-6 items-center gap-1.5 rounded-md border border-dashed px-2 text-[13px] whitespace-nowrap text-muted-foreground transition-colors hover:text-status-red-fg">
      <Siren className="size-3.5" aria-hidden />
      Flag as code red
    </button>
  );
}
