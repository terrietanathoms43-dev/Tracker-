"use client";

import { cn } from "cn";
import { ArrowDown, ArrowUp } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { UserAvatar } from "@/components/user-avatar";
import { nextSort, sortRows, type SortDirection } from "@/lib/reports/grade";
import { nameOf } from "@/lib/tasks/people";
import type { Person } from "@/lib/tasks/types";
import { PanelEmpty } from "./panel";

// Home's Workload, the short version (2026-12-05): name, trouble, what each person completed in Home's period and
// what they have open, each row a link to that person's open tasks. It sorts by name, by open work or by completed
// work (click the chosen order again to flip it); someone with nothing open shows as Idle, like the Reports People
// table. The Unassigned row stays last whatever the order.

export type CompactWorkloadRow = {
  person: Person | null;
  open: number;
  completed: number;
  blocked: number;
  overdue: number;
  /** The open tasks' titles, for the row's tooltip. */
  titles: string[];
  href: string;
};

type Key = "name" | "open" | "completed";

const SORTS: { key: Key; label: string }[] = [
  { key: "name", label: "Name" },
  { key: "open", label: "Open" },
  { key: "completed", label: "Completed" },
];

const valueOf = (row: CompactWorkloadRow, key: Key): number | string => (key === "name" ? nameOf(row.person, "") : row[key]);

export function WorkloadCompactList({ rows, days }: { rows: CompactWorkloadRow[]; days: number }) {
  const [sort, setSort] = useState<{ key: Key; direction: SortDirection }>({ key: "name", direction: "asc" });
  if (rows.length === 0) return <PanelEmpty>Nobody in the workspace does work yet.</PanelEmpty>;
  const people = rows.filter((row) => row.person !== null);
  const unassigned = rows.filter((row) => row.person === null);
  const sorted = [...sortRows(people, (row) => valueOf(row, sort.key), sort.direction), ...unassigned];
  const idle = people.filter((row) => row.open === 0).length;
  const doneTitle = `Tasks completed in the last ${days} days`;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5 text-[13px] text-muted-foreground" data-workload-sort>
        <div role="group" aria-label="Sort the workload" className="flex items-center gap-1">
          <span className="mr-1">Sort</span>
          {SORTS.map(({ key, label }) => {
            const on = sort.key === key;
            const Icon = sort.direction === "asc" ? ArrowUp : ArrowDown;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => setSort((current) => nextSort(current, key, key === "name" ? "asc" : "desc"))}
                title={on ? `Sorted by ${label.toLowerCase()}; click to flip` : `Sort by ${label.toLowerCase()}`}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-md px-2 transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                  on && "bg-accent font-medium text-foreground",
                )}
              >
                {label}
                {on ? <Icon className="size-3 text-primary" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
        {idle > 0 ? (
          <span className="font-medium text-status-amber-fg" data-workload-idle-count>
            {idle} idle
          </span>
        ) : null}
      </div>
      <ul className="divide-y">
        {sorted.map((row) => {
          const isIdle = row.person !== null && row.open === 0;
          return (
            <li key={row.person?.id ?? "unassigned"} data-workload-row={row.person?.id ?? "unassigned"}>
              <Link href={row.href} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/60" title={row.titles.join("\n") || undefined}>
                {row.person === null ? (
                  <span className="size-6 shrink-0 rounded-full border border-dashed" aria-hidden />
                ) : (
                  <UserAvatar name={row.person.name} email={row.person.email} image={row.person.image} size="sm" />
                )}
                {/* On a phone the trouble goes under the name, so the name keeps its room beside the two counts. */}
                <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
                  <span className={cn("block truncate text-sm font-medium sm:min-w-0 sm:flex-1", row.person === null && "text-muted-foreground")}>{nameOf(row.person, "Unassigned")}</span>
                  {row.blocked + row.overdue > 0 ? (
                    <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs font-medium text-status-red-fg tabular-nums sm:mt-0 sm:shrink-0">
                      {row.blocked > 0 ? <span>{row.blocked} blocked</span> : null}
                      {row.overdue > 0 ? <span>{row.overdue} overdue</span> : null}
                    </span>
                  ) : null}
                </span>
                <span className={cn("w-16 shrink-0 text-right text-[13px] tabular-nums", row.completed === 0 ? "text-muted-foreground" : "text-foreground")} title={row.person === null ? undefined : doneTitle}>
                  {row.person === null ? null : `${row.completed} done`}
                </span>
                <span className="w-16 shrink-0 text-right text-[13px] tabular-nums">
                  {isIdle ? (
                    <span className="inline-flex items-center rounded-md bg-status-amber-bg px-1.5 py-0.5 text-[12px] font-medium text-status-amber-fg" title="Nothing open: no task is assigned to them" data-workload-idle>
                      Idle
                    </span>
                  ) : (
                    <span className={cn(row.open === 0 ? "text-muted-foreground" : "font-medium")}>{row.open} active</span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
