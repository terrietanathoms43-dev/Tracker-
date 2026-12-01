"use client";

import { Plus } from "lucide-react";
import { useState, useTransition } from "react";
import { addLink } from "@/actions/tasks";
import { EvidenceFields, emptyEvidence, evidenceToSend, type EvidenceDraft } from "@/components/tasks/evidence-fields";
import { Button } from "@/components/ui/button";
import { LIMITS } from "@/lib/limits";
import { toastResult } from "@/lib/toast-result";

// Adding evidence links on the task page without writing an update.

/** "Add link": evidence without writing an update (a commit, a ticket, a document) — several at a time. */
export function AddLink({ taskId, max = LIMITS.evidenceLinks }: { taskId: string; max?: number }) {
  const [open, setOpen] = useState(false);
  const [links, setLinks] = useState<EvidenceDraft[]>([emptyEvidence]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!open) {
    return (
      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-[13px] text-muted-foreground" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Add link
      </Button>
    );
  }
  const close = () => {
    setOpen(false);
    setLinks([emptyEvidence]);
    setError(null);
  };
  return (
    <form
      className="grid w-full gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await addLink({ taskId, links: evidenceToSend(links) });
          if (!result.ok) return setError(result.fieldErrors?.links?.[0] ?? result.error);
          toastResult(result);
          close();
        });
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") close();
      }}
    >
      <EvidenceFields links={links} onChange={setLinks} max={max} autoFocus error={error ?? undefined} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || evidenceToSend(links).length === 0}>
          {pending ? "Adding…" : "Add link"}
        </Button>
      </div>
    </form>
  );
}
