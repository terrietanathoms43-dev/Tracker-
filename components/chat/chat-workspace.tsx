"use client";

import { cn } from "cn";
import { FolderKanban, MessagesSquare, Search, UsersRound } from "lucide-react";
import { useState, type ReactNode } from "react";
import { UserAvatar } from "@/components/user-avatar";
import { chatHref, messageTime, type Room } from "@/lib/chat";
import type { ChatTargets } from "@/lib/chat-tasks";
import { dayKey, formatDay } from "@/lib/time";
import { useActiveRoom, useChat, ViewSwitch, type ChatScope } from "./chat-session";
import { Conversation } from "./conversation";

export type ChatProps = { scope: ChatScope; today: string; timezone: string; targets: ChatTargets };
const tabs = ["All", "Projects", "Direct"] as const;

function RoomIcon({ room }: { room: Room }) {
  if (room.kind === "direct") return <UserAvatar name={room.name} image={room.image} size="lg" className="size-10" />;
  const workspace = room.kind === "workspace";
  const Icon = workspace ? UsersRound : FolderKanban;
  return <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", workspace ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary")}>
    <Icon className="size-5" aria-hidden />
  </span>;
}

export function ChatWorkspace({ rooms, workspace, account, ...props }: ChatProps & { rooms: Room[]; workspace: ReactNode; account: ReactNode }) {
  const { scope, timezone, today } = props;
  const { state } = useChat();
  const selected = useActiveRoom();
  const active = rooms.find((room) => room.key === selected);
  const [filter, setFilter] = useState<(typeof tabs)[number]>("All");
  const [search, setSearch] = useState("");
  const snapshot = state.snapshot?.orgId === scope.orgId && state.snapshot.userId === scope.userId ? state.snapshot : null;
  const summaries = new Map(snapshot?.summaries.map((summary) => [summary.room, summary]));
  const filtered = rooms.filter((room) =>
    (filter === "All" || (filter === "Projects" ? room.kind === "project" : room.kind === "direct")) &&
    room.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => (summaries.get(b.key)?.id ?? 0) - (summaries.get(a.key)?.id ?? 0));
  const sections = filter === "All" ? [
    { label: "Workspace", rows: filtered.filter((r) => r.kind === "workspace") },
    { label: "Recent", rows: filtered.filter((r) => r.kind !== "workspace" && summaries.has(r.key)) },
    { label: "Projects", rows: filtered.filter((r) => r.kind === "project" && !summaries.has(r.key)) },
    { label: "Direct messages", rows: filtered.filter((r) => r.kind === "direct" && !summaries.has(r.key)) },
  ] : [{ label: filter, rows: filtered }];

  function select(room?: string) {
    const path = room ? chatHref(room) : "/chat";
    if (room && !selected) window.history.pushState(null, "", path);
    else window.history.replaceState(null, "", path);
  }

  return <div className="flex h-[calc(100dvh-var(--code-red-h,0px))] min-w-0 overflow-hidden bg-background">
    <aside className={cn("w-full shrink-0 grid-cols-[minmax(0,1fr)_auto_auto] grid-rows-[4rem_auto_minmax(0,1fr)] border-r bg-sidebar md:grid md:w-auto md:grid-cols-[4rem_clamp(18rem,29vw,30rem)]",
      selected ? "hidden" : "grid")}>
      <h1 className="mx-3 flex min-w-0 items-center md:col-start-2 md:row-start-1">{workspace}</h1>
      {/* On phones, the same controls join the workspace header and take no space from an open chat. */}
      <div className="contents md:col-start-1 md:row-span-full md:flex md:flex-col md:items-center md:justify-between md:border-r md:bg-card md:py-3">
        <ViewSwitch inChat />
        <div className="mr-3 flex items-center md:mr-0">{account}</div>
      </div>
      <div className="@container col-span-full space-y-3 px-4 pb-1 md:col-start-2">
        <label className="flex h-10 items-center gap-2.5 rounded-full border border-transparent bg-muted px-3.5 text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
          <Search className="size-[18px] shrink-0" aria-hidden />
          <input type="search" aria-label="Find a conversation" placeholder="Search people and projects" value={search}
            onChange={(e) => setSearch(e.target.value)} className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none md:text-sm" />
        </label>
        <div role="group" aria-label="Filter conversations" className="flex gap-1.5">
          {tabs.map((tab) => <button key={tab} aria-pressed={filter === tab} onClick={() => setFilter(tab)}
            className={cn("h-8 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              filter === tab ? "border-primary/20 bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
            {tab}{tab === "Direct" && <span className="hidden @xs:inline"> messages</span>}
          </button>)}
        </div>
        {state.error && <p role="status" className="text-sm text-muted-foreground md:hidden">{state.error}</p>}
      </div>
      <nav aria-label="Conversations" className="col-span-full min-h-0 overflow-y-auto px-2 pb-6 md:col-start-2">
        {sections.map(({ label, rows }) => rows.length > 0 && <section key={label} className="mt-3">
          <h2 className={label === "Workspace" ? "sr-only" : "mb-1 px-3 text-xs font-semibold tracking-wide text-muted-foreground"}>{label}</h2>
          {rows.map((room) => {
            const last = summaries.get(room.key);
            const day = last && dayKey(new Date(last.sentAt), timezone);
            const prefix = last?.senderId === scope.userId ? "You · " : last && room.kind !== "direct" ? last.author.split(" ")[0] + " · " : "";
            return <button key={room.key} onClick={() => select(room.key)} aria-current={room.key === selected ? "page" : undefined}
              className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors", room.key === selected ? "bg-sidebar-accent" : "hover:bg-accent")}>
              <RoomIcon room={room} />
              <span className="min-w-0 flex-1 space-y-1">
                <span className="flex items-center gap-1.5">
                  <span className="flex-1 truncate text-[15px] font-semibold">{room.name}</span>
                  {last && day && <time dateTime={last.sentAt} className="text-[11px] text-muted-foreground">{day === today ? messageTime(last.sentAt, timezone) : formatDay(day, today)}</time>}
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="flex-1 truncate text-sm text-muted-foreground">{last ? prefix + last.preview : room.subtitle}</span>
                  {!!last?.unread && <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground" aria-label={last.unread + " unread"}>{last.unread}</span>}
                </span>
              </span>
            </button>;
          })}
        </section>)}
        {!filtered.length && <p className="p-4 text-sm text-muted-foreground">No conversations found.</p>}
      </nav>
    </aside>
    <section className={cn("min-w-0 flex-1 md:flex", selected ? "flex" : "hidden")}>
      {active ? <Conversation key={active.key} {...props} room={active} thread={snapshot?.active === active.key ? snapshot.thread : null}
        icon={<RoomIcon room={active} />} onBack={() => select()} />
        : <div className="m-auto grid justify-items-center gap-3 text-muted-foreground"><MessagesSquare />{selected ? "Conversation unavailable" : "Choose a conversation"}
          <button className="text-sm text-primary md:hidden" onClick={() => select()}>Back to chats</button></div>}
    </section>
  </div>;
}
