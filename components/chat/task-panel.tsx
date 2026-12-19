"use client";

import { cn } from "cn";
import { ArrowDownWideNarrow, ListChecks, Paperclip, Pencil, Search, X } from "lucide-react";
import { TaskLink } from "@/components/tasks/task-link";
import { useEffect, useRef, useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import { useStatusDefFor } from "@/components/status-catalog";
import { TaskList } from "@/components/tasks/task-list";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import type { ChatTask, Room } from "@/lib/chat";
import { formatTime } from "@/lib/recurrence";
import { TASK_PRIORITY_LABELS } from "@/lib/constants";
import { taskLabel } from "@/lib/tasks/closer";
import type { TaskListItem } from "@/lib/tasks/types";
import { formatDay, formatDue } from "@/lib/time";
import { chatApi, type ChatScope } from "./chat-session";

export function TaskCard({ task, today }: { task: ChatTask; today: string }) {
  const status = useStatusDefFor(task);
  const due = task.due && formatDue(task.due, today);
  const href = "/tasks/" + task.id;
  return <div className="relative flex min-w-0 items-center gap-1 rounded-xl border bg-card px-3 py-2.5 text-left text-card-foreground shadow-xs">
    <TaskLink href={href} className="min-w-0 flex-1 rounded-md text-sm after:absolute after:inset-0 after:rounded-xl hover:text-primary focus-visible:ring-2 focus-visible:ring-ring">
      {task.project && <span className="mb-0.5 block truncate text-xs text-muted-foreground">{task.project}</span>}
      <span className="line-clamp-2 font-semibold wrap-anywhere">{task.title}</span>
      <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {task.local ? <span>Local · only you</span> : <StatusBadge status={status} className="max-w-full overflow-hidden" />}
        {task.priority !== "normal" && <span className={cn("font-medium", task.priority === "urgent" && "text-destructive")}>{TASK_PRIORITY_LABELS[task.priority]}</span>}
        {due && task.due && <span className={cn(due.overdue && !status.closed && "text-destructive")}>{status.closed ? formatDay(task.due, today) : due.text}</span>}
        {task.dueTime && <span>{formatTime(task.dueTime)}</span>}
      </span>
      {!!task.assigned?.length && <span className="mt-1 block truncate text-xs text-muted-foreground">{task.assigned.join(", ")}</span>}
    </TaskLink>
    {task.editable && <TaskLink href={href}
      className="relative flex shrink-0 items-center gap-1 rounded-lg px-2 py-2 text-xs font-medium text-primary hover:bg-accent" aria-label={"Edit task " + task.title}>
      <Pencil aria-hidden className="size-3.5" />Edit
    </TaskLink>}
  </div>;
}

type Page = { items: TaskListItem[]; total: number };
type Props = {
  room: Room; scope: ChatScope; today: string;
  onAttach: (task: ChatTask) => void;
  onClose: () => void;
};

function PanelContents({ room, scope, today, onAttach, onClose }: Props) {
  const [mine, setMine] = useState(false);
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ source: string; page: Page } | null>(null);
  const [failed, setFailed] = useState("");
  const [retry, setRetry] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const direct = room.kind === "direct";
  const source = chatApi(scope, { room: room.key, tray: mine ? "mine" : "all", search });
  const url = source + "&offset=" + offset;
  const page = result?.source === source ? result.page : null;
  const size = page?.items.length ?? 0;

  function changeSide(next: boolean) {
    if (next === mine) return;
    setMine(next);
    setOffset(0);
  }

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const data: Page = await res.json();
        if (controller.signal.aborted) return;
        setFailed("");
        setResult((prev) => ({
          source, page: offset && prev?.source === source ? {
            ...data, items: [...prev.page.items.slice(0, offset), ...data.items],
          } : data,
        }));
      } catch {
        if (!controller.signal.aborted) setFailed(url);
      }
    }, search ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, source, offset, search, retry, scope]);

  function attach(task: TaskListItem) {
    onAttach({
      id: task.id, title: taskLabel(task), status: task.status, priority: task.priority, due: task.dueDate,
      projectId: task.project?.id ?? null, project: task.project?.name ?? null, dueTime: task.dueTime,
    });
  }

  return <div className="flex h-full min-h-0 flex-col bg-sidebar"
    onTouchStart={(e) => {
      if (!direct || (e.target as Element).closest("input")) return;
      const { clientX: x, clientY: y } = e.touches[0];
      start.current = { x, y };
    }}
    onTouchCancel={() => { start.current = null; }}
    onTouchEnd={(e) => {
      if (!start.current) return;
      const dx = e.changedTouches[0].clientX - start.current.x;
      const dy = e.changedTouches[0].clientY - start.current.y;
      start.current = null;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) changeSide(dx < 0);
    }}>
    <div className="flex min-h-16 items-center gap-2.5 border-b bg-card px-4">
      <ListChecks aria-hidden className="size-5 shrink-0 text-primary" />
      <h2 className="min-w-0 truncate font-semibold">{direct ? "Tasks" : room.kind === "workspace" ? "Workspace tasks" : room.name + " tasks"}</h2>
      {page && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{page.total}</span>}
      <button type="button" aria-label="Close task panel" onClick={onClose}
        className="ml-auto grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">
        <X className="size-5" />
      </button>
    </div>
    <div className="space-y-3 p-4 pb-3">
      {direct && <div role="group" aria-label="Assigned to" className="flex rounded-lg border bg-muted/60 p-1">
        {[false, true].map((self) => <button key={String(self)} aria-pressed={mine === self} onClick={() => changeSide(self)}
          className={cn("min-w-0 flex-1 truncate rounded-md px-2 py-2 text-sm font-medium", mine === self ? "bg-card text-primary shadow-xs ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>
          {self ? "Yours" : room.name.split(" ")[0] + "’s tasks"}
        </button>)}
      </div>}
      <label className="flex min-h-10 items-center gap-2 rounded-lg border bg-background px-3 focus-within:ring-2 focus-within:ring-ring">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input type="search" aria-label="Search tasks" maxLength={200} placeholder="Search tasks" value={search} onChange={(e) => { setOffset(0); setSearch(e.target.value); }}
          className="min-w-0 flex-1 bg-transparent outline-none md:text-sm" />
      </label>
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <ArrowDownWideNarrow className="size-4" aria-hidden />Newest first
      </div>
    </div>
    <div data-results key={source} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
      {page && size > 0 && <div className="rounded-xl border bg-card shadow-xs">
        <TaskList page={{ items: page.items, nextCursor: null }} today={today} compact
          renderAction={(task) => <button type="button" aria-label={"Attach " + taskLabel(task)} title="Attach to message"
            onClick={() => attach(task)} onPointerDown={(event) => event.stopPropagation()}
            className="grid size-9 shrink-0 place-items-center rounded-lg text-primary hover:bg-primary/10">
            <Paperclip className="size-4" />
          </button>} />
      </div>}
      {failed === url ? <button className="p-3 text-sm text-primary" onClick={() => { setFailed(""); setRetry(retry + 1); }}>Couldn’t load tasks. Try again</button> :
        !page ? <p className="p-3 text-sm text-muted-foreground" role="status">Loading tasks…</p> :
        !size ? <p className="p-3 text-sm text-muted-foreground" role="status">No tasks {search ? "match that search" : "here yet"}.</p> :
        size < page.total && <button className="w-full p-3 text-sm text-primary" disabled={offset === size}
          onClick={() => setOffset(size)}>{offset === size ? "Loading…" : "Show more tasks"}</button>}
    </div>
  </div>;
}

export function TaskPanel({ id, open, wide, restoreFocus, ...props }: Props & {
  id: string; open: boolean; wide: boolean; restoreFocus: () => void;
}) {
  const label = "Tasks for " + props.room.name;
  if (wide) return <aside id={id} aria-label={label} aria-hidden={!open} inert={!open}
    className={cn("shrink-0 overflow-hidden motion-safe:transition-[width] motion-safe:duration-300",
      open ? "w-[clamp(24rem,31vw,30rem)]" : "w-0")}>
    {open && <div className="h-full w-[clamp(24rem,31vw,30rem)] border-l"><PanelContents {...props} /></div>}
  </aside>;
  return <Sheet open={open} onOpenChange={(next) => { if (!next) props.onClose(); }}>
    <SheetContent id={id} side="right" showCloseButton={false} aria-describedby={undefined}
      className="w-full gap-0 sm:max-w-md motion-reduce:animate-none"
      onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus(); }}>
      <SheetTitle className="sr-only">{label}</SheetTitle>
      <PanelContents {...props} />
    </SheetContent>
  </Sheet>;
}
