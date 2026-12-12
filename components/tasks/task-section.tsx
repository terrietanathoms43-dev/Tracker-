import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { TaskListItem } from "@/lib/tasks/types";
import { TaskList } from "./task-list";

// A titled, counted group of task rows (My Work groups, Home and Team panels).

const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * A titled group of task rows with a count (My Work groups, Home and Team panels, a project's statuses).
 * `reasonless` hides the reason chips; `total` + `seeAllHref` add a "See all" link when `items` is a capped slice.
 */
export function TaskSection({
  title,
  items,
  today,
  reasonless = false,
  id = slug(title),
  description,
  total = items.length,
  seeAllHref,
  empty,
  readOnly = false,
}: {
  title: string;
  items: TaskListItem[];
  today: string;
  reasonless?: boolean;
  id?: string;
  description?: string;
  total?: number;
  seeAllHref?: string;
  /** Shown instead of rows when the section is empty; without it an empty section renders nothing. */
  empty?: ReactNode;
  readOnly?: boolean;
}) {
  if (items.length === 0 && empty === undefined) return null;
  return (
    <div id={id}>
      <TaskList.Section title={title} total={total} description={description} footer={seeAllHref && total > items.length ? <Link href={seeAllHref} className="flex items-center justify-center gap-1.5 border-t px-4 py-2.5 text-[13px] text-muted-foreground">See all {total}<ArrowRight className="size-3.5" aria-hidden /></Link> : undefined}>
        {items.length ? <TaskList page={{ items, nextCursor: null }} today={today} showReason={!reasonless} readOnly={readOnly} /> : <div className="px-4 py-5 text-muted-foreground">{empty}</div>}
      </TaskList.Section>
    </div>
  );
}
