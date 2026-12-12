import { groupedTaskList } from "@/lib/dal/task-list";
import { parseFilters } from "@/lib/tasks/filters";
import type { TaskListQuery } from "@/lib/tasks/list-model";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { Clock } from "lucide-react";
import { GoalProgressList } from "@/components/dashboard/goal-progress";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/page-header";
import { ActiveScopeView } from "@/components/reports/active-scope";
import { ContributionsTable } from "@/components/reports/contributions-table";
import { DecisionsPanel } from "@/components/reports/decisions-panel";
import { HealthBoard } from "@/components/reports/health-board";
import { PrintButton } from "@/components/reports/print-button";
import { RangeChart } from "@/components/reports/range-chart";
import { ReportCutTabs } from "@/components/reports/report-cut-tabs";
import { CsvLink, ReportControls } from "@/components/reports/report-controls";
import { ReportTiles } from "@/components/reports/report-tiles";
import { ReportVerdict } from "@/components/reports/report-verdict";
import { BlockedList, DeliveredList, OpenList, StalledList } from "@/components/reports/task-facts";
import { canSeeReports, isStakeholder } from "@/lib/permissions";
import {closedStatusNames, statusDefFor} from "@/lib/statuses";
import { scopedProject } from "@/lib/project-scope-server";
import { catchUpRecurrences } from "@/lib/dal/recurrence";
import { buildReport } from "@/lib/reports/build";
import { defaultReportCut, parseReportCut, reportCutsFor } from "@/lib/reports/params";
import { datesForReport, decodeReportDates, reportDateBucket, reportDateCookie, resolveReportDates } from "@/lib/reports/date-memory";
import { addDays, dayKey, formatAbsolute, formatDay, weekdayName } from "@/lib/time";
import { requireViewerContext } from "@/lib/viewer";

// /reports: a date range, the navigation's project (or all of them) and the facts (docs/PLAN.md §8, 2026-11-01 and
// 2026-11-03 logs), in four views: Executive health (admins first: the verdict, the daily chart, what is waiting
// to be decided, the health board), Workload (leaders first), My work (members) and Active scope (everyone: what
// this report cycle was to work on, 2026-11-06 log).

export const metadata: Metadata = { title: "Reports" };

