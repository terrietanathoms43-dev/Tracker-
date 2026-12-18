import { cn } from "cn";
import { createElement, type ReactNode } from "react";
import { iconFor, TONE_CLASSES, type TaskStatusDef } from "@/lib/statuses";

// Every status rendering reads the workspace's resolved def (icon, tone, label) — lib/statuses.ts.

/** The status icon alone, for dense list rows (labelled for screen readers). */
export function StatusIcon({ status, className }: { status: TaskStatusDef; className?: string }) {
  return createElement(iconFor(status.icon), { className: cn("size-4 shrink-0", TONE_CLASSES[status.tone].dot, className), "aria-label": status.label, role: "img" });
}

export function StatusBadge({ status, className, size = "sm", trailing }: { status: TaskStatusDef; className?: string; size?: "sm" | "lg"; trailing?: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md font-medium whitespace-nowrap",
        // `lg`: the task page's key controls (2026-12-15), the height of the title row's buttons and 14px text.
        size === "lg" ? "h-9 max-w-full min-w-0 gap-2 px-3 text-[14px]" : "h-6 gap-1.5 px-2 text-[13px]",
        TONE_CLASSES[status.tone].badge,
        className,
      )}
    >
      {createElement(iconFor(status.icon), { className: size === "lg" ? "size-4 shrink-0" : "size-3.5", "aria-hidden": true })}
      {size === "lg" ? <span className="min-w-0 truncate" title={status.label}>{status.label}</span> : status.label}
      {trailing}
    </span>
  );
}
