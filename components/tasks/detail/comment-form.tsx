"use client";

import { useMemo, useState, useTransition } from "react";
import { Link2Icon } from "lucide-react";
import { addComment } from "@/actions/tasks";
import { CharacterCounter } from "@/components/character-counter";
import { useTaskFormOptions } from "@/components/tasks/use-task-form-options";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
import { LIMITS } from "@/lib/limits";
import { nameOf } from "@/lib/tasks/people";
import { toastResult } from "@/lib/toast-result";

// The inline Add a comment box above a task's history. Typing @ tags a member (they're notified and the comment
// sits on their My Work while open); typing + references one of the task's evidence links. Both stay as marked-up
// text in the body, and the stored ids survive a label edit or rename.

type LinkOption = { id: string; label: string | null; url: string };
type PersonOption = { value: string; label: string; email: string | null; image: string | null };
type LinkMentionOption = { value: string; label: string; url: string };

/** "Add a comment": a question or a note for the people on the task, without changing where it stands. */
export function CommentForm({ taskId, links }: { taskId: string; links: LinkOption[] }) {
  const [body, setBody] = useState("");
  const [mentionValues, setMentionValues] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { options } = useTaskFormOptions();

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
    if (pending) return;
    const memberIds = new Set(people.map((item) => item.value));
    const linkIds = new Set(linkItems.map((item) => item.value));
    const mentionIds = [...new Set(mentionValues.filter((value) => memberIds.has(value)))];
    const linkMentionIds = [...new Set(mentionValues.filter((value) => linkIds.has(value)))];
    startTransition(async () => {
      const result = await addComment({ taskId, body, mentionIds, linkIds: linkMentionIds });
      if (!result.ok) return setError(result.fieldErrors?.body?.[0] ?? result.error);
      toastResult(result);
      setBody("");
      setMentionValues([]);
      setError(null);
    });
  }

  // minmax(0,1fr): an auto column would grow to the field-sizing textarea's unbreakable content (a long URL) and overflow the card.
  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)] gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Mention triggers={triggers} onValueChange={setMentionValues}>
        <MentionInput
          aria-label="Add a comment"
          placeholder="Add a comment…  Type @ to tag people, + to reference a link"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={2}
          maxLength={LIMITS.comment}
          aria-invalid={error ? true : undefined}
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
                        <Avatar className="size-5">
                          {item.image ? <AvatarImage src={item.image} alt="" /> : null}
                          <AvatarFallback>{item.label[0]}</AvatarFallback>
                        </Avatar>
                        {item.label}
                      </MentionItem>
                    ))}
              </MentionGroup>
            )}
          </MentionList>
          <MentionEmpty>No matches.</MentionEmpty>
        </MentionContent>
      </Mention>
      <div className="flex items-start justify-between gap-3">
        {error ? (
          <p className="text-[13px] text-destructive">{error}</p>
        ) : (
          <p className="text-[12px] text-muted-foreground" data-comment-tip>
            Press <kbd className="rounded border px-1 font-sans text-[11px]">Ctrl</kbd> + <kbd className="rounded border px-1 font-sans text-[11px]">Enter</kbd> to post. Markdown works: **bold**,
            *italic*, `code`, lists and links.
          </p>
        )}
        <CharacterCounter value={body} max={LIMITS.comment} />
      </div>
      {body.trim() !== "" ? (
        <div className="flex justify-end">
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            {pending ? "Posting…" : "Comment"}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
