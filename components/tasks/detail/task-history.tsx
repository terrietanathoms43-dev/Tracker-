"use client";

import { cn } from "cn";
import { Markdown } from "@/components/markdown";
import { ArrowRight, AtSign, Check, CheckCircle2, ChevronsUpDown, Hourglass, Link2, ListPlus, RotateCcw } from "lucide-react";
import { TaskLink } from "@/components/tasks/task-link";
import { Fragment, useEffect, useState, useTransition, type ReactNode } from "react";
import { assignComment, loadHistory, setCommentResolved } from "@/actions/tasks";
import { StatusIcon } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { UserAvatar } from "@/components/user-avatar";
import { useStatusCatalogs } from "@/components/status-catalog";
import { catalogOf, statusDef } from "@/lib/statuses";
import { LIMITS } from "@/lib/limits";
import { useTaskFormOptions } from "@/components/tasks/use-task-form-options";
import { commentWaitsMessage, titleFromComment, waitsForLabel } from "@/lib/tasks/comment-tasks";
import { historyFilterCookie } from "@/lib/tasks/history-filter";
import { sameIds } from "@/lib/tasks/assignees";
import { nameOf } from "@/lib/tasks/people";
import type { HistoryFilter, HistoryItem, HistoryPage } from "@/lib/tasks/types";
import { toastResult } from "@/lib/toast-result";
import { useTaskActions } from "../task-actions";
import { CommentForm } from "./comment-form";
import { imageRef } from "@/lib/attachments/refs";
import { CommentImages } from "./comment-images";

// Comments and history on the task page, newest first, 20 at a time. A comment is open until someone resolves
// it, and a task with an open comment can't be completed (docs/PLAN.md, 2026-10-30 log). "Make a task" on a
// comment (2026-11-07 log) opens the New task form with the comment as the task: its first line as the title,
// the whole of it quoted in the description with a link back here, in the source task’s project and goal (neither can be
// changed). New comment tasks are attached as sub-tasks of their source; the comment carries a chip for each task
// made from it, waits for them (no Resolve while one is open) and resolves itself when the last is closed;
// reopening one opens the comment again. "Make a task" stays, for a second task from the same comment.

/** Where the comments live, for the task the button makes. */
export type HistoryTask = {
  id: string;
  title: string;
  projectId: string | null;
  goalId: string | null;
  commentSubtaskBlock: string | null;
};

/** "Make a task" on one open comment: the New task dialog, prefilled from the comment and linked to it. */
function MakeTaskButton({ task, item }: { task: HistoryTask; item: HistoryItem }) {
  const { openCreate } = useTaskActions();
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-7 shrink-0 text-[13px] text-muted-foreground"
      aria-label={`Make a sub-task from the comment by ${nameOf(item.actor)}`}
      data-make-task
      onClick={() =>
        openCreate({
          title: item.body ? titleFromComment(item.body, LIMITS.taskTitle) : `Follow up on the screenshot from ${nameOf(item.actor)}`,
          // The comment's images go in as markdown refs: they draw in the description, and createTask copies the
          // rows onto the new task so the pictures travel with it.
          description: `From a comment by ${nameOf(item.actor)} on “${task.title}” (/tasks/${task.id}#comment-${item.id}):\n\n${item.body ?? ""}${item.images.length ? `\n\n${item.images.map((image) => imageRef(image.id)).join("\n")}` : ""}`,
          parentId: task.id,
          projectId: task.projectId ?? "",
          goalId: task.goalId ?? "",
          // The people tagged in the comment start assigned to the task made from it.
          assigneeIds: item.mentions.length ? item.mentions.map((person) => person.id) : undefined,
          sourceComment: { id: item.id, taskTitle: task.title },
        })
      }
    >
      <ListPlus aria-hidden />
      Make a sub-task
    </Button>
  );
}

/**
 * "Tag" on one open comment (the 2026-12-07 ticket): tag one or more people on a comment already posted,
 * without editing its text — the same searchable people list the assignees picker uses. Saving the list
 * replaces the comment's tags, so unticking everyone clears them. Newly tagged people are told and find the
 * comment in Tagged in comments while it stays open.
 */
