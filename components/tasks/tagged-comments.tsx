import { cn } from "cn";
import { AtSign } from "lucide-react";
import Link from "next/link";
import { catalogOf, statusLabel, type StatusCatalogs } from "@/lib/statuses";
import { nameOf } from "@/lib/tasks/people";
import type { TaggedComment } from "@/lib/tasks/types";
import { dayKey, formatDay } from "@/lib/time";
import { ScrollToHash } from "./scroll-to-hash";

// My Work's "Tagged in comments" section (the 2026-12-03 ticket): the open comments that tag the viewer, as
// comments — who wrote it, what it says, and the task it is on — each opening the task page at that comment.
// Sits above Needs attention; not a task group, so it keeps its own rows instead of TaskSection's. The same rows are
// Home's Mentions tab (2026-12-05, components/home/leader-home.tsx): TaggedCommentList.

/** The comments that tag the viewer while they are still open, newest first. */
export function TaggedCommentsSection({ items, today, timeZone, catalogs }: { items: TaggedComment[]; today: string; timeZone: string; catalogs: StatusCatalogs }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="tagged-comments-heading" className="min-w-0">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-0.5">
        <div className="flex items-baseline gap-2">
          <h2 id="tagged-comments-heading" className="text-base font-semibold">
            Tagged in comments
          </h2>
          <span className="text-[13px] text-muted-foreground tabular-nums" aria-label={`${items.length} comments`}>
            {items.length}
          </span>
        </div>
        <p className="text-[13px] text-muted-foreground">Open comments that tagged you, newest first.</p>
      </div>
      <TaggedCommentList items={items} today={today} timeZone={timeZone} catalogs={catalogs} className="overflow-hidden rounded-lg border bg-card" anchored />
      {/* Home's Mentions tab links each comment here (#mention-<id>): bring it into view once it has streamed in. */}
      <ScrollToHash prefix="mention-" />
    </section>
  );
}

/**
 * The rows alone: who tagged you, on which task, what they wrote, each opening the task at that comment. `anchored`
 * (My Work) gives each row its #mention-<id> anchor, tinted when the address names it; `seeMore` (Home's Mentions tab,
 * 2026-12-05) adds a See more button beside each row that goes to that anchor on My Work.
 */
export function TaggedCommentList({
  items,
  today,
  timeZone,
  catalogs,
  className,
  anchored = false,
  seeMore = false,
}: {
  items: TaggedComment[];
  today: string;
  timeZone: string;
  catalogs: StatusCatalogs;
  className?: string;
  anchored?: boolean;
  seeMore?: boolean;
}) {
  return (
    <ul className={cn(className)} data-tagged-comments>
      {items.map((item) => (
        <li
          key={item.id}
          id={anchored ? `mention-${item.id}` : undefined}
          className={cn("border-b last:border-b-0", anchored && "scroll-mt-24 transition-colors data-hash-target:bg-primary/10", seeMore && "flex items-center")}
          data-tagged-comment={item.id}
        >
          <Link href={`/tasks/${item.task.id}#comment-${item.id}`} className={cn("block px-4 py-3 outline-none transition-colors hover:bg-accent focus-visible:bg-accent", seeMore && "min-w-0 flex-1")}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 truncate text-sm">
                <AtSign className="mr-1 inline size-3.5 text-muted-foreground" aria-hidden />
                <span className="font-medium">{nameOf(item.author)}</span> <span className="text-muted-foreground">tagged you on</span>{" "}
                <span className="font-medium">{item.task.title}</span>
              </p>
              <span className="shrink-0 text-xs text-muted-foreground">{formatDay(dayKey(new Date(item.at), timeZone), today)}</span>
            </div>
            <p className="mt-0.5 line-clamp-2 text-[13px] break-words whitespace-pre-line text-muted-foreground">“{item.body}”</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {[item.project?.name, statusLabel(catalogOf(catalogs, item.project?.id), item.task.status)].filter(Boolean).join(" · ")}
            </p>
          </Link>
          {seeMore ? (
            <Link
              href={`/my-work#mention-${item.id}`}
              className="mr-4 inline-flex h-7 shrink-0 items-center rounded-md border px-2.5 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`See the comment by ${nameOf(item.author)} on My Work`}
              data-mention-see-more
            >
              See more
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
