"use client";

import { cn } from "cn";
import { Siren } from "lucide-react";
import { useState, useTransition } from "react";
import { setProjectCodeRed } from "@/actions/projects";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { CODE_RED_MODE_LABELS, CODE_RED_MODES, type CodeRedMode } from "@/lib/constants";
import { LIMITS } from "@/lib/limits";
import { toastResult } from "@/lib/toast-result";

// The project page's code-red controls for leaders and admins (2026-12-01 log): Declare opens a small dialog for
// the mode and an optional note shown in the alert header; while it is on, the same place adjusts it or lifts it.

const MODE_HINTS: Record<CodeRedMode, string> = {
  flexible: "Flagged tasks lead My Work and the Active scope; the rest of the project's work greys out.",
  strict: "Everything above — and the unflagged tasks can't be changed at all until the code red is lifted.",
};

/** What the page has of the project: whether the alert is on and with what it was declared. */
type CodeRedState = { id: string; name: string; mode: CodeRedMode | null; note: string | null };

/**
 * One control for the whole cycle: "Declare code red" while it is off; while it is on, a button naming the mode
 * that opens the same dialog to adjust it or lift it. Lifting needs no confirmation — declaring it again is one
 * click, and its tasks were never touched.
 */
export function CodeRedControls({ project }: { project: CodeRedState }) {
  const active = project.mode !== null;
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<CodeRedMode>("strict");
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();

  function show() {
    setMode(project.mode ?? "strict");
    setNote(project.note ?? "");
    setOpen(true);
  }

  const save = (next: { mode: CodeRedMode | null; note: string }) =>
    startTransition(async () => {
      const result = await setProjectCodeRed({ projectId: project.id, mode: next.mode, note: next.note });
      if (result.ok) setOpen(false);
      toastResult(result);
    });

  return (
    <>
      {active ? (
        <Button variant="outline" className="border-status-red-dot/40 text-status-red-fg" onClick={show} data-code-red-adjust>
          <Siren aria-hidden />
          Code red · {CODE_RED_MODE_LABELS[project.mode ?? "strict"]}
        </Button>
      ) : (
        <Button variant="outline" onClick={show} data-code-red-declare>
          <Siren aria-hidden />
          Declare code red
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{active ? `Code red in ${project.name}` : `Declare code red in ${project.name}`}</DialogTitle>
            <DialogDescription>An incident mode for this project: flag the tasks that are the critical work, and everything else steps back until it is lifted.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              save({ mode, note });
            }}
          >
            <Field id="code-red-mode" label="Mode" hint="Flexible only greys the rest of the work; strict stops it being changed.">
              <div className="grid gap-2">
                {CODE_RED_MODES.map((each) => (
                  <button
                    key={each}
                    type="button"
                    onClick={() => setMode(each)}
                    aria-pressed={mode === each}
                    className={cn("rounded-lg border px-3 py-2 text-left text-sm transition-colors", mode === each ? "border-status-red-dot/60 bg-status-red-bg" : "hover:bg-accent/60")}
                  >
                    <span className={cn("font-medium", mode === each && "text-status-red-fg")}>{CODE_RED_MODE_LABELS[each]}</span>
                    <span className={cn("mt-0.5 block text-[13px]", mode === each ? "text-status-red-fg/80" : "text-muted-foreground")}>{MODE_HINTS[each]}</span>
                  </button>
                ))}
              </div>
            </Field>
            <Field id="code-red-note" label="Note" hint="Optional: what the incident is — it shows in the alert header." count={{ value: note, max: LIMITS.blockedReason }}>
              <Textarea id="code-red-note" value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={LIMITS.blockedReason} placeholder="e.g. Production is down" />
            </Field>
            <div className="flex items-center justify-between gap-2">
              <div>{active ? <Button type="button" variant="ghost" className="text-muted-foreground" disabled={pending} onClick={() => save({ mode: null, note: "" })}>Lift code red</Button> : null}</div>
              <Button type="submit" disabled={pending} data-code-red-save>
                {active ? "Save" : "Declare"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
