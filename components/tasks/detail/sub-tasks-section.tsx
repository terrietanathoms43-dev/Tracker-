"use client";

import { useStatusCatalogs } from "@/components/status-catalog";
import { catalogOf, statusDef } from "@/lib/statuses";
import { describeSubTasks } from "@/lib/tasks/sub-tasks";
import type { TaskListItem } from "@/lib/tasks/types";
import { TaskList } from "../task-list";

// The Sub-tasks section of a task page (docs/PLAN.md, 2026-11-08 log): the tasks attached to this one. Since
// 2026-11-30 they are added from the small + beside Update progress (add-sub-task.tsx), so the section only lists
// them, and the page shows it once there is one. A sub-task itself has no section: one level only.

export function SubTasksSection({ items, today, readOnly }: { items: TaskListItem[]; today: string; readOnly: boolean }) {
  const catalogs = useStatusCatalogs();
  const open = items.filter((item) => !statusDef(catalogOf(catalogs, item.project?.id), item.status).closed).length;
  return (
    <section id="sub-tasks" aria-labelledby="sub-tasks-heading" className="min-w-0 scroll-mt-20 overflow-hidden rounded-xl border bg-card" data-sub-tasks>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3 md:px-6">
        <h2 id="sub-tasks-heading" className="flex items-baseline gap-2 text-base font-semibold">
          Sub-tasks
          <span className="text-[13px] font-normal text-muted-foreground tabular-nums">{items.length}</span>
        </h2>
        {open > 0 ? <span className="text-[13px] text-muted-foreground">{open} open: this task waits for them.</span> : null}
      </div>
      <TaskList page={{ items, nextCursor: null }} today={today} showReason={false} readOnly={readOnly} />
      <p className="sr-only">{describeSubTasks(items.length)}</p>
    </section>
  );
}
