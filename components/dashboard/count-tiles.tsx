import { cn } from "cn";
import Link from "next/link";
import { keyOfKind, labelOfKind, type StatusCatalog } from "@/lib/statuses";
import { tasksHref } from "@/lib/tasks/filters";
import type { TaskCounts } from "@/lib/tasks/types";

// The five operational counts on Team and on a leader's Home. Each tile is a link to the tasks it counts.

type Tile = { key: keyof TaskCounts; label: string; href: string; problem: boolean };

/**
 * Active · Completed in the period · Overdue · Blocked · Awaiting approval. Facts, never ratings: overdue and
 * blocked are tinted only when they are above zero, with the status tokens, and nothing else is coloured.
 * `quiet` (Home) keeps every tile on the card colour and marks a problem with a red dot and a red number instead
 * of a filled red tile, so a page with other alerts on it doesn't stack red blocks.
 */
export function CountTiles({ counts, days, statuses, quiet = false }: { counts: TaskCounts; days: number; statuses: StatusCatalog; quiet?: boolean }) {
  const tiles: Tile[] = [
    { key: "active", label: "Active", href: tasksHref({}), problem: false },
    { key: "completed", label: `${labelOfKind(statuses, "completed")} · ${days} days`, href: tasksHref({ status: [keyOfKind(statuses, "completed") ?? "completed"], sort: "updated" }), problem: false },
    { key: "overdue", label: "Overdue", href: tasksHref({ due: "overdue" }), problem: true },
    { key: "blocked", label: labelOfKind(statuses, "blocked"), href: tasksHref({ status: [keyOfKind(statuses, "blocked") ?? "blocked"] }), problem: true },
    { key: "awaiting", label: labelOfKind(statuses, "awaiting_approval"), href: tasksHref({ status: [keyOfKind(statuses, "awaiting_approval") ?? "awaiting_approval"] }), problem: false },
  ];
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-label="Work in numbers">
      {tiles.map(({ key, label, href, problem }, index) => {
        const value = counts[key];
        const tinted = problem && value > 0;
        const filled = tinted && !quiet;
        return (
          // On a phone the first tile takes the whole row, so five tiles sit in three even rows.
          <li key={key} className={cn(index === 0 && "col-span-2 sm:col-span-1")}>
            <Link
              href={href}
              className={cn(
                "block rounded-lg border transition-colors",
                quiet ? "px-4 py-2.5" : "px-4 py-3",
                filled ? "border-status-red-dot/30 bg-status-red-bg hover:bg-status-red-bg/70" : "bg-card hover:bg-accent/60",
              )}
            >
              <p className={cn("flex items-center gap-1.5 truncate text-[13px]", filled ? "text-status-red-fg" : "text-muted-foreground")}>
                {tinted && quiet ? <span className="size-1.5 shrink-0 rounded-full bg-status-red-dot" aria-hidden /> : null}
                {label}
              </p>
              <p className={cn("mt-1 font-semibold tabular-nums", quiet ? "text-xl" : "text-2xl", tinted && "text-status-red-fg")}>{value}</p>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
