import { GoalsPastTargetBanner } from "@/components/goals/goal-alerts";
import { InviteBanner } from "@/components/home/invite-banner";
import { LeaderHome, type LeaderHomeData } from "@/components/home/leader-home";
import { MemberHome } from "@/components/home/member-home";
import { ProposalsBanner } from "@/components/home/pending-banner";
import { StakeholderHome } from "@/components/home/stakeholder-home";
import { TabContentMotion, TabHeaderMotion } from "@/components/home/tab-motion";
import { ViewTabs } from "@/components/home/view-tabs";
import { PageHeader } from "@/components/page-header";
import { ORG_ROLE_LABELS } from "@/lib/constants";
import { countProposalsWaitingFor, listProposals, pendingProposals } from "@/lib/dal/approvals";
import { readActivityTypes } from "@/lib/activity/server";
import { activeGoalProgress, overviewFeed } from "@/lib/dal/dashboard";
import { goalsPastTarget } from "@/lib/dal/goals";
import { getSetupState } from "@/lib/dal/orgs";
import { attentionTasks, approvalStagingTasks, localTasksFor, myWorkMentions, myWorkTasks, taskCounts, workload } from "@/lib/dal/tasks";
import type { ActivityType } from "@/lib/activity/types";
import type { HomeTabConfig } from "@/lib/home-tabs";
import type { Membership } from "@/lib/dal/orgs";
import { canCompleteGoal, isAdmin, isLeader, isStakeholder, type Viewer } from "@/lib/permissions";
import type { ScopedProject } from "@/lib/project-scope-server";
import { DEFAULT_PERIOD, periodStart } from "@/lib/dashboard/period";
import { buildReport } from "@/lib/reports/build";
import { parseReportRange } from "@/lib/reports/params";
import { dayKey, greetingFor } from "@/lib/time";
import type { SessionUser } from "@/lib/viewer";

// The Home tab of /home: the role-aware overview this screen always was — members see their next steps,
// leaders and admins see the team's health above them, stakeholders see their proposals and the goals they sign
// off. Everything is narrowed to the navigation's project when one is chosen.

const GOALS_SHOWN = 3;
const MEMBER_FEED_ROWS = 6;
const LEADER_FEED_ROWS = 8;

/** The reads only leaders and admins need, so a member's Home never runs them. Counts cover the last 30 days. */
async function loadLeaderData(viewer: Viewer, now: Date, today: string, project: string, types: ActivityType[]): Promise<LeaderHomeData> {
  const [proposals, counts, attention, rows, feed, staging, pending, mentions] = await Promise.all([
    countProposalsWaitingFor(viewer, project),
    taskCounts(viewer, { today, since: periodStart(now, DEFAULT_PERIOD), project }),
    attentionTasks(viewer, today, 50, project),
    workload(viewer, project, periodStart(now, DEFAULT_PERIOD)),
    overviewFeed(viewer, LEADER_FEED_ROWS, project, types),
    approvalStagingTasks(viewer, project),
    pendingProposals(viewer, project),
    myWorkMentions(viewer, project),
  ]);
  return { proposals, counts, attention, workload: rows, feed, activityTypes: types, staging, pending, mentions };
}

/** "What needs me right now?", answered for the viewer's role. */
export async function HomeView({ viewer, user, org, tabsConfig, scope }: { viewer: Viewer; user: SessionUser; org: Membership; tabsConfig: HomeTabConfig; scope: ScopedProject | null }) {
  const now = new Date();
  const today = dayKey(now, viewer.timezone);
  const firstName = (user.name ?? "").split(" ")[0] || null;
  const title = `${greetingFor(viewer.timezone, now)}${firstName ? `, ${firstName}` : ""}`;
  const timeZone = viewer.timezone;
  const project = scope?.id ?? "";
  const description = `${org.name} · ${ORG_ROLE_LABELS[viewer.orgRole]}${scope ? ` · ${scope.name}` : ""}`;

  if (isStakeholder(viewer)) {
    const [proposals, lateGoals, report, goals] = await Promise.all([
      listProposals(viewer, { project }),
      goalsPastTarget(viewer, today, project),
      buildReport(viewer, parseReportRange({}, today), today, project),
      activeGoalProgress(viewer, GOALS_SHOWN + 2, project),
    ]);
    return <StakeholderHome title={title} description={description} proposals={proposals} lateGoals={lateGoals} summary={report.summary} goals={goals} now={now} today={today} timeZone={timeZone} scope={scope} catalogs={viewer.catalogs} />;
  }

  const leader = isLeader(viewer);
  const activityTypes = await readActivityTypes();
  const [resume, local, goals, lateGoals, leaderData, memberFeed, setup, memberStaging, memberPending] = await Promise.all([
    myWorkTasks(viewer, project),
    localTasksFor(viewer, project),
    activeGoalProgress(viewer, GOALS_SHOWN, project),
    goalsPastTarget(viewer, today, project),
    leader ? loadLeaderData(viewer, now, today, project, activityTypes) : null,
    leader ? { preview: [] } : overviewFeed(viewer, MEMBER_FEED_ROWS, project, activityTypes),
    isAdmin(viewer) ? getSetupState(viewer) : null,
    // A member sees what waits for approval too (2026-12-06), with the buttons only where they may sign.
    leader ? [] : approvalStagingTasks(viewer, project),
    leader ? [] : pendingProposals(viewer, project),
  ]);
  // An admin with nobody else in the workspace has no team to track yet: inviting people is the next step.
  const alone = setup !== null && setup.otherMembers === 0;

  return (
    <>
      {/* The greeting is Overview's alone: switching to another tab pushes it up off the top (tab-motion.tsx). */}
      <TabHeaderMotion>
        <PageHeader title={title} description={description} />
      </TabHeaderMotion>
      <ViewTabs active="home" config={tabsConfig} />
      <TabContentMotion tab="home">
        {/* The notices, slim and stacked tight, so they read as one strip above the page rather than three blocks. */}
        {alone || lateGoals.length > 0 || (leaderData?.proposals ?? 0) > 0 ? (
          <div className="mb-5 grid gap-2">
            {alone ? <InviteBanner /> : null}
            {lateGoals.length > 0 ? <GoalsPastTargetBanner goals={lateGoals} today={today} canComplete={canCompleteGoal(viewer)} compact /> : null}
            {leaderData && leaderData.proposals > 0 ? <ProposalsBanner count={leaderData.proposals} /> : null}
          </div>
        ) : null}
        {leaderData ? (
          <LeaderHome data={leaderData} days={DEFAULT_PERIOD} resume={resume} local={local} goals={goals} today={today} now={now} timeZone={timeZone} catalogs={viewer.catalogs} />
        ) : (
          <MemberHome resume={resume} local={local} goals={goals} feed={memberFeed} activityTypes={activityTypes} staging={memberStaging} pending={memberPending} today={today} now={now} timeZone={timeZone} />
        )}
      </TabContentMotion>
    </>
  );
}
