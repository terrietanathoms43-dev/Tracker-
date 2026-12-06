import { ApprovalStaging } from "@/components/tasks/approval-staging";
import { TaskList } from "@/components/tasks/task-list";
import { ActivityFeed } from "@/components/dashboard/activity-feed";
import { CountTiles } from "@/components/dashboard/count-tiles";
import { GoalProgressList } from "@/components/dashboard/goal-progress";
import { PanelEmpty } from "@/components/dashboard/panel";
import { WorkloadCompact } from "@/components/dashboard/workload";
import type { FeedEntry, GoalProgress } from "@/lib/dal/dashboard";
import type { ApprovalStagingTask } from "@/lib/dal/tasks";
import type { StatusCatalogs } from "@/lib/statuses";
import { tasksHref } from "@/lib/tasks/filters";
import type { TaskCounts, TaskListItem, WorkloadRow } from "@/lib/tasks/types";
import { PanelTabs } from "./panel-tabs";
import { DividedStack } from "./divided-stack";
import { LocalPanel } from "./local-panel";
import { ResumePanel } from "./resume-panel";

// A leader's or admin's Home (apex-ux flow B): proposals waiting on them, the counts, the approvals, then one panel
// with Needs Attention and Recent Activity as tabs and one with Workload and Goals (components/home/panel-tabs.tsx;
// the second always keeps Workload's height), and the person's own work last (their local tasks while
// they have any, then Resume Working). Task rows need the full width, so every task list spans the page.

/** How many attention rows Home shows; the task list has the rest. */
const ATTENTION_ROWS = 8;

export type LeaderHomeData = {
  /** Proposals waiting for this person's signature (the banner is in Home's notice stack, components/home/home-view.tsx). */
  proposals: number;
  counts: TaskCounts;
  attention: TaskListItem[];
  workload: WorkloadRow[];
  feed: FeedEntry[];
  staging: ApprovalStagingTask[];
};

export function LeaderHome({
  data,
  days,
  resume,
  local,
  goals,
  today,
  now,
  timeZone,
  catalogs,
}: {
  data: LeaderHomeData;
  days: number;
  resume: TaskListItem[];
  /** The viewer's own local tasks, newest first. */
  local: TaskListItem[];
  goals: GoalProgress[];
  today: string;
  now: Date;
  timeZone: string;
  catalogs: StatusCatalogs;
}) {
  return (
    <div className="grid gap-5">
      <CountTiles counts={data.counts} days={days} statuses={catalogs.default} quiet />

      {/* Supervisor Approval Staging Area: Eliminates hallucination before sign-off */}
      <ApprovalStaging tasks={data.staging} />

      {/* Dividers start after Needs Attention: the counts and the approvals above keep plain spacing. */}
      <DividedStack>
        <PanelTabs
          label="Needs Attention and Recent Activity"
          tabs={[
            {
              value: "attention",
              label: "Needs Attention",
              count: data.attention.length,
              highlight: true,
              link: { href: tasksHref({}), label: "All open tasks" },
              content:
                data.attention.length === 0 ? (
                  <PanelEmpty>Nothing is overdue, blocked, waiting on approval, unassigned or due soon.</PanelEmpty>
                ) : (
                  <TaskList page={{ items: data.attention.slice(0, ATTENTION_ROWS), nextCursor: null }} today={today} showReason />
                ),
            },
            {
              value: "activity",
              label: "Recent Activity",
              content: <ActivityFeed items={data.feed} now={now} timeZone={timeZone} empty="No decisions or blockers yet. Completions, blockers, approvals and request decisions show up here." />,
            },
          ]}
        />

        {/* Workload and Goals share one panel too; it always keeps Workload's height, and a longer goal list scrolls inside it. */}
        <PanelTabs
          label="Workload and Goals"
          heightFrom="workload"
          tabs={[
            { value: "workload", label: "Workload", link: { href: "/members", label: "Members" }, content: <WorkloadCompact rows={data.workload} /> },
            {
              value: "goals",
              label: "Goals",
              link: { href: "/goals", label: "All goals" },
              content: <GoalProgressList goals={goals} today={today} empty="No active goals yet. Goals and the work under them show up here." />,
            },
          ]}
        />

        {local.length > 0 ? <LocalPanel tasks={local} today={today} /> : null}
        <ResumePanel tasks={resume} today={today} />
      </DividedStack>
    </div>
  );
}
