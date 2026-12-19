"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ImagePlus, Link2Icon, Loader2, X } from "lucide-react";
import { addComment } from "@/actions/tasks";
import { CharacterCounter } from "@/components/character-counter";
import { useTaskFormOptions } from "@/components/tasks/use-task-form-options";
import { MentionAvatar } from "@/components/user-avatar";
import { Button } from "@/components/ui/button";
import {
  Mention,
  MentionContent,
  MentionEmpty,
  MentionGroup,
  MentionGroupLabel,
  MentionInput,
  MentionItem,
  MentionItemIcon,
  MentionList,
  MentionStatus,
  type MentionTrigger,
} from "@/components/ui/mention";
import { compressImage } from "@/lib/attachments/compress";
import { LIMITS } from "@/lib/limits";
import { nameOf } from "@/lib/tasks/people";
import { toastResult } from "@/lib/toast-result";
import { cn } from "cn";

// The inline Add a comment box above a task's history. Typing @ tags a member (they're notified and the comment
// sits on their My Work while open); typing + references one of the task's evidence links. Both stay as marked-up
// text in the body, and the stored ids survive a label edit or rename. Pasting, dropping or picking an image
// (2026-12-14) compresses it in the browser, uploads it at once (/api/attachments) and shows it under the box; the
// comment claims it when posted, and may be images alone.

type LinkOption = { id: string; label: string | null; url: string };
type PersonOption = { value: string; label: string; email: string | null; image: string | null };
type LinkMentionOption = { value: string; label: string; url: string };
/** One image in the comment box: uploading, ready (with its stored id), or refused. */
type Pending = { key: string; preview: string; id?: string; error?: string };

const imageFiles = (files: FileList | null | undefined) => [...(files ?? [])].filter((file) => file.type.startsWith("image/"));

