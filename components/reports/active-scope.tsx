import { cn } from "cn";
import { CsvLink } from "@/components/reports/report-controls";
import { TaskListContent } from "@/components/tasks/task-list-content";
import type { Viewer } from "@/lib/permissions";
import type { ReportRange } from "@/lib/reports/range";
import type { GroupedTaskPage, TaskListQuery } from "@/lib/tasks/list-model";
import { formatDay } from "@/lib/time";

function Tile({ label, value, note, problem = false }: { label: string; value: number; note: string; problem?: boolean }) {
  const tinted = problem && value > 0;
  return (
    <li data-scope-tile={label} data-value={value} className={cn("rounded-lg border p-4 break-inside-avoid", tinted ? "border-status-red-dot/30 bg-status-red-bg" : "bg-card")}>
      <div className={cn("text-[12px] font-medium", tinted ? "text-status-red-fg" : "text-muted-foreground")}>{label}</div>
      <div className={cn("mt-1 text-2xl font-bold tracking-tight", tinted && "text-status-red-fg")}>{value}</div>
      <div className="mt-0.5 text-[11px] text-muted-foreground">{note}</div>
    </li>
  );
}

export function ActiveScopeView({ data, query, viewer, range, returnTo }: {
  data: GroupedTaskPage; query: TaskListQuery; viewer: Viewer; range: ReportRange; returnTo: string;
}) {
  const since = formatDay(range.from, query.today);
  const totals = data.summary;
  return <>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <p className="max-w-3xl text-sm text-muted-foreground" data-scope-intro>Every open task, plus work closed since {since}. Open work stays here until it is closed.</p>
      <CsvLink range={range} table="scope" project={query.project} label="Active scope" />
    </div>
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="The scope in numbers" data-scope-summary>
      <Tile label="In scope" value={totals.total} note={`open, or closed since ${since}`} />
      <Tile label="Not completed" value={totals.notCompleted} note="open or closed without completion" />
      <Tile label="Overdue" value={totals.overdue} note="open, past their due date" problem />
      <Tile label="Blocked" value={totals.blocked} note="waiting for something" problem />
      <Tile label="Completed" value={totals.completed} note={`since ${since}`} />
      <Tile label="New this cycle" value={totals.added} note={`created since ${since}`} />
    </ul>
    <TaskListContent viewer={viewer} query={query} data={data} returnTo={returnTo} />
  </>;
}