export default async function ReportsPage(props: PageProps<"/reports">) {
  const { viewer, org } = await requireViewerContext();
  if (!canSeeReports(viewer)) redirect("/home");
  await catchUpRecurrences(viewer);
  const now = new Date();
  const today = dayKey(now, viewer.timezone);
  const [searchParams, scope, jar] = await Promise.all([props.searchParams, scopedProject(viewer), cookies()]);
  const project = scope?.id ?? "";

  // Views: every role has the Active scope beside its own; otherwise a leader or admin may switch, a member only
  // gets their own work and a stakeholder the Executive view, the one made for them (docs/PLAN.md, 2026-11-04 and
  // 2026-11-06 logs). A view the role may not open falls back to its own.
  const cuts = reportCutsFor(viewer.orgRole);
  const cut = parseReportCut(searchParams, defaultReportCut(viewer.orgRole), cuts);
  // The Active scope is about one day (the day of the last report), not a span: the controls show a single Since.
  const since = cut === "scope";
  // Its daily read (2026-11-12 log): the address names a cadence and the Since day is worked out from today, so the
  // same link is right tomorrow. Every other address carries its dates.
  const dateCookies = { scope: reportDateCookie(viewer.userId, viewer.orgId, "scope"), activity: reportDateCookie(viewer.userId, viewer.orgId, "activity") };
  const savedDates = { scope: decodeReportDates(jar.get(dateCookies.scope)?.value, "scope"), activity: decodeReportDates(jar.get(dateCookies.activity)?.value, "activity") };
  const selection = resolveReportDates(searchParams, cut, today, savedDates[reportDateBucket(cut)]);
  const cadence = selection.kind === "cadence" ? selection.cadence : null;
  const range = datesForReport(selection, today);

  const scopeLabel = scope ? scope.name : "All projects";
  const stakeholder = isStakeholder(viewer);
  const csv = { range, project };
  const top = (
    <>
      <PageHeader
        title="Reports"
        description={`${org.name} · ${scopeLabel} · ${since ? `since ${cadence !== null ? `${weekdayName(range.from)}, ` : ""}${formatDay(range.from, today)}` : `${formatDay(range.from, today)} – ${formatDay(range.to, today)}`}`}
        action={<PrintButton />}
      />

      <div className="mb-6 grid gap-4">
        <ReportCutTabs current={cut} cuts={cuts} selection={selection} project={project} today={today} dateCookies={dateCookies} savedDates={savedDates} />
        <ReportControls key={`${cut}:${selection.kind}:${range.from}:${range.to}:${cadence ?? ""}`} range={range} today={today} cut={cut} project={project} since={since} cadence={cadence} customSelected={selection.kind === "custom"} />
      </div>
    </>
  );

  // ACTIVE SCOPE: what this cycle was to work on; its own rows, none of the other views' sections, no chart.
  if (cut === "scope") {
    const listQuery: TaskListQuery = { source: "scope", orgId: viewer.orgId, project, goal: "", filters: {}, sort: parseFilters(searchParams).sort, today, since: range.from };
    const data = await groupedTaskList(viewer, listQuery);
    const returnParams = new URLSearchParams({ cut: "scope", sort: listQuery.sort, from: range.from, to: range.to });
    if (cadence) { returnParams.delete("from"); returnParams.delete("to"); returnParams.set("cadence", cadence); }
    if (selection.kind === "custom") returnParams.set("custom", "1");
    return (
      <>
        {top}
        <div className="grid gap-6">
          <ActiveScopeView data={data} query={listQuery} viewer={viewer} range={range} returnTo={`/reports?${returnParams}`} />
          <p className="text-[13px] text-muted-foreground">
            Generated {formatAbsolute(now, viewer.timezone)} from {org.name}&apos;s task records{scope ? `, narrowed to ${scope.name}` : ""}. Open work is as of today, whatever
            the date; closed work is what was {closedStatusNames(viewer.statuses)} on or after the Since day. Pick a project in the navigation to narrow the scope.
          </p>
        </div>
      </>
    );
  }

  // Every view reads the same report, the project's live tasks (2026-11-24 log: local tasks and proposals are in none
  // of it); the My work view narrows what it lists and which blocks it draws to the viewer's own.
  const report = await buildReport(viewer, range, today, project);

  const goalNotes = Object.fromEntries(
    Object.entries(report.goalsDeliveredInRange).map(([goalId, n]) => [goalId, `${n} completed in this range`]),
  );

  // Member-specific subsets
  const isMine = (task: (typeof report.delivered)[number]) => task.assignees.some((p) => p.id === viewer.userId);

  const myDelivered = report.delivered.filter(isMine);
  const myOpen = report.open.filter(isMine);
  const myBlocked = report.blockedOverdue.filter((t) => isMine(t) && statusDefFor(viewer.catalogs, { projectId: t.project?.id, status: t.status }).kind === "blocked");
  // "Am I on schedule?": what is already late, and what falls due in the next week.
  const myOverdue = myOpen.filter((t) => t.dueDate !== null && t.dueDate < today);
  const weekEnd = addDays(today, 7);
  const myDueSoon = myOpen.filter((t) => t.dueDate !== null && t.dueDate >= today && t.dueDate <= weekEnd);
  const tile = (label: string, value: number, note: string, problem = false) => (
    <div className={problem && value > 0 ? "rounded-lg border border-status-red-dot/30 bg-status-red-bg p-4" : "rounded-lg border bg-card p-4"}>
      <div className={problem && value > 0 ? "text-[12px] font-medium text-status-red-fg" : "text-[12px] font-medium text-muted-foreground"}>{label}</div>
      <div className={problem && value > 0 ? "mt-1 text-2xl font-bold tracking-tight text-status-red-fg" : "mt-1 text-2xl font-bold tracking-tight"}>{value}</div>
      <div className="mt-0.5 text-[11px] text-muted-foreground">{note}</div>
    </div>
  );

  return (
    <>
      {top}

      <div className="grid gap-6">
        {/* MEMBER CUT: Scoped to my work */}
        {cut === "member" ? (
          <>
            {/* Negative first: am I late, am I stuck, what is coming, what did I finish. */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {tile("Overdue", myOverdue.length, "past their due date", true)}
              {tile("Blocked", myBlocked.length, "waiting on someone or something", true)}
              {tile("Due in 7 days", myDueSoon.length, "coming up")}
              {tile("Delivered", myDelivered.length, "in selected range")}
            </div>

            <RangeChart timeline={report.timeline} today={today} showMyWork title="Activity widget" description="One block for each task assigned to you. The activity line and the pace are the whole project's, not only yours." pace={report.pace} project={project} />

            <Panel title="My delivered" count={myDelivered.length}>
              <DeliveredList tasks={myDelivered} today={today} />
            </Panel>
            <Panel title="My open commitments" count={myOpen.length}>
              <OpenList catalogs={viewer.catalogs} tasks={myOpen} today={today} />
            </Panel>
            {myBlocked.length > 0 ? (
              <Panel title="My blocked tasks" count={myBlocked.length}>
                <BlockedList catalogs={viewer.catalogs} tasks={myBlocked} today={today} />
              </Panel>
            ) : null}
          </>
        ) : null}

        {/* LEADER CUT: the tiles, the chart, then who's outstanding, workload, blocked duration */}
        {cut === "leader" ? (
          <>
            <ReportTiles summary={report.summary} project={project} catalogs={viewer.catalogs} />

            <RangeChart timeline={report.timeline} today={today} title="Activity widget" description="One block for each task: closed work on the day it closed, open work on its due date, overdue and undated work on today." pace={report.pace} project={project} />

            {report.blockedDuration.currentlyBlocked > 0 ? (
              <div className="flex items-center gap-3 rounded-lg border border-status-amber-dot/30 bg-status-amber-bg p-4">
                <Clock className="size-5 shrink-0 text-status-amber-fg" aria-hidden />
                <div className="text-sm text-status-amber-fg">
                  <span className="font-semibold">Blocked work duration:</span> tasks currently blocked have sat stuck for an average of{" "}
                  <strong>{report.blockedDuration.averageDays} days</strong> (max {report.blockedDuration.maxDays} days).
                </div>
              </div>
            ) : null}

            <Panel title="Blocked and overdue" count={report.blockedOverdue.length}>
              <BlockedList catalogs={viewer.catalogs} tasks={report.blockedOverdue} today={today} />
            </Panel>
            <div id="stalled" className="min-w-0 scroll-mt-20">
              <Panel title="Stalled" count={report.stalled.length}>
                <StalledList catalogs={viewer.catalogs} tasks={report.stalled} today={today} />
              </Panel>
            </div>
            <div id="people" className="min-w-0 scroll-mt-20">
              <Panel title="People" aside={<CsvLink {...csv} table="contributions" label="People" />}>
                <ContributionsTable rows={report.contributions} />
              </Panel>
            </div>
            <Panel title="Open commitments" count={report.open.length} aside={<CsvLink {...csv} table="open" label="Open commitments" />}>
              <OpenList catalogs={viewer.catalogs} tasks={report.open} today={today} />
            </Panel>
            <Panel title="Delivered" count={report.delivered.length} aside={<CsvLink {...csv} table="delivered" label="Delivered" />}>
              <DeliveredList tasks={report.delivered} today={today} />
            </Panel>
            <Panel title="Goals" count={report.goals.length}>
              <GoalProgressList goals={report.goals} today={today} notes={goalNotes} empty="No active goals." />
            </Panel>
          </>
        ) : null}

        {/* EXEC CUT: the verdict, the chart, then what is waiting on a decision and the health board */}
        {cut === "exec" ? (
          <>
            <ReportVerdict summary={report.summary} project={project} catalogs={viewer.catalogs} />
            <RangeChart timeline={report.timeline} today={today} title="Activity widget" description="One block for each task: closed work on the day it closed, open work on its due date, overdue and undated work on today." pace={report.pace} project={project} />
            <DecisionsPanel decisions={report.decisions} now={now} today={today} timeZone={viewer.timezone} />
            <HealthBoard data={report.healthBoard} today={today} />
            <div id="stalled" className="min-w-0 scroll-mt-20">
              <Panel title="Stalled" count={report.stalled.length}>
                <StalledList catalogs={viewer.catalogs} tasks={report.stalled} today={today} />
              </Panel>
            </div>
            {stakeholder ? null : (
              <div id="people" className="min-w-0 scroll-mt-20">
                <Panel title="People" aside={<CsvLink {...csv} table="contributions" label="People" />}>
                  <ContributionsTable rows={report.contributions} />
                </Panel>
              </div>
            )}
          </>
        ) : null}

        <p className="text-[13px] text-muted-foreground">
          Generated {formatAbsolute(now, viewer.timezone)} from {org.name}&apos;s task records{scope ? `, narrowed to ${scope.name}` : ""}. Blocked, overdue and decisions waiting are as of
          today; the chart looks two weeks ahead; everything else falls inside the range. Pick a project in the navigation to narrow every section.
        </p>
      </div>
    </>
  );
}