function TagCommentButton({ taskId, item }: { taskId: string; item: HistoryItem }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string[]>(() => item.mentions.map((person) => person.id));
  const [pending, startTransition] = useTransition();
  const { options } = useTaskFormOptions();
  const tagged = item.mentions;
  // Someone tagged who is no longer a worker here stays pickable, so saving doesn't silently drop them.
  const people = options === null ? [] : [...tagged.filter((person) => !options.people.some((each) => each.id === person.id)), ...options.people];
  const toggle = (personId: string) => setValue((current) => (current.includes(personId) ? current.filter((each) => each !== personId) : [...current, personId]));
  function save() {
    const current = tagged.map((person) => person.id);
    if (sameIds(current, value)) return;
    startTransition(async () => {
      const result = await assignComment({ taskId, commentId: item.id, userIds: value });
      if (!toastResult(result)) setValue(current);
    });
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setValue(tagged.map((person) => person.id));
        else save();
      }}
    >
      <PopoverTrigger
        aria-label={`Tag people on the comment by ${nameOf(item.actor)}`}
        disabled={pending}
        data-tag-comment
        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        <AtSign className="size-3.5" aria-hidden />
        Tag
        <ChevronsUpDown className="size-3 text-muted-foreground/70" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-0">
        <Command loop>
          <CommandInput placeholder="Search people…" maxLength={LIMITS.search} />
          <CommandList>
            <CommandEmpty>{options === null ? "Loading…" : "Nobody matches."}</CommandEmpty>
            <CommandGroup heading="People to tag">
              {people.map((person) => {
                const on = value.includes(person.id);
                const me = options !== null && person.id === options.viewerId;
                return (
                  <CommandItem key={person.id} value={`person ${nameOf(person)} ${person.email ?? ""} ${me ? "me" : ""}`} onSelect={() => toggle(person.id)} aria-selected={on} data-picked={on ? "true" : undefined}>
                    <UserAvatar name={person.name} email={person.email} image={person.image} size="sm" />
                    <span className="min-w-0 flex-1 truncate">
                      {nameOf(person)}
                      {me ? <span className="text-muted-foreground"> (me)</span> : null}
                    </span>
                    <Check className={cn("size-4", on ? "opacity-100" : "opacity-0")} aria-hidden />
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Resolve / Reopen on one comment, for people who may work on the task. */
export function ResolveButton({ taskId, commentId, author, resolved, onSaved }: {
  taskId: string; commentId: string; author: string; resolved: boolean; onSaved?: (resolved: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      size="sm"
      variant={resolved ? "ghost" : "outline"}
      className={cn("h-7 shrink-0 text-[13px]", resolved && "text-muted-foreground")}
      disabled={pending}
      aria-label={`${resolved ? "Reopen" : "Resolve"} the comment by ${author}`}
      onClick={() => startTransition(async () => {
        const result = await setCommentResolved({ taskId, commentId, resolved: !resolved });
        if (toastResult(result)) onSaved?.(!resolved);
      })}
    >
      {resolved ? <RotateCcw aria-hidden /> : <CheckCircle2 aria-hidden />}
      {pending ? "Saving…" : resolved ? "Reopen" : "Resolve"}
    </Button>
  );
}

/** One task made from a comment, as a chip beside "Make a task": its status, its title (a link) and its status in words. */
function MadeTaskChip({ made }: { made: HistoryItem["tasks"][number] }) {
  const catalogs = useStatusCatalogs();
  const def = statusDef(catalogOf(catalogs, made.projectId), made.status);
  return (
    <TaskLink
      href={`/tasks/${made.id}`}
      prefetch={false}
      className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md border bg-background px-2 text-[12px] font-medium hover:bg-accent sm:max-w-64"
      title={`Made from this comment: ${made.title} (${def.label})`}
      data-comment-task={made.id}
    >
      <StatusIcon status={def} />
      <span className={cn("min-w-0 truncate", def.closed && def.kind !== "completed" && "text-muted-foreground line-through")}>{made.title}</span>
      <span className="shrink-0 font-normal text-muted-foreground">· {def.label}</span>
    </TaskLink>
  );
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// A stored mention's written form gets its chip back: the body is re-tokenized at render (the same spelling the
// composer inserts, `@name` / `+label`), so an `@name` renders as a person chip and a `+label` as a chip that
// opens the evidence link. Text that matches nothing stored — a hand-typed @, a renamed member — stays plain.
const mentionChip = "bg-primary/10 text-primary rounded-sm font-medium";

// A comment's text as Markdown with its @mention and +link chips (2026-12-05: staging's chips, kept when comments took
// Markdown). Each token is swapped for a placeholder from the private-use area before the Markdown is read, so no mark
// can split it (a "+https://…" link stays one chip), and drawn back as its chip wherever the placeholder lands.
const TOKEN = /\uE000(\d+)\uE001/gu;

export function CommentBody({ body, item, className }: { body: string; item: Pick<HistoryItem, "mentions" | "links">; className?: string }) {
  const tokens = new Map<string, string | null>();
  for (const person of item.mentions) tokens.set(`@${nameOf(person)}`, null);
  for (const link of item.links) tokens.set(`+${link.label ?? link.url}`, link.url);
  const keys = [...tokens.keys()].filter((key) => key.length > 1).sort((a, b) => b.length - a.length);
  if (keys.length === 0) return <Markdown text={body} className={className} />;
  const pattern = new RegExp(`(?<=^|[\\s(])(${keys.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}_])`, "gu");
  const found: string[] = [];
  const text = body.replace(/[\uE000\uE001]/gu, "").replace(pattern, (token) => `\uE000${found.push(token) - 1}\uE001`);
  const renderText = (piece: string, key: string, inCode: boolean): ReactNode => {
    const parts: ReactNode[] = [];
    let cursor = 0;
    for (const match of piece.matchAll(TOKEN)) {
      const start = match.index ?? 0;
      if (start > cursor) parts.push(piece.slice(cursor, start));
      const token = found[Number(match[1])] ?? "";
      const url = tokens.get(token);
      parts.push(
        inCode ? (
          token
        ) : url ? (
          <a key={`${key}-${start}`} href={url} target="_blank" rel="noreferrer" className={cn(mentionChip, "hover:bg-primary/20")}>
            {token}
          </a>
        ) : (
          <span key={`${key}-${start}`} className={mentionChip}>
            {token}
          </span>
        ),
      );
      cursor = start + match[0].length;
    }
    if (cursor === 0) return piece;
    parts.push(piece.slice(cursor));
    return parts;
  };
  return <Markdown text={text} className={className} renderText={renderText} />;
}

function Entry({ task, item, canResolve, inChat }: { task: HistoryTask; item: HistoryItem; canResolve: boolean; inChat: boolean }) {
  const catalogs = useStatusCatalogs();
  const taskId = task.id;
  const comment = item.type === "comment";
  const resolved = comment && item.resolved !== null;
  // Open tasks made from the comment: it cannot be resolved by hand until they are closed.
  const waitingFor = comment && !resolved ? item.tasks.filter((made) => !statusDef(catalogOf(catalogs, made.projectId), made.status).closed) : [];
  return (
    <li className="flex gap-3 py-2.5">
      <UserAvatar name={item.actor.name} email={item.actor.email} image={item.actor.image} size="sm" className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 text-base">
            <span className="font-medium">{nameOf(item.actor)}</span> <span className="text-muted-foreground">{item.phrase}</span>
          </p>
          <time dateTime={item.at} title={item.absolute} className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
            {item.time}
          </time>
        </div>
        {item.change ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
            <span>{item.change.before ?? "None"}</span>
            <ArrowRight className="size-3" aria-label="to" />
            <span className="text-foreground">{item.change.after ?? "None"}</span>
          </p>
        ) : null}
        {item.type === "progress" ? (
          <div className="mt-1.5 grid gap-1 rounded-md bg-muted/60 px-3 py-2 text-base">
            {item.body ? <Markdown text={item.body} /> : null}
            {item.nextAction ? (
              <p className="text-muted-foreground">
                <span className="font-medium text-foreground/80">Next:</span> {item.nextAction}
              </p>
            ) : null}
            {item.blocker ? (
              <p className="text-status-red-fg">
                <span className="font-medium">Blocked:</span> {item.blocker}
              </p>
            ) : null}
          </div>
        ) : comment ? (
          <div
            id={`comment-${item.id}`}
            className={cn("mt-1 scroll-mt-24 rounded-md border", resolved ? "border-dashed bg-muted/30" : "border-status-amber-dot/40 bg-status-amber-bg/40")}
            data-comment={item.id}
            data-comment-state={resolved ? "resolved" : waitingFor.length > 0 ? "waiting" : "open"}
          >
            {item.body ? <CommentBody body={item.body} item={item} className={cn("px-3 py-2 text-base", resolved && "text-muted-foreground")} /> : <div className="h-2" />}
            <CommentImages images={item.images} author={nameOf(item.actor)} />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-inherit px-3 py-1.5 text-[13px]">
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                {resolved ? (
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <CheckCircle2 className="size-3.5 text-status-green-dot" aria-hidden />
                    Resolved by {item.resolved!.by}
                    {item.tasks.length > 0 && item.tasks.every((made) => statusDef(catalogOf(catalogs, made.projectId), made.status).closed) ? ` · ${item.tasks.length === 1 ? "its task was" : "its tasks were"} closed` : ""}
                  </span>
                ) : (
                  <span className="font-medium text-status-amber-fg">Open comment</span>
                )}
                {item.mentions.length > 0 ? (
                  <span className="inline-flex items-center gap-1 text-muted-foreground" data-comment-mentions>
                    <AtSign className="size-3" aria-hidden />
                    tagged {item.mentions.map((person) => nameOf(person)).join(", ")}
                  </span>
                ) : null}
                {item.links.length > 0 ? (
                  <span className="inline-flex min-w-0 items-center gap-1 text-muted-foreground" data-comment-links>
                    <Link2 className="size-3 shrink-0" aria-hidden />
                    linked{" "}
                    {item.links.map((link, index) => (
                      <span key={link.id} className="inline-flex min-w-0 items-center">
                        {index > 0 ? ", " : ""}
                        <a href={link.url} target="_blank" rel="noreferrer" className="truncate underline underline-offset-2 hover:text-foreground">
                          {link.label ?? link.url}
                        </a>
                      </span>
                    ))}
                  </span>
                ) : null}
              </span>
              {item.tasks.length > 0 || canResolve || waitingFor.length > 0 ? (
                <span className="flex min-w-0 flex-wrap items-center justify-end gap-1">
                  {item.tasks.map((made) => (
                    <MadeTaskChip key={made.id} made={made} />
                  ))}
                  {/* One sub-task per comment: once it has one, the chip above is the way to it (2026-12-06). */}
                  {canResolve && !resolved && item.tasks.length === 0 && (
                    task.commentSubtaskBlock === null ? <MakeTaskButton task={task} item={item} />
                      : !inChat && <span className="text-xs text-muted-foreground" title={task.commentSubtaskBlock}>{task.commentSubtaskBlock}</span>
                  )}
                  {canResolve && !resolved ? <TagCommentButton taskId={taskId} item={item} /> : null}
                  {waitingFor.length > 0 ? (
                    <span
                      className="inline-flex h-7 min-w-0 items-center gap-1.5 px-1.5 font-medium text-status-amber-fg"
                      title={commentWaitsMessage(waitingFor.map((made) => made.title))}
                      data-comment-waits
                    >
                      <Hourglass className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">{waitsForLabel(waitingFor.map((made) => made.title))}</span>
                    </span>
                  ) : canResolve ? (
                    <ResolveButton taskId={taskId} commentId={item.id} author={nameOf(item.actor)} resolved={resolved} />
                  ) : null}
                </span>
              ) : null}
            </div>
          </div>
        ) : item.note ? (
          <p className="mt-1 text-base text-muted-foreground">“{item.note}”</p>
        ) : null}
      </div>
    </li>
  );
}

/** Fired by the header's open-comments warning: the card scrolls into view showing the comments alone. */
export const SHOW_COMMENTS_EVENT = "trackwise:show-comments";

/** The switch in the card's heading (2026-11-30), and what each choice says when it has nothing to show. */
const FILTERS: { value: HistoryFilter; label: string; empty: string }[] = [
  { value: "all", label: "Everything", empty: "Nothing has happened yet." },
  { value: "comments", label: "Comments", empty: "No comments yet." },
  { value: "updates", label: "Updates", empty: "No updates yet." },
];

/**
 * Comments and history, merged newest first and grouped by day, 20 at a time (docs/PLAN.md §5). People who may
 * work on the task get the "Add a comment" box above it and Resolve on each comment; the heading counts what
 * is still open. A switch in the heading (2026-11-30) splits it in two: Comments (the conversation) and Updates
 * (everything that happened to the task: progress notes, status, assignment, approvals, dates and the rest). Each
 * choice pages through the server's own filtered list, so nothing older is missed. The choice is kept for the
 * browser in a cookie (lib/tasks/history-filter.ts) and the server renders that view, so a refresh keeps it;
 * Everything is the default. The header's open-comments warning shows Comments without changing the kept choice.
 */
export function TaskHistory({
  task,
  initial,
  initialFilter = "all",
  canComment,
  openComments,
  links,
  inChat = false,
}: {
  task: HistoryTask;
  /** The first page the server rendered, of `initialFilter`'s entries. */
  initial: HistoryPage;
  /** The view this browser last picked (the history-filter cookie), which the server rendered. */
  initialFilter?: HistoryFilter;
  canComment: boolean;
  openComments: number;
  /** The task's evidence links; the comment box's + trigger offers them. */
  links: { id: string; label: string | null; url: string }[];
  /** The chat sheet already shows the open count in its fixed header. */
  inChat?: boolean;
}) {
  const taskId = task.id;
  const [show, setShow] = useState<HistoryFilter>(initialFilter);
  // Pages beyond the first are keyed to the first page the server sent, and to the choice: after an action refreshes
  // the page, `initial` is a new object, so the list starts over from fresh data instead of keeping stale entries.
  const [loaded, setLoaded] = useState<{
    key: HistoryPage;
    show: HistoryFilter;
    pages: HistoryPage[];
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const current = loaded !== null && loaded.key === initial && loaded.show === show ? loaded.pages : null;
  // The view the server rendered starts from its page; any other choice waits for its own first page.
  const pages = show === initialFilter ? [initial, ...(current ?? [])] : current;
  const items = pages?.flatMap((page) => page.items) ?? [];
  const cursor = pages === null ? null : pages[pages.length - 1].nextCursor;
  // A #comment-<id> deep link (Tagged in comments, the mentioned notice) should land on that comment: the
  // browser only honors the fragment on a full load, so the effect below scrolls once it is rendered.
  const [hashTarget] = useState(() =>
    typeof window !== "undefined" && window.location.hash.startsWith("#comment-") ? window.location.hash.slice(1) : null,
  );

  // Another choice fetches its first page when it is picked, and again whenever the page is refreshed under it.
  useEffect(() => {
    if (show === initialFilter || current !== null) return;
    let live = true;
    loadHistory({ taskId, cursor: null, show }).then((result) => {
      if (live && toastResult(result)) setLoaded({ key: initial, show, pages: [result.data] });
    });
    return () => {
      live = false;
    };
  }, [show, initial, initialFilter, taskId, current]);

  // The header's "N open comments to resolve" warning: switch to Comments and bring the card into view.
  useEffect(() => {
    function showComments() {
      setShow("comments");
      const heading = document.getElementById("history-heading");
      if (inChat) heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    }
    window.addEventListener(SHOW_COMMENTS_EVENT, showComments);
    return () => window.removeEventListener(SHOW_COMMENTS_EVENT, showComments);
  }, [inChat]);

  // The section streams in and a browser kept on Updates hides comments, so poll: when the comment shows,
  // scroll to it; if it never does, switch to Comments and keep looking a while longer.
  useEffect(() => {
    if (hashTarget === null) return;
    let tries = 0;
    const timer = setInterval(() => {
      const el = document.getElementById(hashTarget);
      if (el) {
        el.scrollIntoView({ block: "start" });
        clearInterval(timer);
        return;
      }
      tries += 1;
      if (tries === 40) setShow((s) => (s === "updates" ? "comments" : s));
      if (tries > 140) clearInterval(timer);
    }, 50);
    return () => clearInterval(timer);
  }, [hashTarget]);

  const more = () =>
    startTransition(async () => {
      if (cursor === null) return;
      const result = await loadHistory({ taskId, cursor, show });
      if (toastResult(result))
        setLoaded({
          key: initial,
          show,
          pages: [...(current ?? []), result.data],
        });
    });

  return (
    <section aria-labelledby="history-heading" className={cn("min-w-0 bg-card", inChat ? "min-h-full border-t wrap-anywhere" : "rounded-xl border")} data-history>
      <div className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-5 py-3", !inChat && "md:px-6")}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 id="history-heading" tabIndex={inChat ? -1 : undefined} className={cn("text-base font-semibold", inChat ? "scroll-mt-4" : "scroll-mt-20")}>
            {inChat ? "Comments & history" : "Comments/Updates"}
          </h2>
          {!inChat && openComments > 0 ? (
            <span className="rounded-md bg-status-amber-bg px-2 py-0.5 text-[13px] font-medium text-status-amber-fg tabular-nums">
              {openComments === 1 ? "1 open comment" : `${openComments} open comments`}
            </span>
          ) : null}
        </div>
        <div role="group" aria-label="Show" className="inline-flex shrink-0 rounded-md bg-muted p-0.5" data-history-filter={show}>
          {FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              aria-pressed={show === filter.value}
              onClick={() => {
                setShow(filter.value);
                // Kept for this browser, so a refresh (or the next task) opens on the same view.
                document.cookie = historyFilterCookie(filter.value);
              }}
              className={cn(
                "h-7 rounded-[5px] px-2.5 text-[13px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                show === filter.value && "bg-background text-foreground shadow-xs",
              )}
              data-history-show={filter.value}
            >
              {filter.label}
            </button>
          ))}
        </div>
      </div>
      {canComment ? (
        <div className={cn("border-b px-5 py-4", !inChat && "md:px-6")}>
          <CommentForm taskId={taskId} links={links} inChat={inChat} onPosted={inChat && show === "updates" ? () => setShow("comments") : undefined} />
        </div>
      ) : null}
      {pages === null ? (
        <p className="px-5 py-4 text-base text-muted-foreground md:px-6" aria-live="polite">
          Loading…
        </p>
      ) : items.length === 0 ? (
        <p className="px-5 py-4 text-base text-muted-foreground md:px-6">{FILTERS.find((filter) => filter.value === show)?.empty}</p>
      ) : (
        <ol className={cn("py-2", inChat ? "px-4" : "px-5 md:px-6")}>
          {items.map((item, index) => (
            <Fragment key={item.id}>
              {index === 0 || items[index - 1].day !== item.day ? (
                <li className={index === 0 ? "pt-1" : "pt-4"} aria-hidden>
                  <p className="text-[13px] font-medium text-muted-foreground">{item.dayLabel}</p>
                </li>
              ) : null}
              <Entry task={task} item={item} canResolve={canComment} inChat={inChat} />
            </Fragment>
          ))}
        </ol>
      )}
      {cursor ? (
        <div className="flex justify-center border-t p-3">
          <Button variant="ghost" size="sm" disabled={pending} onClick={more}>
            {pending ? "Loading…" : "Load more"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
