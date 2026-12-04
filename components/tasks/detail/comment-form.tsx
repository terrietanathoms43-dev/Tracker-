"use client";

import { useState, useTransition } from "react";
import { addComment } from "@/actions/tasks";
import { CharacterCounter } from "@/components/character-counter";
import { AssigneePicker } from "@/components/tasks/assignee-picker";
import { useTaskFormOptions } from "@/components/tasks/use-task-form-options";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { LIMITS } from "@/lib/limits";
import { toastResult } from "@/lib/toast-result";

// The inline Add a comment box above a task's history. Tagging members in a comment tells them they were tagged
// and puts the task in their Needs attention while the comment stays open.

/** "Add a comment": a question or a note for the people on the task, without changing where it stands. */
export function CommentForm({ taskId }: { taskId: string }) {
  const [body, setBody] = useState("");
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { options } = useTaskFormOptions();

  function submit() {
    startTransition(async () => {
      const result = await addComment({ taskId, body, mentionIds });
      if (!result.ok) return setError(result.fieldErrors?.body?.[0] ?? result.error);
      toastResult(result);
      setBody("");
      setMentionIds([]);
      setError(null);
    });
  }

  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Textarea
        aria-label="Add a comment"
        placeholder="Add a comment…"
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
      <div className="flex items-start justify-between gap-3">
        {error ? <p className="text-[13px] text-destructive">{error}</p> : <span />}
        <CharacterCounter value={body} max={LIMITS.comment} />
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[13px] text-muted-foreground">Tag:</span>
        <AssigneePicker
          label="Tag people in this comment"
          value={mentionIds}
          onChange={setMentionIds}
          options={options ? { people: options.people, viewerId: options.viewerId } : null}
          placeholder="Tag someone…"
          className="h-7 w-auto min-w-36 px-2 text-[13px]"
        />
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
