import { ActivityFeed } from "@/components/dashboard/activity-feed";
import { GoalProgressList } from "@/components/dashboard/goal-progress";
import { Panel } from "@/components/dashboard/panel";
import type { FeedEntry, GoalProgress } from "@/lib/dal/dashboard";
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
  today,
  now,
  timeZone,
}: {
  resume: TaskListItem[];
  /** The viewer's local tasks, newest first. */
  local: TaskListItem[];
  goals: GoalProgress[];
  feed: FeedEntry[];
  today: string;
  now: Date;
  timeZone: string;
}) {
  return (
    <DividedStack>
      {local.length > 0 ? <LocalPanel tasks={local} today={today} /> : null}
      <ResumePanel tasks={resume} today={today} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel title="Goals" href="/goals" hrefLabel="All goals">
          <GoalProgressList goals={goals} today={today} empty="No active goals yet. Goals and the work under them show up here." />
        </Panel>
        <Panel title="Recent Activity">
          <ActivityFeed items={feed} now={now} timeZone={timeZone} empty="Nothing important has happened yet. Completions, blockers and decisions show up here." />
        </Panel>
      </div>
    </DividedStack>
  );
}
