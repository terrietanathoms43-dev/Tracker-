"use client";

import { cn } from "cn";
import { ChartColumn, CircleUser, HeartPulse, Target, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { REPORT_CUT_LABELS, type ReportCut, type ReportProject } from "@/lib/reports/params";
import { decodeReportDates, encodeReportDates, reportDateBucket, reportDateHref, selectionForTab, type ReportDateBucket, type ReportDateSelection } from "@/lib/reports/date-memory";

// The report's views, the ones this viewer may open (lib/reports/params.ts `reportCutsFor`). The active one wears
// the brand colour, exactly like the active date preset beside it, so a glance says which view is open in either
// theme. Switching keeps the project; Active scope and the activity-bearing cuts remember separate dates. One
// view alone needs no tabs. Since 2026-12-05 each is a rounded pill with an icon, filled blue when open.

const CUT_ICONS: Record<ReportCut, LucideIcon> = { exec: HeartPulse, leader: ChartColumn, member: CircleUser, scope: Target };

function readCookie(name: string): string | undefined {
  try { return document.cookie.split("; ").find((part) => part.startsWith(name + "="))?.slice(name.length + 1); }
  catch { return undefined; }
}
function writeCookie(name: string, selection: ReportDateSelection) {
  try { document.cookie = name + "=" + encodeReportDates(selection) + "; Path=/reports; Max-Age=31536000; SameSite=Lax" + (window.location.protocol === "https:" ? "; Secure" : ""); }
  catch { /* The explicit URL remains usable when browser storage is unavailable. */ }
}
export function ReportCutTabs({
  current, cuts, selection, project, today, dateCookies, savedDates,
}: {
  current: ReportCut;
  cuts: readonly ReportCut[];
  selection: ReportDateSelection;
  project: ReportProject;
  today: string;
  dateCookies: Record<ReportDateBucket, string>;
  savedDates: Record<ReportDateBucket, ReportDateSelection | null>;
}) {
  const router = useRouter();
  const currentCookie = dateCookies[reportDateBucket(current)];
  // Save only committed selections, not an unapplied Custom form.
  useEffect(() => { writeCookie(currentCookie, selection); }, [currentCookie, selection]);
  if (cuts.length < 2) return null;
  return (
    <nav aria-label="Report view" className="flex flex-wrap gap-2" data-print-hide>
      {cuts.map((cut) => {
        const on = cut === current;
        const Icon = CUT_ICONS[cut];
        return (
          <Link
            key={cut}
            href={reportDateHref(cut, project, selectionForTab(current, cut, selection, savedDates[reportDateBucket(cut)]), today)}
            prefetch={false}
            onNavigate={(event) => {
              // Read the destination preference at click time, not from a potentially stale prefetched page.
              writeCookie(currentCookie, selection);
              const bucket = reportDateBucket(cut);
              const saved = decodeReportDates(readCookie(dateCookies[bucket]), bucket) ?? savedDates[bucket];
              event.preventDefault();
              router.push(reportDateHref(cut, project, selectionForTab(current, cut, selection, saved), today), { scroll: false });
            }}
            scroll={false}
            aria-current={on ? "page" : undefined}
            className={cn(
              "inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on ? "border-primary bg-primary text-primary-foreground shadow-sm" : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            {REPORT_CUT_LABELS[cut]}
          </Link>
        );
      })}
    </nav>
  );
}
