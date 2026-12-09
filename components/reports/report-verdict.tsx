import { cn } from "cn";
import { CheckCircle2, OctagonAlert } from "lucide-react";
import Link from "next/link";
import type { ReportSummary } from "@/lib/reports/build";
import type { ReportProject } from "@/lib/reports/params";
import { keyOfKind, labelOfKind, type StatusCatalogs } from "@/lib/statuses";
import { tasksHref } from "@/lib/tasks/filters";

// The first thing the Executive view says (docs/PLAN.md, 2026-11-01 log): is anything wrong, and how much. One
// sentence, then five counts, each a link to the rows behind it. Problem counts are tinted only above zero, with the
// status tokens; a report with nothing wrong says so in green and stops shouting.

type Tile = { label: string; value: number; href: string; tone: "problem" | "waiting" | "plain" };

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "3 things need attention: 1 delayed or at risk, 2 blocked." or "Nothing needs intervention right now." */
function verdictSentence(summary: ReportSummary): { ok: boolean; text: string } {
  // Everything that can throw the work off is counted here; "All clear" is only said when every one of these is zero.
  const parts: string[] = [];
  if (summary.problems > 0) parts.push(`${summary.problems} ${summary.problems === 1 ? "goal or project" : "goals or projects"} off track`);
  if (summary.behindPace) parts.push("behind pace overall");
  if (summary.blocked > 0) parts.push(`${summary.blocked} blocked`);
  if (summary.overdue > 0) parts.push(`${summary.overdue} overdue`);
  if (summary.stalled > 0) parts.push(`${summary.stalled} stalled`);
  if (summary.decisions > 0) parts.push(`${plural(summary.decisions, "decision")} waiting`);
  if (parts.length === 0) return { ok: true, text: "All clear. Nothing is off track, late, blocked, stalled or waiting on a decision." };
  const total = summary.problems + (summary.behindPace ? 1 : 0) + summary.blocked + summary.overdue + summary.stalled + summary.decisions;
  return { ok: false, text: `${plural(total, "thing")} need${total === 1 ? "s" : ""} attention: ${parts.join(", ")}.` };
}

/** The one line the page leads with, then the counts behind it. "Am I cool, or should I be doing something?" */
export function ReportVerdict({
  summary,
  project,
  catalogs,
  anchorBase = "",
  compact = false,
}: {
  summary: ReportSummary;
  project: ReportProject;
  catalogs: StatusCatalogs;
  /** Where "#health" and "#stalled" live when the strip is shown away from the report ("/reports"). */
  anchorBase?: string;
  /** Home: the sentence at body size and the counts on the card colour, a coloured dot and number marking a problem. */
  compact?: boolean;
}) {
  const verdict = verdictSentence(summary);
  const tiles: Tile[] = [
    { label: "Off track", value: summary.problems, href: `${anchorBase}#health`, tone: "problem" },
    { label: `${labelOfKind(catalogs.default, "blocked")} now`, value: summary.blocked, href: tasksHref({ status: [keyOfKind(catalogs.default, "blocked") ?? "blocked"], project }), tone: "problem" },
    { label: "Overdue now", value: summary.overdue, href: tasksHref({ due: "overdue", project }), tone: "problem" },
    { label: "Stalled", value: summary.stalled, href: `${anchorBase}#stalled`, tone: "problem" },
    { label: "Decisions waiting", value: summary.decisions, href: "#decisions", tone: "waiting" },
    { label: "Delivered in range", value: summary.delivered, href: tasksHref({ status: [keyOfKind(catalogs.default, "completed") ?? "completed"], sort: "updated", project }), tone: "plain" },
  ];
  return (
    <section aria-label="At a glance" className="grid gap-3">
      <p
        role="status"
        className={cn(
          "flex items-center gap-3 rounded-lg border font-semibold",
          compact ? "px-4 py-3 text-base" : "px-5 py-4 text-lg md:text-xl",
          verdict.ok ? "border-status-green-dot/30 bg-status-green-bg text-status-green-fg" : "border-status-red-dot/30 bg-status-red-bg text-status-red-fg",
        )}
      >
        {verdict.ok ? <CheckCircle2 className={cn("shrink-0", compact ? "size-5" : "size-6")} aria-hidden /> : <OctagonAlert className={cn("shrink-0", compact ? "size-5" : "size-6")} aria-hidden />}
        {verdict.text}
      </p>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="The report in numbers">
        {tiles.map(({ label, value, href, tone }) => {
          const tinted = value > 0 && tone !== "plain";
          const problem = tinted && tone === "problem";
          const waiting = tinted && tone === "waiting";
          const filled = tinted && !compact;
          return (
            <li key={label}>
              <Link
                href={href}
                className={cn(
                  "block rounded-lg border transition-colors break-inside-avoid",
                  compact ? "px-4 py-2.5" : "px-4 py-3",
                  filled && problem && "border-status-red-dot/30 bg-status-red-bg hover:bg-status-red-bg/70",
                  filled && waiting && "border-status-amber-dot/30 bg-status-amber-bg hover:bg-status-amber-bg/70",
                  !filled && "bg-card hover:bg-accent/60",
                )}
              >
                <p className={cn("flex items-center gap-1.5 truncate text-[13px]", filled && problem ? "text-status-red-fg" : filled && waiting ? "text-status-amber-fg" : "text-muted-foreground")}>
                  {tinted && compact ? <span className={cn("size-1.5 shrink-0 rounded-full", problem ? "bg-status-red-dot" : "bg-status-amber-dot")} aria-hidden /> : null}
                  {label}
                </p>
                <p className={cn("mt-1 font-semibold", compact ? "text-xl" : "text-2xl", problem && "text-status-red-fg", waiting && "text-status-amber-fg")}>{value}</p>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
