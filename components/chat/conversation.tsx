"use client";

import { cn } from "cn";
import { Activity, ArrowLeft, ArrowUp, CalendarDays, CircleCheck, CirclePlus, CircleSlash, Hash, ListChecks, ListPlus, LoaderCircle, MessageCircle, Paperclip, Plus, Reply, SquarePlus, UserRound, X } from "lucide-react";
import { TaskLink } from "@/components/tasks/task-link";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, useTransition, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { readConversation, sendMessage } from "@/actions/chat";
import { addComment, createChatTask } from "@/actions/tasks";
import { chatTaskText, parseChatTags, type ChatQuote } from "@/lib/chat-tasks";
import { formatTime } from "@/lib/recurrence";
import { ChatInput } from "./chat-input";
import { CommentCard, CommentReplyTag } from "./comment-card";
import { ChatPreview, type Preview } from "./chat-preview";
import { CharacterCounter } from "@/components/character-counter";
import { useTaskActions } from "@/components/tasks/task-actions";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { UserAvatar } from "@/components/user-avatar";
import { messageTime, roomTarget, type ChatActivity, type ChatMessage, type ChatTask, type Room, type Thread } from "@/lib/chat";
import { LIMITS } from "@/lib/limits";
import { dayKey, formatDay } from "@/lib/time";
import { chatApi, roomKey, useChat, type ChatDraft } from "./chat-session";
import type { ChatProps } from "./chat-workspace";
import { TaskCard, TaskPanel } from "./task-panel";

type Props = ChatProps & {
  room: Room; thread: Thread | null;
  icon: ReactNode; onBack: () => void;
};

