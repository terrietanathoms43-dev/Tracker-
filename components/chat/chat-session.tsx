"use client";

import { cn } from "cn";
import { ListChecks, MessagesSquare } from "lucide-react";
import { useRouter, useSearchParams, useSelectedLayoutSegment } from "next/navigation";
import { createContext, use, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { TaskPanelHref } from "@/components/tasks/task-link";
import { chatHref, chatTaskHref, type ChatSnapshot, type ChatTask } from "@/lib/chat";
import type { ChatQuote } from "@/lib/chat-tasks";

export type ChatScope = { userId: string; orgId: string };
export function chatApi(scope: ChatScope, params: Record<string, string> = {}) {
  return "/api/chat?" + new URLSearchParams({ user: scope.userId, org: scope.orgId, ...params });
}

const desktop = () => window.matchMedia("(min-width: 48rem)");
function subscribe(listener: () => void) {
  const query = desktop();
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

export function useActiveRoom() {
  const isDesktop = useSyncExternalStore(subscribe, () => desktop().matches, () => false);
  const selected = useSearchParams().get("room");
  return selected || (isDesktop ? "workspace" : null);
}

export function ChatTaskLinks({ children }: { children: ReactNode }) {
  const room = useActiveRoom() ?? "workspace";
  const href = useCallback((id: string) => chatTaskHref(room, id), [room]);
  return <TaskPanelHref value={href}>{children}</TaskPanelHref>;
}

type State = { snapshot: ChatSnapshot | null; error?: string };
type Memory = { tasks: string; chat: string; y: number };
export type ChatDraft = {
  body: string; task: ChatTask | null; quote?: ChatQuote; clientId?: string;
  commentReply?: { messageId: number; taskId: string; title: string; excerpt: string };
};
type Session = {
  state: State;
  update: (next: State) => void;
  switchView: (room?: string) => void;
  rememberChat: (room: string | null) => void;
  refresh: () => void;
  restore: () => void | (() => void);
  drafts: Map<string, ChatDraft>;
  scroll: Map<string, number>;
  hiddenActivity: Set<string>;
  toggleActivity: (key: string) => void;
};
const ChatContext = createContext<Session | null>(null);
export const useChat = () => use(ChatContext)!;
const REFRESH = "trackwise:chat-refresh";
export const refreshChat = () => window.dispatchEvent(new Event(REFRESH));
export const roomKey = (scope: ChatScope, room: string) => JSON.stringify([scope.orgId, scope.userId, room]);

export function ChatProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [state, update] = useState<State>({ snapshot: null });
  const [drafts] = useState(() => new Map<string, ChatDraft>());
  const [scroll] = useState(() => new Map<string, number>());
  const [hiddenActivity, setHiddenActivity] = useState(() => new Set<string>());
  function toggleActivity(key: string) {
    setHiddenActivity((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  const memory = useRef<Memory>({ tasks: "/home", chat: "/chat", y: 0 });
  const returning = useRef(false);
  const rememberChat = useCallback((room: string | null) => {
    memory.current.chat = room ? chatHref(room) : "/chat";
  }, []);
  const switchView = useCallback((room?: string) => {
    const here = location.pathname + location.search + location.hash;
    const last = memory.current;
    if (location.pathname !== "/chat") {
      last.tasks = here;
      last.y = window.scrollY;
    }
    if (room) router.push(chatHref(room));
    else if (location.pathname === "/chat") {
      last.chat = here;
      returning.current = true;
      router.push(last.tasks);
    } else router.push(last.chat);
  }, [router]);
  const restore = useCallback(() => {
    if (!returning.current) return;
    returning.current = false;
    const target = memory.current.y;
    const observer = new ResizeObserver(() => {
      window.scrollTo(0, target);
      if (window.scrollY >= target - 1) observer.disconnect();
    });
    observer.observe(document.body);
    const timer = window.setTimeout(() => observer.disconnect(), 1500);
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, []);

  return <ChatContext value={{ state, update, switchView, rememberChat, refresh: refreshChat, drafts, scroll, restore, hiddenActivity, toggleActivity }}>
    <div className="flex min-h-dvh flex-col">{children}</div>
  </ChatContext>;
}

// One visible-tab poll handles both the active thread and alerts in Task View.
// Ignore superseded requests. A room change must never replace the next thread with an old response.
export function ChatSync({ userId, orgId }: ChatScope) {
  const { update, switchView, rememberChat, restore, hiddenActivity } = useChat();
  const inChat = useSelectedLayoutSegment() === "chat";
  useEffect(() => { if (!inChat) return restore(); }, [inChat, restore]);
  const selected = useActiveRoom();
  const active = inChat ? selected : null;
  const showActivity = active && !hiddenActivity.has(roomKey({ userId, orgId }, active));
  const last = useRef<ChatSnapshot | null>(null);
  useEffect(() => {
    if (inChat) rememberChat(active);
    let request = 0;
    let timer: number;
    let stopped = false;
    async function load() {
      clearTimeout(timer);
      const current = ++request;
      if (document.hidden || stopped) return;
      try {
        const url = chatApi({ userId, orgId }, active ? { room: active, activity: showActivity ? "1" : "0" } : {});
        const response = await fetch(url, { cache: "no-store" });
        if (current !== request) return;
        if (response.status === 403 || response.status === 404) {
          last.current = null;
          update({ snapshot: null, error: "This conversation is no longer available." });
          return;
        }
        if (!response.ok) throw new Error();
        const next: ChatSnapshot = await response.json();
        if (current !== request) return;
        const previous = last.current;
        if (previous) {
          // Keep the leading edge of the page when polling shifts the latest 40 forward.
          // Otherwise messages disappear between the latest page and any earlier pages already open.
          if (previous.active === active && previous.thread && next.thread?.more && previous.thread.activity === next.thread.activity) {
            const start = previous.thread.items.findIndex((row) => row.id === next.thread?.items[0]?.id);
            if (start > 0) {
              next.thread.items.unshift(...previous.thread.items.slice(0, start));
              next.thread.more = previous.thread.more;
            }
          }
          const high = previous.summaries[0]?.id ?? 0;
          const fresh = next.summaries.find((item) =>
            item.id > high && item.senderId !== userId && item.unread > 0 && item.room !== active);
          if (fresh) toast(fresh.author, {
            id: "chat-" + fresh.room,
            duration: 7000,
            description: fresh.preview,
            action: { label: "Open chat", onClick: () => switchView(fresh.room) },
            position: desktop().matches ? "bottom-right" : "top-center",
          });
        }
        last.current = next;
        update({ snapshot: next });
      } catch {
        if (current === request) update({ snapshot: last.current, error: "Reconnecting to chat…" });
      } finally {
        if (current === request && !stopped) timer = window.setTimeout(load, inChat ? 3500 : 7000);
      }
    }
    timer = window.setTimeout(load, 100);
    document.addEventListener("visibilitychange", load);
    window.addEventListener(REFRESH, load);
    window.addEventListener("online", load);
    return () => {
      stopped = true;
      request++;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener(REFRESH, load);
      window.removeEventListener("online", load);
    };
  }, [active, inChat, orgId, userId, update, switchView, rememberChat, showActivity]);
  return inChat ? <span hidden data-chat-mode /> : null;
}

export function ViewSwitch({ compact = false, inChat = false }: { compact?: boolean; inChat?: boolean }) {
  const { state, switchView } = useChat();
  const unread = state.snapshot?.summaries.reduce((n, room) => n + room.unread, 0) ?? 0;
  const icons = compact || inChat;
  return <div role="group" aria-label="View" className={cn("flex items-center",
    inChat ? "gap-2 md:flex-col" : !compact && "gap-1 rounded-lg border bg-muted/60 p-1")}>
    {[true, false].map((chat) => {
      const active = chat === inChat;
      if (compact && active) return null;
      const Icon = chat ? MessagesSquare : ListChecks;
      const name = chat ? "Chat" : "Tasks";
      const label = chat ? "Chat view" : "Task view";
      const button = <button type="button" key={name} aria-pressed={active} aria-label={label}
        onClick={() => { if (!active) switchView(); }}
        className={cn("relative flex items-center justify-center gap-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring",
          inChat ? "size-10 rounded-full" : "min-h-8 flex-1 rounded-md px-2",
          active ? (inChat ? "hidden bg-sidebar-accent text-primary md:flex" : "bg-background text-primary shadow-xs ring-1 ring-border")
            : "text-muted-foreground hover:bg-accent hover:text-foreground",
          compact && "size-9 px-0 text-foreground")}>
        <Icon className={inChat ? "size-[22px]" : compact ? "size-5" : "size-4"} aria-hidden />{!icons && name}
        {chat && unread > 0 && <span className={cn("rounded-full bg-primary px-1.5 text-xs text-primary-foreground", icons && "absolute -top-1 -right-1")}>{unread > 99 ? "99+" : unread}</span>}
      </button>;
      return inChat ? <Tooltip key={name}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>{label}</TooltipContent>
      </Tooltip> : button;
    })}
  </div>;
}
