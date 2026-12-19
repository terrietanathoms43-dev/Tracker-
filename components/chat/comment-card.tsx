"use client";

import { cn } from "cn";
import { AtSign, CheckCircle2, ChevronRight, MessageSquareReply, Reply, X } from "lucide-react";
import { CommentImages } from "@/components/tasks/detail/comment-images";
import { CommentBody, ResolveButton } from "@/components/tasks/detail/task-history";
import { TaskLink } from "@/components/tasks/task-link";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/user-avatar";
import { messageTime, type ChatMessage } from "@/lib/chat";
import type { ChatDraft } from "./chat-session";

type ReplyTarget = NonNullable<ChatDraft["commentReply"]>;

export function CommentCard({ item, mine, peer, timezone, pending, onReply, onResolved }: {
  item: ChatMessage; mine: boolean; peer: string; timezone: string; pending: boolean;
  onReply: (target: ReplyTarget) => void; onResolved: (id: string, resolved: boolean) => void;
}) {
  const { comment, task, quote } = item;
  if (!comment || comment === "unavailable" || !task) {
    return <p className={cn("text-sm italic text-muted-foreground", mine && "text-right")}>Task comment unavailable</p>;
  }
  const Icon = quote ? MessageSquareReply : AtSign;
  const label = quote ? "Replied on task" : mine ? "You tagged " + peer : "Tagged you";
  const href = "/tasks/" + task.id + "#comment-" + comment.id;
  return <div className={cn("flex items-end gap-2", mine && "justify-end")} data-chat-comment={comment.id}>
    {!mine && <UserAvatar name={item.author} image={item.image} size="sm" />}
    <div className="w-[26rem] min-w-0 max-w-[88%] space-y-1 sm:max-w-[75%]">
      {!mine && <p className="pl-1 text-xs font-semibold text-muted-foreground">{item.author}</p>}
      <article className={cn("overflow-hidden rounded-2xl border bg-card shadow-xs", mine ? "rounded-br-sm border-primary/25" : "rounded-bl-sm")}>
        <TaskLink href={href} className="group flex items-center gap-2 bg-primary/5 px-3.5 py-2.5 hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-inset">
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-primary">
              <Icon aria-hidden className="size-3.5 shrink-0" /><span className="truncate">{label}</span>
              {comment.resolved && <span className="ml-auto flex shrink-0 items-center gap-1 text-status-green-fg">
                <CheckCircle2 aria-hidden className="size-3.5" />Resolved
              </span>}
            </span>
            <span className="mt-1 line-clamp-2 text-sm font-semibold wrap-anywhere group-hover:underline">{task.title}</span>
          </span>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </TaskLink>
        {quote && <div className="mx-3.5 mt-3 rounded-md border-l-2 border-primary/60 bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
          <span className="font-semibold">{quote.author}</span>
          <p className="line-clamp-2 wrap-anywhere">{quote.body}</p>
        </div>}
        {comment.author !== item.author && <p className="px-3.5 pt-2 text-xs font-medium text-muted-foreground">Comment by {comment.author}</p>}
        {item.body && <CommentBody body={item.body} item={comment} className="px-3.5 py-3 text-[15px] wrap-anywhere" />}
        {comment.images.length > 0 && <div className="pt-2"><CommentImages images={comment.images} author={comment.author} /></div>}
        <footer className="flex flex-wrap items-center gap-1.5 border-t px-3 py-1.5">
          <time dateTime={item.sentAt} className="mr-auto text-[11px] text-muted-foreground">{messageTime(item.sentAt, timezone)}</time>
          {task.canComment && <>
            {comment.waiting && !comment.resolved ? <span className="text-xs text-muted-foreground">Waiting on linked work</span> :
              <ResolveButton taskId={task.id} commentId={comment.id} author={comment.author} resolved={comment.resolved}
                onSaved={(resolved) => onResolved(comment.id, resolved)} />}
            <Button type="button" size="sm" variant="ghost" disabled={pending} className="text-primary"
              onClick={() => onReply({ messageId: item.id, taskId: task.id, title: task.title, excerpt: item.body.slice(0, 160) || "Image" })}>
              <Reply aria-hidden />Reply
            </Button>
          </>}
        </footer>
      </article>
    </div>
  </div>;
}

export function CommentReplyTag({ target, remove, pending }: { target: ReplyTarget; remove: () => void; pending: boolean }) {
  return <div className="mb-2 flex items-center gap-1 rounded-xl bg-primary/10 py-2 pr-1 pl-3">
    <div role="status" className="min-w-0 flex-1 text-xs">
      <p className="flex items-center gap-1.5 font-semibold text-primary"><MessageSquareReply className="size-4" aria-hidden />
        Also posts to task <span className="font-normal">· Visible to workspace</span>
      </p>
      <p className="mt-1 truncate text-sm font-medium">{target.title}</p>
      <p className="truncate text-muted-foreground">{target.excerpt}</p>
    </div>
    <button type="button" aria-label="Remove task reply and keep message private" title="Send only in chat"
      disabled={pending} onClick={remove} className="rounded-lg p-2 hover:bg-background"><X className="size-4" /></button>
  </div>;
}
