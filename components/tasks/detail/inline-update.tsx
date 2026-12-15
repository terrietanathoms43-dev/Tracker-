"use client";

import { PenLine, Pencil, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { UpdateContext } from "@/lib/tasks/types";
import { FOCUS_UPDATE_EVENT } from "../task-actions";
import { UpdateProgressForm } from "../update-progress-form";

// The Update progress area of the task page: folded away under the header's top row until the Latest progress card's
// Edit button (EditProgressButton), the U key or the palette opens it.

/**
 * The small Edit in the Latest progress card's heading (2026-12-15, in place of the header's big Update progress
 * button): it asks for the Update progress area the way U does, which opens it and puts the cursor in Latest progress.
 */
export function EditProgressButton() {
  // The header owns the area's open state and reports it (UPDATE_OPEN_EVENT), so a second press closes it (2026-12-15).
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const listen = (event: Event) => setOpen((event as CustomEvent<boolean>).detail);
    window.addEventListener(UPDATE_OPEN_EVENT, listen);
    return () => window.removeEventListener(UPDATE_OPEN_EVENT, listen);
  }, []);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-my-1 -mr-2 h-7 gap-1 px-2 text-[13px] font-medium text-muted-foreground hover:text-foreground aria-expanded:text-foreground"
          aria-controls="update-progress"
          aria-expanded={open}
          onClick={() => window.dispatchEvent(new Event(open ? CLOSE_UPDATE_EVENT : FOCUS_UPDATE_EVENT))}
          data-update-progress-toggle
        >
          {open ? <X className="size-3.5" aria-hidden /> : <Pencil className="size-3.5" aria-hidden />}
          {open ? "Close" : "Edit"}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {open ? (
          "Close Update progress"
        ) : (
          <>
            Update progress <kbd className="ml-1 rounded border border-current/30 px-1 font-sans text-[11px]">U</kbd>
          </>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

/** Asks the task header to fold the Update progress area away (the Latest progress card's Close). */
export const CLOSE_UPDATE_EVENT = "trackwise:close-update";
/** The header announces whether the Update progress area is open (detail: boolean), for the card's Edit / Close. */
export const UPDATE_OPEN_EVENT = "trackwise:update-open";

/**
 * The Update progress area, opened downward under the task page's top row. The wrapper with `id="update-progress"`
 * is always there (the task actions look for it to know the page has its own form); the form inside is mounted
 * while it is open. Opening it scrolls it into view and puts the cursor in Latest progress; a saved update folds
 * it away again.
 */
export function InlineUpdate({ context, open, focusKey, onClose }: { context: UpdateContext; open: boolean; /** Changes each time the area is asked for, so U on an open form still brings the cursor back. */ focusKey: number; onClose: () => void }) {
  const progressRef = useRef<HTMLTextAreaElement | null>(null);
  const sectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    sectionRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    progressRef.current?.focus({ preventScroll: true });
  }, [open, focusKey]);

  return (
    <div ref={sectionRef} id="update-progress" className="min-w-0 scroll-mt-20" data-update-progress={open ? "open" : "closed"}>
      {/* Slides open and shut (2026-12-15); the form inside is mounted only while open or closing. */}
      <Collapse open={open}>
        <div className="pt-4">
          <div className="rounded-xl border border-primary/40 bg-primary/5 px-5 py-4 md:px-6">
            {/* Just the title and the close (2026-12-15): the fields say what they want. */}
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" aria-hidden>
                  <PenLine className="size-4" />
                </span>
                <h2 className="text-base font-semibold">Update progress</h2>
              </div>
              <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" aria-label="Close Update progress" onClick={onClose}>
                <X aria-hidden />
              </Button>
            </div>
            <UpdateProgressForm key={`${context.task.status}-${context.task.assigneeIds.join(",")}-${context.task.nextAction ?? ""}`} context={context} progressRef={progressRef} onSaved={onClose} />
          </div>
        </div>
      </Collapse>
    </div>
  );
}
