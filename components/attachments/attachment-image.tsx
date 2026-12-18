"use client";

import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { attachmentSrc } from "@/lib/attachments/refs";

// One image inside markdown text (2026-12-15): an inline preview that opens full size in a dialog, with a way out
// to a tab of its own — the same viewer a comment's previews use. Only /api/attachments/<id> sources draw;
// anything else renders as a link (the renderer decides, components/markdown.tsx).

export function AttachmentImage({ id, alt }: { id: string; alt: string }) {
  const [open, setOpen] = useState(false);
  const label = alt === "" ? "Attached image" : alt;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="block max-w-full overflow-hidden rounded-md border bg-background transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        aria-label={`Open ${label} full size`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a private, signed-in image route; nothing for the optimiser to do */}
        <img src={attachmentSrc(id)} alt={label} loading="lazy" className="h-auto max-h-64 w-auto max-w-full object-contain" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[95dvh] w-[min(96vw,80rem)] max-w-none gap-3 overflow-auto p-3 sm:max-w-none sm:p-4">
          <DialogHeader className="flex-row items-center justify-between gap-3 pr-8">
            <DialogTitle className="text-sm font-medium">{label}</DialogTitle>
            <DialogDescription className="sr-only">The image at full size.</DialogDescription>
            <a href={attachmentSrc(id)} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-link underline-offset-4 hover:underline">
              Open in new tab
              <ExternalLink className="size-3.5" aria-hidden />
            </a>
          </DialogHeader>
          {/* eslint-disable-next-line @next/next/no-img-element -- same private route as the preview */}
          <img src={attachmentSrc(id)} alt={label} className="mx-auto h-auto max-h-[80dvh] w-auto max-w-full object-contain" />
        </DialogContent>
      </Dialog>
    </>
  );
}
