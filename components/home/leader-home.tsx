import { ApprovalStaging } from "@/components/tasks/approval-staging";
import { TaggedCommentList } from "@/components/tasks/tagged-comments";
import { TaskList } from "@/components/tasks/task-list";
import { ActivityTypeFilter } from "@/components/activity/activity-type-filter";
import { OverviewActivity } from "@/components/activity/overview-activity";
import type { ActivityType } from "@/lib/activity/types";
import { CountTiles } from "@/components/dashboard/count-tiles";
import { GoalProgressList } from "@/components/dashboard/goal-progress";
import { PanelEmpty } from "@/components/dashboard/panel";
import { WorkloadCompact } from "@/components/dashboard/workload";
import type { FeedEntry, GoalProgress } from "@/lib/dal/dashboard";
import type { ProposalListItem } from "@/lib/dal/approvals";
import type { ApprovalStagingTask } from "@/lib/dal/tasks";
import type { StatusCatalogs } from "@/lib/statuses";
import { tasksHref } from "@/lib/tasks/filters";
import type { TaggedComment, TaskCounts, TaskListItem, WorkloadRow } from "@/lib/tasks/types";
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
/** The Mentions tab shows the latest few; the rest are on My Work's "Tagged in comments". */
const MENTION_ROWS = 4;

export type LeaderHomeData = {
  /** Proposals waiting for this person's signature (the banner is in Home's notice stack, components/home/home-view.tsx). */
  proposals: number;
  counts: TaskCounts;
  attention: TaskListItem[];
  workload: WorkloadRow[];
  /** Recent Activity's preview, through the person's activity filter (2026-12-06). */
  feed: { preview: FeedEntry[] };
  activityTypes: ActivityType[];
  staging: ApprovalStagingTask[];
  /** Tasks submitted for sign-off and still waiting (2026-12-06: they belong in Waiting for approval too). */
  pending: ProposalListItem[];
  /** Open comments that tag this person, newest first (lib/dal/tasks.ts myWorkMentions). */
  mentions: TaggedComment[];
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
      <ApprovalStaging tasks={data.staging} proposals={data.pending} />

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
              aside: <ActivityTypeFilter value={data.activityTypes} />,
              content: <OverviewActivity preview={data.feed.preview} types={data.activityTypes} glide={false} now={now} timeZone={timeZone} empty="Nothing of the kinds picked has happened yet." />,
            },
            {
              // Open comments that tag this person (2026-12-05): the latest few, the rest on My Work.
              value: "mentions",
              label: "Mentions",
              count: data.mentions.length,
              link: { href: "/my-work", label: "All on My Work" },
              content:
                data.mentions.length === 0 ? (
                  <PanelEmpty>Nobody has tagged you in an open comment.</PanelEmpty>
                ) : (
                  <TaggedCommentList items={data.mentions.slice(0, MENTION_ROWS)} today={today} timeZone={timeZone} catalogs={catalogs} seeMore />
                ),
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
