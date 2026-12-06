import { ActivityTypeFilter } from "@/components/activity/activity-type-filter";
import { OverviewActivity } from "@/components/activity/overview-activity";
import type { ActivityType } from "@/lib/activity/types";
import { GoalProgressList } from "@/components/dashboard/goal-progress";
import { Panel } from "@/components/dashboard/panel";
import { ApprovalStaging } from "@/components/tasks/approval-staging";
import type { ProposalListItem } from "@/lib/dal/approvals";
import type { FeedEntry, GoalProgress } from "@/lib/dal/dashboard";
import type { ApprovalStagingTask } from "@/lib/dal/tasks";
import type { TaskListItem } from "@/lib/tasks/types";
import { DividedStack } from "./divided-stack";
import { LocalPanel } from "./local-panel";
import { ResumePanel } from "./resume-panel";

// A member's Home (apex-ux flow A): their local tasks (while there are any), where they stopped, the goals the work
// adds up to, and what changed lately. Their own work spans the page (task rows need the width); the goals and the
// feed sit side by side below it from lg up, stacking on a phone.

export function MemberHome({
  resume,
  local,
  goals,
  feed,
  activityTypes,
  staging,
  pending,
  today,
  now,
  timeZone,
}: {
  resume: TaskListItem[];
  /** The viewer's local tasks, newest first. */
  local: TaskListItem[];
  goals: GoalProgress[];
  feed: { preview: FeedEntry[] };
  activityTypes: ActivityType[];
  /** What waits for approval in scope: shown while there is any (2026-12-06). */
  staging: ApprovalStagingTask[];
  pending: ProposalListItem[];
  today: string;
  now: Date;
  timeZone: string;
}) {
  return (
    <DividedStack>
      {local.length > 0 ? <LocalPanel tasks={local} today={today} /> : null}
      {staging.length + pending.length > 0 ? <ApprovalStaging tasks={staging} proposals={pending} /> : null}
      <ResumePanel tasks={resume} today={today} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel title="Goals" href="/goals" hrefLabel="All goals">
          <GoalProgressList goals={goals} today={today} empty="No active goals yet. Goals and the work under them show up here." />
        </Panel>
        <Panel title="Recent Activity" aside={<ActivityTypeFilter value={activityTypes} />}>
          <OverviewActivity preview={feed.preview} types={activityTypes} now={now} timeZone={timeZone} empty="Nothing of the kinds picked has happened yet." />
        </Panel>
      </div>
    </DividedStack>
  );
}
