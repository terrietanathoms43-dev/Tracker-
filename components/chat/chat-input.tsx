"use client";

import { cn } from "cn";
import { CalendarDays, Check, Clock, FolderKanban, ListPlus } from "lucide-react";
import { useId, useState, type RefObject } from "react";
import { MentionAvatar } from "@/components/user-avatar";
import type { ChatTargets } from "@/lib/chat-tasks";
import { LIMITS } from "@/lib/limits";

type Props = {
  input: RefObject<HTMLTextAreaElement | null>; target: string; targets: ChatTargets;
  caret: number; setCaret: (caret: number) => void;
  body: string; change: (text: string) => void; pending: boolean; workspace: boolean;
  replyingOnTask: boolean;
};

export function ChatInput({ input, target, targets, body, change, pending, workspace, caret, setCaret, replyingOnTask }: Props) {
  const [active, setActive] = useState(-1);
  const list = useId();
  const token = replyingOnTask || caret < 0 ? null : /(?:^|\s)([@#])([^\s#@]*)$/u.exec(body.slice(0, caret));
  const query = token?.[2].toLowerCase() ?? "";
  const projects = token?.[1] === "#";
  const entries = !token ? [] : projects ? targets.projects.map((item) => ({
    label: item.label, value: "#" + item.handle, icon: FolderKanban,
  })) : [
    { label: "Make a task", value: "@task", icon: ListPlus },
    { label: "Due today", value: "@today", icon: CalendarDays },
    { label: "Due tomorrow", value: "@tomorrow", icon: CalendarDays },
    { label: "Set a time", value: "@3pm", icon: Clock },
    ...targets.people.map((item) => ({ label: item.label, value: "@" + item.handle, image: item.image })),
  ];
  const options = entries.filter((item) => item.value.slice(1).startsWith(query) || item.label.toLowerCase().split(" ").some((w) => w.startsWith(query)));
  const open = !pending && options.length > 0;
  function choose(value: string) {
    const start = caret - query.length - 1;
    const next = body.slice(0, start) + value + " " + body.slice(caret).replace(/^[^\s@#]*\s?/, "");
    if (next.length > LIMITS.chatMessage) return;
    change(next);
    setCaret(-1);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(start + value.length + 1, start + value.length + 1);
    });
  }

  return <>
    {open && <div id={list} role="listbox" aria-label={projects ? "Projects" : "Message tags"}
      className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-[min(40dvh,18rem)] overflow-y-auto overscroll-contain rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg">
      {options.map((item, index) => <button key={item.value} type="button" role="option" id={list + index}
        aria-selected={index === active} tabIndex={-1} onMouseDown={(e) => e.preventDefault()}
        onClick={() => choose(item.value)}
        className={cn("flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-accent", active === index && "bg-accent")}>
        {"image" in item ? <MentionAvatar label={item.label} image={item.image} />
          : <item.icon aria-hidden className="mx-0.5 size-4 shrink-0 text-primary" />}
        <span className="min-w-0 truncate font-medium">{item.label}</span>
        <span className="ml-auto max-w-[50%] truncate text-xs text-muted-foreground">{item.value}</span>
        {active === index && <Check aria-hidden className="size-3" />}
      </button>)}
    </div>}
    <textarea ref={input} aria-label={replyingOnTask ? "Reply in chat and on the task" : "Message " + target}
      placeholder={replyingOnTask ? "Reply in chat and on the task…" : workspace ? "Message Workspace…  @ to tag, # for project" : "Message " + target + "…  @ to tag"}
      aria-autocomplete="list" aria-controls={open ? list : undefined}
      aria-activedescendant={open && active >= 0 ? list + active : undefined} rows={1}
      className="max-h-[18dvh] min-h-10 min-w-0 flex-1 resize-none bg-transparent py-2 text-base leading-6 outline-none [field-sizing:content]"
      enterKeyHint="send" maxLength={replyingOnTask ? LIMITS.comment : LIMITS.chatMessage} value={body} readOnly={pending}
      onFocus={(e) => { setCaret(e.target.selectionStart); setActive(-1); }}
      onChange={(e) => { change(e.target.value); setCaret(e.target.selectionStart); setActive(-1); }}
      onClick={(e) => { setCaret(e.currentTarget.selectionStart); setActive(-1); }}
      onBlur={() => { setCaret(-1); setActive(-1); }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (open && e.key === "Escape") { e.preventDefault(); setCaret(-1); return; }
        if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          const next = (active < 0 && e.key === "ArrowUp" ? options.length - 1 : active + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
          setActive(next);
          document.getElementById(list + next)?.scrollIntoView({ block: "nearest" });
          return;
        }
        if (open && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && active >= 0))) {
          e.preventDefault(); choose((options[active] ?? options[0]).value); return;
        }
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") setCaret(-1);
      }} />
  </>;
}