/** Both the task page and the chat panel post to the same workspace-visible thread. */
export function CommentForm({ taskId, links, inChat, onPosted }: {
  taskId: string; links: LinkOption[]; inChat?: boolean; onPosted?: () => void;
}) {
  const [body, setBody] = useState("");
  const [mentionValues, setMentionValues] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [images, setImages] = useState<Pending[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const previews = useRef(new Set<string>());
  const { options } = useTaskFormOptions();

  // Object URLs live until the form goes away.
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const uploading = images.some((image) => image.id === undefined && image.error === undefined);
  const ready = images.filter((image) => image.id !== undefined);

  function update(key: string, patch: Partial<Pending>) {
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
  }

  async function upload(key: string, file: File) {
    const prepared = await compressImage(file);
    if (prepared instanceof Error) return update(key, { error: prepared.message });
    const form = new FormData();
    form.append("taskId", taskId);
    form.append("file", prepared, file.name || "screenshot");
    try {
      const response = await fetch("/api/attachments", { method: "POST", body: form });
      const reply = (await response.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (!response.ok || !reply?.id) return update(key, { error: reply?.error ?? "The image could not be attached." });
      update(key, { id: reply.id });
    } catch {
      update(key, { error: "The image could not be uploaded. Check your connection." });
    }
  }

  function addFiles(files: File[]) {
    if (files.length === 0) return;
    const room = LIMITS.attachmentsPerComment - images.length;
    if (room <= 0) return setError(`A comment can carry ${LIMITS.attachmentsPerComment} images at most.`);
    if (files.length > room) setError(`Only ${room} more ${room === 1 ? "image fits" : "images fit"} in this comment.`);
    const added = files.slice(0, room).map((file) => {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      return { file, image: { key: crypto.randomUUID(), preview } satisfies Pending };
    });
    setImages((current) => [...current, ...added.map((each) => each.image)]);
    for (const { file, image } of added) void upload(image.key, file);
  }

  const people = useMemo<PersonOption[]>(
    () => (options?.people ?? []).map((person) => ({ value: person.id, label: nameOf(person), email: person.email, image: person.image })),
    [options],
  );
  const linkItems = useMemo<LinkMentionOption[]>(() => links.map((link) => ({ value: link.id, label: link.label ?? link.url, url: link.url })), [links]);
  const triggers = useMemo<MentionTrigger[]>(
    () => [
      // No `spaces` (SDK word cap off): a space ends the query, so the menu only lives while the caret is
      // inside the word right after the trigger — labels with spaces still insert as whole tokens.
      { char: "@", items: people },
      { char: "+", items: linkItems },
    ],
    [people, linkItems],
  );

  function submit() {
    if (pending || uploading) return;
    if (body.trim() === "" && ready.length === 0) return;
    const memberIds = new Set(people.map((item) => item.value));
    const linkIds = new Set(linkItems.map((item) => item.value));
    const mentionIds = [...new Set(mentionValues.filter((value) => memberIds.has(value)))];
    const linkMentionIds = [...new Set(mentionValues.filter((value) => linkIds.has(value)))];
    startTransition(async () => {
      const result = await addComment({ taskId, body, mentionIds, linkIds: linkMentionIds, attachmentIds: ready.map((image) => image.id!) });
      if (!result.ok) return setError(result.fieldErrors?.body?.[0] ?? result.error);
      toastResult(result);
      setBody("");
      setMentionValues([]);
      setError(null);
      images.forEach((image) => {
        URL.revokeObjectURL(image.preview);
        previews.current.delete(image.preview);
      });
      setImages([]);
      onPosted?.();
    });
  }

  // minmax(0,1fr): an auto column would grow to the field-sizing textarea's unbreakable content (a long URL) and overflow the card.
  return (
    <form
      className={cn("grid grid-cols-[minmax(0,1fr)] gap-2 rounded-md", dragging && "outline-2 outline-offset-4 outline-dashed outline-ring")}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(false);
        addFiles(imageFiles(event.dataTransfer.files));
      }}
      data-comment-form
    >
      <Mention triggers={triggers} onValueChange={setMentionValues}>
        <MentionInput
          aria-label="Add a comment"
          aria-describedby={inChat ? "chat-comment-visibility" : undefined}
          placeholder="Add a comment…  Type @ to tag people, + to reference a link"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={2}
          maxLength={LIMITS.comment}
          aria-invalid={error ? true : undefined}
          onPaste={(event) => {
            const files = imageFiles(event.clipboardData.files);
            if (files.length === 0) return;
            // A screenshot carries no text: take the image. Copied text with an image keeps its text too.
            if (!event.clipboardData.types.includes("text/plain")) event.preventDefault();
            addFiles(files);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <MentionStatus />
        <MentionContent>
          <MentionList>
            {(state) => (
              <MentionGroup>
                <MentionGroupLabel>{state.trigger === "+" ? "Evidence links" : "People"}</MentionGroupLabel>
                {state.trigger === "+"
                  ? (state.items as LinkMentionOption[]).map((item) => (
                      <MentionItem key={item.value} value={item.value} label={item.label}>
                        <MentionItemIcon>
                          <Link2Icon />
                        </MentionItemIcon>
                        <span className="min-w-0 truncate">{item.label}</span>
                      </MentionItem>
                    ))
                  : (state.items as PersonOption[]).map((item) => (
                      <MentionItem key={item.value} value={item.value} label={item.label}>
                        <MentionAvatar label={item.label} image={item.image} />
                        {item.label}
                      </MentionItem>
                    ))}
              </MentionGroup>
            )}
          </MentionList>
          <MentionEmpty>No matches.</MentionEmpty>
        </MentionContent>
      </Mention>
      {images.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label="Images to post" data-comment-images>
          {images.map((image) => (
            <li key={image.key} className={cn("relative size-20 overflow-hidden rounded-md border bg-muted", image.error && "border-destructive")} data-comment-image={image.id ? "ready" : image.error ? "error" : "uploading"}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, not an optimisable asset */}
              <img src={image.preview} alt="" className={cn("size-full object-cover", (!image.id || image.error) && "opacity-50")} />
              {!image.id && !image.error ? <Loader2 className="absolute inset-0 m-auto size-5 animate-spin text-foreground" aria-label="Uploading" /> : null}
              <button type="button" onClick={() => drop(image.key)} aria-label="Remove image" className="absolute top-1 right-1 rounded-full bg-background/90 p-0.5 shadow-sm hover:bg-background">
                <X className="size-3.5" aria-hidden />
              </button>
              {image.error ? <span className="sr-only">{image.error}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {images.find((image) => image.error) ? <p className="text-[13px] text-destructive" data-comment-image-error>{images.find((image) => image.error)!.error}</p> : null}
      <div className="flex items-start justify-between gap-3">
        {inChat ? (
          <div className="self-center text-[13px]">
            <p id="chat-comment-visibility" className="text-muted-foreground">Task comments are visible to the whole workspace.</p>
            {error && <p role="alert" className="text-destructive">{error}</p>}
          </div>
        ) : error ? (
          <p className="text-[13px] text-destructive">{error}</p>
        ) : (
          <p className="text-[12px] text-muted-foreground" data-comment-tip>
            Press <kbd className="rounded border px-1 font-sans text-[11px]">Ctrl</kbd> + <kbd className="rounded border px-1 font-sans text-[11px]">Enter</kbd> to post. Paste a screenshot to attach it. Markdown
            works: **bold**, *italic*, `code`, lists and links.
          </p>
        )}
        <div className="flex shrink-0 items-center gap-2">
          <CharacterCounter value={body} max={LIMITS.comment} />
          <input
            ref={picker}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(event) => {
              addFiles(imageFiles(event.target.files));
              event.target.value = "";
            }}
          />
          <Button type="button" size="icon" variant="ghost" className="size-7" onClick={() => picker.current?.click()} aria-label="Attach an image" title="Attach an image" disabled={images.length >= LIMITS.attachmentsPerComment}>
            <ImagePlus className="size-4" aria-hidden />
          </Button>
        </div>
      </div>
      {body.trim() !== "" || images.length > 0 ? (
        <div className="flex justify-end">
          <Button type="submit" size="sm" variant="outline" disabled={pending || uploading || (body.trim() === "" && ready.length === 0)}>
            {pending ? "Posting…" : uploading ? "Uploading…" : "Comment"}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
