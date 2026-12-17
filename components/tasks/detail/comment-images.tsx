"use client";

import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { HistoryItem } from "@/lib/tasks/types";

// The images pasted into a comment (2026-12-14): small previews under the text; one opens full size in a dialog,
// with a way out to a tab of its own. The browser keeps each image once loaded (it never changes).

export const attachmentSrc = (id: string) => `/api/attachments/${id}`;

export function CommentImages({ images, author }: { images: HistoryItem["images"]; author: string }) {
  const [open, setOpen] = useState<string | null>(null);
  if (images.length === 0) return null;
  const shown = images.find((image) => image.id === open) ?? null;
  const alt = `Screenshot attached by ${author}`;
  return (
    <>
      <ul className="flex flex-wrap gap-2 px-3 pb-2" data-comment-image-list>
        {images.map((image, index) => (
          <li key={image.id}>
            <button
              type="button"
              onClick={() => setOpen(image.id)}
              className="block overflow-hidden rounded-md border bg-background transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={`Open image ${index + 1} of ${images.length} full size`}
              data-comment-image-open={image.id}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a private, signed-in image route; nothing for the optimiser to do */}
              <img
                src={attachmentSrc(image.id)}
                alt={alt}
                width={image.width}
                height={image.height}
                loading="lazy"
                className="h-auto max-h-40 w-auto max-w-[min(18rem,100%)] object-contain"
              />
            </button>
          </li>
        ))}
      </ul>
      <Dialog open={shown !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="max-h-[95dvh] w-[min(96vw,80rem)] max-w-none gap-3 overflow-auto p-3 sm:max-w-none sm:p-4">
          <DialogHeader className="flex-row items-center justify-between gap-3 pr-8">
            <DialogTitle className="text-sm font-medium">{alt}</DialogTitle>
            <DialogDescription className="sr-only">The image at full size.</DialogDescription>
            {shown ? (
              <a href={attachmentSrc(shown.id)} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-link underline-offset-4 hover:underline">
                Open in new tab
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
            ) : null}
          </DialogHeader>
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element -- same private route as the preview
            <img src={attachmentSrc(shown.id)} alt={alt} width={shown.width} height={shown.height} className="mx-auto h-auto max-h-[80dvh] w-auto max-w-full object-contain" />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