// Allow for the view rail, chat list and task panel before placing all three beside the conversation.
const splitLayout = () => window.matchMedia("(min-width: 72rem)");
function subscribeWidth(notify: () => void) {
  const query = splitLayout();
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

function Quoted({ quote }: { quote: ChatQuote }) {
  return <div className="min-w-0 flex-1 rounded-md border-l-2 border-current bg-black/5 px-2.5 py-1.5 text-sm dark:bg-white/5">
    <p className="truncate text-xs font-semibold">{quote.author}</p>
    {quote.task && <TaskLink href={"/tasks/" + quote.task.id} className="flex items-center gap-1 truncate font-medium hover:underline">
      <Paperclip className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{quote.task.title}</span>
    </TaskLink>}
    {(quote.body || !quote.task) && <p className="line-clamp-2 wrap-anywhere">{quote.body || "Shared a task"}</p>}
  </div>;
}

function TaggedBody({ item }: { item: ChatMessage }) {
  const parts: ReactNode[] = [];
  let start = 0;
  for (const token of item.tags?.tokens ?? []) {
    parts.push(item.body.slice(start, token.start));
    parts.push(<strong key={token.start} className="rounded bg-black/10 px-0.5 font-semibold dark:bg-white/10">{item.body.slice(token.start, token.end)}</strong>);
    start = token.end;
  }
  return <p className="whitespace-pre-wrap wrap-anywhere">{parts}{item.body.slice(start)}</p>;
}

function Bubble({ item, mine, today, timezone, pending, onReply, onConvert }: {
  item: ChatMessage; mine: boolean; today: string; timezone: string; pending: boolean;
  onReply: () => void; onConvert: () => void;
}) {
  return <div className={cn("flex items-end gap-2", mine && "justify-end")}>
    {!mine && <UserAvatar name={item.author} image={item.image} size="sm" />}
    <div className={cn("min-w-0 max-w-[88%] space-y-1 sm:max-w-[min(75%,42rem)]", (item.taskId || item.createdTask) && "w-96")}>
      {!mine && <p className="pl-1 text-xs font-semibold text-muted-foreground">{item.author}</p>}
      <div className={cn("max-w-full space-y-2 rounded-2xl px-3.5 py-2.5 text-[15px] shadow-xs", mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm border bg-card",
        !item.taskId && !item.createdTask && "w-fit", mine && "ml-auto")}>
        {item.quote && <Quoted quote={item.quote} />}
        {item.task && item.createdTask ? <TaskLink href={"/tasks/" + item.task.id}
          className="flex items-center gap-1.5 rounded-md bg-black/5 px-2 py-1.5 text-sm hover:underline dark:bg-white/10">
          <Paperclip className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{item.task.title}</span>
        </TaskLink> : item.task ? <TaskCard task={item.task} today={today} /> : item.taskId && <p className="text-sm italic">Task unavailable</p>}
        {item.body && <TaggedBody item={item} />}
        {item.createdTask && <TaskCard task={item.createdTask} today={today} />}
      </div>
      <div className={cn("flex flex-wrap items-center gap-1 text-xs text-muted-foreground", mine && "justify-end")}>
        <time dateTime={item.sentAt} className="px-1 text-[11px]">{messageTime(item.sentAt, timezone)}</time>
        <button type="button" className="grid size-8 place-items-center rounded-md hover:bg-accent hover:text-foreground" aria-label="Reply" title="Reply" onClick={onReply}>
          <Reply aria-hidden className="size-4" />
        </button>
        {item.converted ? !item.createdTask && <span>Task unavailable</span> :
          <button type="button" disabled={pending} onClick={onConvert} className="flex h-8 items-center gap-1 rounded-md px-1.5 hover:bg-accent hover:text-primary disabled:opacity-50">
            <ListPlus className="size-4" aria-hidden />Make a task
          </button>}
      </div>
    </div>
  </div>;
}

const activityIcons: Partial<Record<ChatActivity["kind"], typeof Activity>> = {
  created: CirclePlus, commented: MessageCircle, assigned: UserRound, handed_over: UserRound,
  completed: CircleCheck, approved: CircleCheck, merged: CircleCheck, blocked: CircleSlash,
  scheduled: CalendarDays, deferred: CalendarDays, brought_forward: CalendarDays,
  due_changed: CalendarDays, due_removed: CalendarDays,
};

function ActivityLine({ item, timezone }: { item: ChatActivity; timezone: string }) {
  const Icon = activityIcons[item.kind] ?? Activity;
  return <TaskLink href={item.href} data-chat-activity={item.kind}
    className="group flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-[13px] leading-5 text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
    <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", Icon === CircleCheck && "text-status-green-fg", Icon === CircleSlash && "text-status-red-fg")} />
    <span className="min-w-0 flex-1 wrap-anywhere">
      <span className="font-medium">{item.author}</span> {item.verb}{" "}
      <span className="font-medium text-foreground/80 underline-offset-2 group-hover:underline">{item.title}</span>
    </span>
    <time className="shrink-0 text-[11px] tabular-nums" dateTime={item.sentAt}>{messageTime(item.sentAt, timezone)}</time>
  </TaskLink>;
}

export function Conversation({ scope, today, timezone, targets, room, thread: current, icon, onBack }: Props) {
  const { state, drafts, scroll, refresh, switchView, hiddenActivity, toggleActivity } = useChat();
  const { openCreate } = useTaskActions();
  const key = roomKey(scope, room.key);
  const showActivity = !hiddenActivity.has(key);
  const thread = current?.activity === showActivity ? current : null;
  const [draft, setDraft] = useState<ChatDraft>(() => drafts.get(key) ?? { body: "", task: null });
  const [preview, setPreview] = useState<Preview | null>(null);
  // Earlier pages are outside the polling window. Show the new card there immediately too.
  const [conversions, setConversions] = useState<Record<number, ChatTask>>({});
  const [schedule, setSchedule] = useState<{ day: string; time: string } | null>(null);
  const [caret, setCaret] = useState(-1);
  const direct = room.kind === "direct";
  const choices = { people: direct ? [] : targets.people, projects: room.kind === "workspace" ? targets.projects : [] };
  const { commentReply } = draft;
  const tags = parseChatTags(commentReply ? "" : draft.body, choices, today);
  const taggedProject = targets.projects.find((project) => project.id === tags.projectId);
  const taskProject = room.kind === "project" ? room.name : taggedProject?.label ?? "No project";
  const panelId = useId();
  const [panelOpen, setPanelOpen] = useState(false);
  const wide = useSyncExternalStore(subscribeWidth, () => splitLayout().matches, () => false);
  const covered = panelOpen && !wide;
  const opener = useRef<HTMLElement | null>(null);
  const [pending, startTransition] = useTransition();
  const [older, setOlder] = useState<Thread | null>(null);
  const earlierRequest = useRef<AbortController | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const returnToInput = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const pinnedTop = useRef<number | null>(null);
  const previousHeight = useRef(0);
  const lastSeen = useRef(0);
  const loaded = useRef(false);
  const target = room.kind === "direct" ? room.name.split(" ")[0] : room.name;
  // Keep the conversation visible while switching modes. A fresh page can reach
  // back into the older history if a task leaves the scope between polls.
  const recent = thread?.items ?? current?.items.filter((item) => item.type === "message") ?? [];
  const overlap = older?.items.findIndex((item) => item.id === recent[0]?.id) ?? -1;
  const earlier = overlap < 0 ? older?.items : older?.items.slice(0, overlap);
  const all = (thread && earlier ? [...earlier, ...recent] : recent).map((item) =>
    item.type === "message" && !item.converted && conversions[item.id]
      ? { ...item, converted: true, createdTask: conversions[item.id] } : item);
  // Only an actual message can advance the room's read position.
  const latest = thread && all.findLast((item) => item.type === "message")?.id;
  const unread = state.snapshot?.summaries.find((summary) => summary.room === room.key)?.unread ?? 0;

  // A narrower chat wraps messages onto more lines. Keep the latest one in view during the slide.
  useLayoutEffect(() => {
    const el = log.current;
    if (!atBottom || !el) return;
    const observer = new ResizeObserver(() => {
      el.scrollTop = el.scrollHeight;
      pinnedTop.current = el.scrollTop;
    });
    observer.observe(el);
    return () => { observer.disconnect(); pinnedTop.current = null; };
  }, [atBottom]);

  // Keep the visible position while older messages are prepended, or when returning from a task.
  useLayoutEffect(() => {
    const el = log.current;
    if (!el || !thread) return;
    if (previousHeight.current) {
      el.scrollTop += el.scrollHeight - previousHeight.current;
      previousHeight.current = 0;
    } else if (!loaded.current) {
      el.scrollTop = scroll.get(key) ?? el.scrollHeight;
      loaded.current = true;
    } else if (atBottom) el.scrollTop = el.scrollHeight;
  }, [latest, older, atBottom, thread, key, scroll]);

  useLayoutEffect(() => {
    const el = log.current;
    return () => {
      if (!el || !loaded.current) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 32) scroll.set(key, el.scrollTop);
      else scroll.delete(key);
    };
  }, [key, scroll]);

  useEffect(() => () => earlierRequest.current?.abort(), []);

  useEffect(() => {
    if (!latest || !atBottom || !unread || covered || document.hidden || lastSeen.current >= latest) return;
    lastSeen.current = latest;
    void readConversation({ ...scope, room: room.key, lastId: latest }).then((result) => {
      if (result.ok) refresh();
      else lastSeen.current = 0;
    }).catch(() => { lastSeen.current = 0; });
  }, [latest, atBottom, unread, covered, scope, room.key, refresh, thread]);

  async function loadOlder() {
    const first = all[0];
    if (!first || loadingOlder) return;
    const controller = new AbortController();
    earlierRequest.current = controller;
    setLoadingOlder(true);
    try {
      const url = chatApi(scope, {
        room: room.key, activity: showActivity ? "1" : "0", before: first.sentAt,
        [first.type === "message" ? "messageId" : "activityId"]: String(first.id),
      });
      const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
      if (!res.ok) throw new Error();
      const batch: Thread = await res.json();
      if (controller.signal.aborted) return;
      previousHeight.current = log.current?.scrollHeight ?? 0;
      setOlder({ ...batch, items: [...batch.items, ...(earlier ?? [])] });
    } catch {
      if (!controller.signal.aborted) toast.error("Couldn’t load earlier entries.");
    } finally {
      if (!controller.signal.aborted) setLoadingOlder(false);
    }
  }

  function changeActivity() {
    earlierRequest.current?.abort();
    previousHeight.current = 0;
    setLoadingOlder(false);
    setOlder(null);
    setAtBottom(true);
    toggleActivity(key);
  }

  function edit(next: ChatDraft) {
    setDraft(next);
    if (next.body || next.task || next.quote || next.commentReply) drafts.set(key, next);
    else drafts.delete(key);
  }

  function openPanel(from: HTMLElement | null) {
    opener.current = from;
    setPanelOpen(true);
  }

  function restoreFocus() {
    (opener.current?.isConnected ? opener.current : input.current)?.focus();
  }

  function closePanel() {
    setPanelOpen(false);
    if (wide) restoreFocus();
  }

  function attach(task: ChatTask) {
    if (commentReply) { toast.info("Remove the task reply before attaching another task."); return; }
    updateDraft({ ...draft, task });
    if (wide) input.current?.focus();
    else {
      opener.current = input.current;
      closePanel();
    }
  }

  function replyOnTask(target: NonNullable<ChatDraft["commentReply"]>) {
    // Never carry a half-written private message or a DM quote into a workspace comment.
    if (draft.body.trim() || draft.task || draft.quote) {
      toast.info("Send or clear your draft before replying on a task.");
      input.current?.focus();
      return;
    }
    setSchedule(null);
    updateDraft({ body: "", task: null, commentReply: target });
    input.current?.focus();
  }

  function updateResolution(id: string, resolved: boolean) {
    setOlder((page) => page && ({ ...page, items: page.items.map((item) =>
      item.type === "message" && item.comment && item.comment !== "unavailable" && item.comment.id === id
        ? { ...item, comment: { ...item.comment, resolved } } : item) }));
    refresh();
  }

  function submit(messageId?: number, confirmed?: { title: string; description: string }) {
    if (pending) return;
    const origin = { ...scope, room: room.key };
    const post = { body: draft.body, taskId: draft.task?.id ?? null, replyToId: draft.quote?.id, clientId: draft.clientId ?? crypto.randomUUID() };
    startTransition(async () => {
      try {
        if (commentReply && !messageId) {
          const result = await addComment({
            taskId: commentReply.taskId, body: draft.body,
            chatReply: { ...origin, messageId: commentReply.messageId, clientId: post.clientId },
          });
          if (!result.ok) { toast.error(result.error); refresh(); return; }
        } else if (messageId || tags.makeTask) {
          const result = await createChatTask({ ...origin, source: messageId ? { messageId } : post, preview: confirmed });
          if (!result.ok) { toast.error(result.error); refresh(); return; }
          const { card, local } = result.data;
          if (messageId && card) setConversions((previous) => ({ ...previous, [messageId]: card }));
          if (local) toast.success(result.message);
          setPreview(null);
        } else {
          const result = await sendMessage({ ...origin, ...post });
          if (!result.ok) { toast.error(result.error); return; }
        }
        if (!messageId) {
          if (drafts.get(key) === draft) edit({ body: "", task: null });
          setAtBottom(true);
          setSchedule(null);
        }
        refresh();
        if (!messageId) input.current?.focus();
      } catch { toast.error("Couldn’t confirm delivery. Check the conversation before resending."); }
    });
  }

  function send(event: FormEvent) {
    event.preventDefault();
    if (pending || (!draft.body.trim() && !draft.task)) return;
    if (tags.makeTask && direct) {
      setPreview({ ...chatTaskText({ body: draft.body, task: draft.task, quote: draft.quote ?? null, tags }),
        dueDate: tags.dueDate, dueTime: tags.dueTime });
    } else submit();
  }

  function updateDraft(next: ChatDraft) {
    edit({ ...next, clientId: crypto.randomUUID() });
  }

  function insertTag(value: string, fromMenu = false) {
    const text = draft.body.trimEnd();
    const body = (text ? text + " " : "") + value;
    if (body.length > LIMITS.chatMessage) { toast.error("Make room for the tag first."); return; }
    updateDraft({ ...draft, body });
    if (fromMenu) {
      setCaret(body.length);
      returnToInput.current = true;
    }
    else requestAnimationFrame(() => input.current?.focus());
  }

  function createAndShare() {
    openCreate({
      projectId: room.kind === "project" ? roomTarget(room.key) : taggedProject?.id ?? "",
      fixedProject: room.kind === "project",
      assigneeIds: direct ? [scope.userId, roomTarget(room.key)] : tags.people.length ? tags.people : [scope.userId],
    }, async (id) => {
      try {
        const result = await sendMessage({ ...scope, room: room.key, taskId: id, body: "" });
        if (!result.ok) { toast.info("Task created but not shared. " + result.error); return; }
        setAtBottom(true);
        refresh();
      } catch { toast.error("Task created. Couldn’t confirm sharing."); }
    });
  }

  return <div className="flex min-w-0 flex-1" onKeyDown={(event) => {
    if (event.key === "Escape" && wide && panelOpen && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) closePanel();
  }}>
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="@container flex min-h-16 items-center gap-1 border-b bg-card px-2 md:px-4">
        <button onClick={onBack} className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-accent md:hidden" aria-label="Back to chats"><ArrowLeft className="size-5" /></button>
        <button type="button" aria-expanded={panelOpen} aria-controls={panelOpen ? panelId : undefined}
          aria-label={"Tasks for " + room.name} title={panelOpen ? "Close tasks" : "View tasks"}
          onClick={(event) => {
            if (panelOpen) { closePanel(); return; }
            openPanel(event.currentTarget);
            if (wide && event.detail === 0) requestAnimationFrame(() => document.getElementById(panelId)?.querySelector("button")?.focus());
          }}
          className="flex min-w-0 items-center gap-2 rounded-xl p-1 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring md:gap-3 md:px-2">
          {icon}
          <span className="min-w-0">
            <span className="block truncate font-semibold">{room.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{room.subtitle}</span>
          </span>
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", panelOpen ? "bg-primary/10 text-primary" : "text-muted-foreground")}>
            <ListChecks className="size-5" aria-hidden />
          </span>
        </button>
        <button type="button" aria-label="Show activity" aria-pressed={showActivity} onClick={changeActivity}
          title={showActivity ? "Hide activity" : "Show activity"}
          className="ml-auto flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary/25 aria-pressed:bg-primary/10 aria-pressed:text-primary">
          <Activity className="size-4" aria-hidden /><span className="hidden @md:inline">Activity</span>
        </button>
        <button className="h-9 shrink-0 rounded-lg border px-2.5 text-sm font-medium hover:bg-accent md:hidden" onClick={() => switchView()}>Task view</button>
      </header>
      {state.error && <p role="status" className="bg-muted px-4 py-2 text-sm">{state.error}</p>}
      <div className="relative min-h-0 flex-1">
        <div ref={log} className="h-full overflow-y-auto overscroll-contain px-3 [overflow-anchor:none] md:px-4"
          onScroll={(e) => {
            const el = e.currentTarget;
            // The panel can reflow the next line before the previous frame's scroll event arrives.
            if (el.scrollTop === pinnedTop.current) return;
            pinnedTop.current = null;
            setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 32);
          }}>
          {!thread && !all.length ? <p className="p-6 text-center text-sm text-muted-foreground" role="status">{state.error ? "Messages unavailable" : "Loading messages…"}</p>
            : !all.length ? <div className="mx-auto flex min-h-full max-w-sm flex-col items-center justify-center gap-3 py-6 text-center">
              <span className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary"><MessageCircle className="size-7" /></span>
              <h3 className="text-xl font-semibold tracking-tight wrap-anywhere">{room.kind === "direct" ? "Chat with " + target : "Start the conversation"}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">{room.kind === "direct" ? "Messages are private between you two. Task comments are visible to the workspace." : "Everyone with Chat in this workspace can read and reply."}</p>
              <button onClick={(event) => openPanel(event.currentTarget)} className="mt-1 flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm font-medium hover:bg-accent">
                <ListChecks className="size-4 text-primary" />Browse tasks
              </button>
            </div> :
            <div role="log" aria-label={"Conversation with " + room.name} className="py-5">
              {thread && (older?.more ?? thread.more) && <button className="mx-auto mb-4 block text-sm font-medium text-primary" disabled={loadingOlder} onClick={loadOlder}>{loadingOlder ? "Loading…" : showActivity ? "Earlier messages and activity" : "Earlier messages"}</button>}
              {all.map((item, i) => {
                const day = dayKey(new Date(item.sentAt), timezone);
                const divider = !i || dayKey(new Date(all[i - 1].sentAt), timezone) !== day;
                return <div key={item.type + item.id} className={cn(i > 0 && (divider || item.type === "message" || all[i - 1].type === "message") && "mt-4")}>
                  {divider && <div className="mb-3 flex items-center gap-3 text-xs text-muted-foreground">
                    <hr className="flex-1" />{day === today ? "Today" : formatDay(day, today)}<hr className="flex-1" />
                  </div>}
                  {item.type === "activity" ? <ActivityLine item={item} timezone={timezone} />
                    : item.comment ? <CommentCard item={item} mine={item.senderId === scope.userId} peer={target} timezone={timezone}
                        pending={pending} onReply={replyOnTask} onResolved={updateResolution} />
                    : <Bubble item={item} today={today} timezone={timezone} mine={item.senderId === scope.userId}
                        pending={pending} onReply={() => {
                          if (pending) return;
                          updateDraft({ ...draft, commentReply: undefined, quote: { id: item.id, author: item.author, body: item.body, task: item.task } });
                          input.current?.focus();
                        }} onConvert={() => direct
                          ? setPreview({ ...chatTaskText(item), messageId: item.id, dueDate: item.tags?.dueDate, dueTime: item.tags?.dueTime })
                          : submit(item.id)} />}
                </div>;
              })}
            </div>}
        </div>
        {!atBottom && <button className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border bg-card px-3 py-1 text-sm shadow-md" onClick={() => setAtBottom(true)}>
          {unread ? unread + " new" : "Jump to latest"} ↓
        </button>}
      </div>
      <div className="shrink-0 px-3 pt-2 pb-[calc(0.875rem+env(safe-area-inset-bottom))] md:px-4 md:pb-4">
        <form onSubmit={send} className="relative rounded-2xl border bg-card p-2 shadow-sm focus-within:border-ring">
          {commentReply && <CommentReplyTag target={commentReply} pending={pending} remove={() => {
            updateDraft({ ...draft, commentReply: undefined });
            input.current?.focus();
          }} />}
          {tags.makeTask && <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-lg bg-primary/10 px-2.5 py-2 text-xs font-medium text-primary" role="status">
            <ListPlus className="size-4" aria-hidden />{direct ? "Review before creating" : "Create task"} · {taskProject}
            {tags.dueDate && <span>· {formatDay(tags.dueDate, today)}</span>}
            {tags.dueTime && <span>· {formatTime(tags.dueTime)}</span>}
          </div>}
          {draft.quote && <div className="mb-2 flex items-center gap-2">
            <Quoted quote={draft.quote} />
            <button type="button" aria-label="Remove reply" className="rounded-md p-2 hover:bg-accent"
              onClick={() => updateDraft({ ...draft, quote: undefined })}><X className="size-4" /></button>
          </div>}
          {schedule && <div className="mb-2 flex flex-wrap items-end gap-2 rounded-lg bg-muted p-2 text-xs">
            <label className="grid gap-1">Date<input type="date" className="h-9 rounded-md border bg-card px-2" value={schedule.day}
              onChange={(e) => setSchedule({ ...schedule, day: e.target.value })} /></label>
            <label className="grid gap-1">Time<input type="time" className="h-9 rounded-md border bg-card px-2" value={schedule.time}
              onChange={(e) => setSchedule({ ...schedule, time: e.target.value })} /></label>
            <button type="button" className="h-9 px-2 font-medium text-primary" disabled={!schedule.day && !schedule.time}
              onClick={() => { insertTag([schedule.day, schedule.time].filter(Boolean).map((v) => "@" + v).join(" ") + " "); setSchedule(null); }}>Add</button>
            <button type="button" className="h-9 px-2" aria-label="Cancel date and time" onClick={() => setSchedule(null)}><X className="size-4" /></button>
          </div>}
          {draft.task && <div className="mb-2 flex items-center gap-2">
            <div className="min-w-0 flex-1"><TaskCard task={draft.task} today={today} /></div>
            <button type="button" className="rounded-md p-2 hover:bg-accent" onClick={() => updateDraft({ ...draft, task: null })} aria-label="Remove attached task"><X className="size-4" /></button>
          </div>}
          <div className="flex items-end gap-2">
            {!commentReply && <DropdownMenu>
              <DropdownMenuTrigger aria-label="Task options" className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary hover:bg-primary/15"><Plus className="size-5" /></DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" onCloseAutoFocus={(event) => {
                if (!returnToInput.current) return;
                event.preventDefault();
                returnToInput.current = false;
                requestAnimationFrame(() => {
                  const el = input.current;
                  if (!el) return;
                  el.focus();
                  el.setSelectionRange(el.value.length, el.value.length);
                  setCaret(el.value.length);
                });
              }}>
                <DropdownMenuItem onSelect={() => insertTag("@task ", true)}><ListPlus />Make this a task</DropdownMenuItem>
                {!direct && <DropdownMenuItem onSelect={() => insertTag("@", true)}><UserRound />Mention someone</DropdownMenuItem>}
                {room.kind === "workspace" && <DropdownMenuItem onSelect={() => insertTag("#", true)}><Hash />Tag a project</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => setSchedule({ day: "", time: "" })}><CalendarDays />Date and time</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openPanel(input.current)}><Paperclip />Attach a task</DropdownMenuItem>
                <DropdownMenuItem onSelect={createAndShare}><SquarePlus />Create and share task</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>}
            <ChatInput input={input} target={target} targets={choices} caret={caret} setCaret={setCaret} workspace={room.kind === "workspace"} pending={pending}
              replyingOnTask={!!commentReply} body={draft.body} change={(body) => updateDraft({ ...draft, body })} />
            <CharacterCounter value={draft.body} max={commentReply ? LIMITS.comment : LIMITS.chatMessage} />
            <button type="submit" aria-label={commentReply ? "Send reply to chat and task" : "Send message"} disabled={pending || (!draft.body.trim() && !draft.task)}
              className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground transition-opacity disabled:opacity-45">
              {pending ? <LoaderCircle aria-label="Sending" className="size-5 motion-safe:animate-spin" /> : <ArrowUp className="size-5" />}
            </button>
          </div>
        </form>
      </div>
    </div>
    <TaskPanel id={panelId} room={room} scope={scope} today={today} wide={wide} open={panelOpen}
      onAttach={attach} onClose={closePanel} restoreFocus={restoreFocus} />
    {preview && <ChatPreview preview={preview} today={today} name={room.name} pending={pending}
      close={() => setPreview(null)} confirm={(text) => submit(preview.messageId, text)} />}
  </div>;
}
