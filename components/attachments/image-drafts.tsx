"use client";

import { ImagePlus, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { Button } from "@/components/ui/button";
import { compressImage } from "@/lib/attachments/compress";
import { imageRef } from "@/lib/attachments/refs";
import { LIMITS } from "@/lib/limits";
import { cn } from "cn";

// Pasting, dropping or picking an image into a task's description (2026-12-15): each file compresses in the
// browser, uploads at once as a draft (`for=task` — the task may not exist yet), shows under the box, and writes
// its ![[…]](/api/attachments/<id>) ref into the text where the caret was. createTask/editTask claim the refs on
// save; a draft never saved is swept after a day. Same look as the comment box (comment-form.tsx), which uploads
// against an existing task instead.

export type PendingImage = { key: string; preview: string; id?: string; error?: string };

const imageFiles = (files: FileList | null | undefined) => [...(files ?? [])].filter((file) => file.type.startsWith("image/"));

export function useImageDrafts({ value, setValue, field }: { value: string; setValue: Dispatch<SetStateAction<string>>; field: RefObject<HTMLTextAreaElement | null> }) {
  const [images, setImages] = useState<PendingImage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const previews = useRef(new Set<string>());
  const carets = useRef(new Map<string, number>());

  // Object URLs live until the form goes away.
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const uploading = images.some((image) => image.id === undefined && image.error === undefined);

  function update(key: string, patch: Partial<PendingImage>) {
    setImages((current) => current.map((image) => (image.key === key ? { ...image, ...patch } : image)));
  }

  function drop(key: string) {
    setImages((current) => {
      const gone = current.find((image) => image.key === key);
      if (gone) {
        URL.revokeObjectURL(gone.preview);
        previews.current.delete(gone.preview);
      }
      return current.filter((image) => image.key !== key);
    });
    carets.current.delete(key);
  }

  /** Writes `snippet` at `caret` in the textarea's text, on its own line, shifting every later pending caret. */
  function insertAt(caret: number, snippet: string) {
    setValue((current) => {
      const pad = caret > 0 && !current.slice(0, caret).endsWith("\n") ? "\n" : "";
      for (const [key, at] of carets.current) if (at > caret) carets.current.set(key, at + pad.length + snippet.length);
      return `${current.slice(0, caret)}${pad}${snippet}${current.slice(caret)}`;
    });
  }

  async function upload(key: string, file: File) {
    const prepared = await compressImage(file);
    if (prepared instanceof Error) return update(key, { error: prepared.message });
    const form = new FormData();
    form.append("for", "task");
    form.append("file", prepared, file.name || "screenshot");
    try {
      const response = await fetch("/api/attachments", { method: "POST", body: form });
      const reply = (await response.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (!response.ok || !reply?.id) return update(key, { error: reply?.error ?? "The image could not be attached." });
      update(key, { id: reply.id });
      const caret = carets.current.get(key) ?? value.length;
      insertAt(caret, `${imageRef(reply.id)}\n`);
    } catch {
      update(key, { error: "The image could not be uploaded. Check your connection." });
    }
  }

  function addFiles(files: File[]) {
    if (files.length === 0) return;
    const room = LIMITS.attachmentsPerTask - images.length;
    if (room <= 0) return setError(`A task can carry ${LIMITS.attachmentsPerTask} images at most.`);
    if (files.length > room) setError(`Only ${room} more ${room === 1 ? "image fits" : "images fit"}.`);
    const caret = field.current?.selectionStart ?? value.length;
    for (const file of files.slice(0, room)) {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      const key = crypto.randomUUID();
      carets.current.set(key, caret);
      setImages((current) => [...current, { key, preview }]);
      void upload(key, file);
    }
  }

  /** The textarea's onPaste handler: takes image files, leaves text pastes to the browser. */
  function onPaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = imageFiles(event.clipboardData.files);
    if (files.length === 0) return;
    if (!event.clipboardData.types.includes("text/plain")) event.preventDefault();
    addFiles(files);
  }

  return { images, uploading, error, addFiles, drop, onPaste, imageFiles };
}

/** The strip of pending uploads under a description field — thumbnails while they upload, red when refused. */
export function PendingImages({ images, onDrop }: { images: PendingImage[]; onDrop: (key: string) => void }) {
  if (images.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Images to attach" data-task-images>
      {images.map((image) => (
        <li key={image.key} className={cn("relative size-20 overflow-hidden rounded-md border bg-muted", image.error && "border-destructive")} data-task-image={image.id ? "ready" : image.error ? "error" : "uploading"}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, not an optimisable asset */}
          <img src={image.preview} alt="" className={cn("size-full object-cover", (!image.id || image.error) && "opacity-50")} />
          {!image.id && !image.error ? <Loader2 className="absolute inset-0 m-auto size-5 animate-spin text-foreground" aria-label="Uploading" /> : null}
          <button type="button" onClick={() => onDrop(image.key)} aria-label="Remove image" className="absolute top-1 right-1 rounded-full bg-background/90 p-0.5 shadow-sm hover:bg-background">
            <X className="size-3.5" aria-hidden />
          </button>
          {image.error ? <span className="sr-only">{image.error}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** The small paperclip-style attach button that opens a file picker for the description forms. */
export function ImagePickButton({ onPick, disabled }: { onPick: (files: File[]) => void; disabled?: boolean }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={picker}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={(event) => {
          onPick(imageFiles(event.target.files));
          event.target.value = "";
        }}
      />
      <Button type="button" size="icon" variant="ghost" className="size-7" onClick={() => picker.current?.click()} aria-label="Attach an image" title="Attach an image" disabled={disabled}>
        <ImagePlus className="size-4" aria-hidden />
      </Button>
    </>
  );
}
