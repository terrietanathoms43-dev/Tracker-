"use client";

import { PenLine, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { UpdateContext } from "@/lib/tasks/types";
import { UpdateProgressForm } from "../update-progress-form";
import { AddLink } from "./add-link";

// The Update progress area of the task page: folded away under the header's top row until the Update progress
// button, the U key or the palette opens it.

/**
 * The Update progress area, opened downward under the task page's top row. The wrapper with `id="update-progress"`
 * is always there (the task actions look for it to know the page has its own form); the form inside is mounted
 * while it is open. Opening it scrolls it into view and puts the cursor in Latest progress; a saved update folds
 * it away again.
 */
export function InlineUpdate({ context, fresh, open, focusKey, onClose }: { context: UpdateContext; fresh: boolean; open: boolean; /** Changes each time the area is asked for, so U on an open form still brings the cursor back. */ focusKey: number; onClose: () => void }) {
  const progressRef = useRef<HTMLTextAreaElement | null>(null);
  const sectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    sectionRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    progressRef.current?.focus({ preventScroll: true });
  }, [open, focusKey]);

  return (
    <div ref={sectionRef} id="update-progress" className="min-w-0 scroll-mt-20" data-update-progress={open ? "open" : "closed"}>
      {open ? (
        <div className="mt-4 rounded-xl border border-primary/40 bg-primary/5 px-5 py-4 md:px-6">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" aria-hidden>
                <PenLine className="size-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold">Update progress</h2>
                <p className="text-[13px] text-muted-foreground">
                  {fresh ? "Leave a note for whoever picks this up next, including you: " : ""}
                  what you did, what happens next, and the status this update leaves the task in. Then Save update.
                </p>
              </div>
            </div>
            <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" aria-label="Close Update progress" onClick={onClose}>
              <X aria-hidden />
            </Button>
          </div>
          <UpdateProgressForm key={`${context.task.status}-${context.task.assigneeIds.join(",")}-${context.task.nextAction ?? ""}`} context={context} progressRef={progressRef} onSaved={onClose} />
          {context.frozen ? null : (
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-primary/20 pt-3">
              <span className="text-[13px] text-muted-foreground">Evidence without an update:</span>
              <AddLink taskId={context.task.id} max={context.evidenceLimit} />
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
