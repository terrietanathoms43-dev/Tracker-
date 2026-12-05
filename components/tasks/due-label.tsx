import { cn } from "cn";
import { formatDay, formatDue } from "@/lib/time";
import type { TaskStatusDef } from "@/lib/statuses";

// A due date in words, red only while an open task is overdue. A closed task (completed, rejected,
// cancelled, merged: `isClosedStatus`) is never overdue: its date reads as a plain day.

/**
 * "Tomorrow", "3 days overdue" (red, in words), "Oct 20". `today` comes from the server so both sides agree. `pill`
 * draws it as a small tinted pill (the board's cards): red-tinted while overdue, grey otherwise.
 */
export function DueLabel({ due, today, status, pill = false, className }: { due: string | null; today: string; status: TaskStatusDef; pill?: boolean; className?: string }) {
  if (!due) return null;
  const { text, overdue } = formatDue(due, today);
  const late = overdue && !status.closed;
  return (
    <span
      className={cn(
        "whitespace-nowrap tabular-nums",
        pill ? "inline-flex h-[22px] items-center rounded-md px-1.5 text-[12px]" : "text-[13px]",
        late ? "font-medium text-status-red-fg" : "text-muted-foreground",
        pill && (late ? "bg-status-red-bg" : "bg-muted"),
        className,
      )}
    >
      {status.closed ? formatDay(due, today) : text}
    </span>
  );
}
