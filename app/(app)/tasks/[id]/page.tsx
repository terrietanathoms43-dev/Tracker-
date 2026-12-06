import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { GroupSection } from "@/components/tasks/detail/group-section";
import { SubTasksSection } from "@/components/tasks/detail/sub-tasks-section";
import { TaskDrafts } from "@/components/tasks/detail/task-drafts";
import { TaskHeader } from "@/components/tasks/detail/task-header";
import { TaskHistory } from "@/components/tasks/detail/task-history";
import { TaskOverview } from "@/components/tasks/detail/task-overview";
import { UpstreamCard } from "@/components/tasks/detail/upstream-card";
import { CurrentTask } from "@/components/tasks/task-actions";
import { db } from "@/db";
import { chainForPlacement } from "@/lib/approvals/chain";
import { canDecideProposal, describeStepPeople } from "@/lib/approvals/policy";
import { draftsForTask } from "@/lib/dal/drafts";
import { pendingDueChangeForTask } from "@/lib/dal/due-changes";
import { listHistory } from "@/lib/dal/history";
import { pinnedProjectIds } from "@/lib/dal/projects";
import { activePlanning, getTask, listLinks, taskPeople, tasksForGroup, tasksForParent } from "@/lib/dal/tasks";
import { limitOf } from "@/lib/limits";
import { canApproveTask, canEditTask, canGroupTask, canManagePlanning, canReadTask, canRejectTask, canUpdateProgress, isAdmin, isWorker } from "@/lib/permissions";
import { describeRecurrence } from "@/lib/recurrence";
import { statusDef } from "@/lib/statuses";
import { defaultApproverFor } from "@/lib/tasks/approver";
import { codeRedFrozen } from "@/lib/tasks/code-red";
import { closerLabel } from "@/lib/tasks/closer";
import { HISTORY_FILTER_COOKIE, parseHistoryFilter } from "@/lib/tasks/history-filter";
import { nameOf } from "@/lib/tasks/people";
import type { TaskAbilities, UpdateContext } from "@/lib/tasks/types";
import { dayKey, formatRelative } from "@/lib/time";
import { requireViewer } from "@/lib/viewer";

// /tasks/[id]: one task.

export const metadata: Metadata = { title: "Task" };

/**
 * "What is this, what happened, what happens next, who must act?" (docs/BRIEF.md §5), answered top down
 * (2026-11-30 layout): the header (title, copy link, Update progress opening its form downward, + for a sub-task;
 * then status, assignees and priority), one card with the strip for a state that needs someone, the description,
 * the supporting facts in small type, the evidence and where the work stopped; the comment it was made from; then
 * comments and history. After them come its sub-tasks, the tasks it is grouped with and the viewer's own drafts
 * attached to it (private to them, 2026-11-11 log). The task page has no policy card (2026-11-30): policies are
 * attached on the workspace, project and goal, and their steps show as the task's checklist in the card above. A local task is found only by its maker
 * (lib/permissions.ts canReadTask).
 */
export default async function TaskPage(props: PageProps<"/tasks/[id]">) {
  const { id } = await props.params;
  const viewer = await requireViewer();
  const worker = isWorker(viewer);
  // The Comments and history view this browser last picked (2026-11-30): its first page comes with the page.
  const historyFilter = parseHistoryFilter((await cookies()).get(HISTORY_FILTER_COOKIE)?.value);
  // One round trip; nothing is rendered unless the viewer may read the task (a foreign id is simply not found).
  const [found, links, history, people, planning, pinnedProjects, drafts, dueChange] = await Promise.all([
    getTask(viewer, id),
    listLinks(viewer, id),
    listHistory(viewer, id, null, new Date(), historyFilter),
    worker ? taskPeople(viewer) : [],
    activePlanning(viewer),
    pinnedProjectIds(viewer),
    draftsForTask(viewer, id),
    pendingDueChangeForTask(viewer, id),
  ]);
  if (found === null || !canReadTask(viewer, found.scope)) notFound();
  const { detail, scope } = found;
  // Sub-tasks (2026-11-08 log): a live, top-level task lists the tasks attached to it; a sub-task has no section of its own.
  const live = detail.proposalStatus === null || detail.proposalStatus === "approved";
  const [subTasks, groupTasks] = await Promise.all([live && detail.parent === null ? tasksForParent(viewer, id) : null, detail.group !== null ? tasksForGroup(viewer, detail.group.id) : null]);
  const abilities: TaskAbilities = {
    edit: canEditTask(viewer, scope),
    progress: canUpdateProgress(viewer, scope),
    approve: canApproveTask(viewer, scope),
    reject: canRejectTask(viewer, scope),
    decideProposal: detail.proposalStatus === "pending" && canDecideProposal(viewer, detail.approvals.map((step) => ({ position: step.position, userIds: step.users.map((user) => user.id), decision: step.decision }))),
  };
  const now = new Date();
  const today = dayKey(now, viewer.timezone);
  // A local task's strip says who would sign it: the chain its placement gives its maker, read now (2026-11-06 log).
  const localChain =
    detail.proposalStatus === "local"
      ? ((await chainForPlacement(db, viewer, { projectId: detail.project?.id ?? null, goalId: detail.goal?.id ?? null })) ?? []).map((step) =>
          describeStepPeople(step.userIds.map((userId) => nameOf(people.find((person) => person.id === userId)))),
        )
      : [];
  const removableLinks = links.filter((link) => abilities.edit || (abilities.progress && link.addedBy === viewer.userId)).map((link) => link.id);
  const updateContext: UpdateContext | null = abilities.progress
    ? {
        statuses: viewer.statuses,
        task: {
          id: detail.id,
          title: detail.goalCloser ? closerLabel(detail.title, detail.goal?.title) : detail.title,
          status: detail.status,
          assigneeIds: scope.assigneeIds,
          policyChecklist: detail.policyChecklist,
          startedAt: detail.startedAt,
          nextAction: detail.nextAction,
          blockedReason: detail.blockedReason,
          blockedBy: detail.blockedBy,
          openComments: detail.openComments,
          commentsWaitingOnTasks: detail.commentsWaitingOnTasks,
          fromComment: detail.fromComment === null ? null : { resolved: detail.fromComment.resolved, taskTitle: detail.fromComment.task?.title ?? null, taskKind: detail.fromComment.task === null ? null : statusDef(viewer.statuses, detail.fromComment.task.status).kind, otherOpen: detail.fromComment.otherOpen },
          repeats: detail.recurrence ? describeRecurrence(detail.recurrence, detail.dueDate) : null,
          parent: detail.parent,
          openSubTasks: subTasks === null ? 0 : subTasks.filter((item) => !statusDef(viewer.statuses, item.status).closed).length,
          closer: detail.goalCloser ? { goalTitle: detail.goal?.title ?? null, openOthers: detail.closerWaitsFor } : null,
          codeRed: detail.codeRed,
          projectCodeRedMode: detail.projectCodeRedMode,
        },
        people,
        defaultApprover: defaultApproverFor(people, detail.approver?.id ?? null, scope.assigneeIds),
        abilities,
        evidenceLimit: limitOf(viewer.limits, "evidenceLinks"),
        frozen: codeRedFrozen(detail, viewer),
      }
    : null;

  const status = statusDef(viewer.statuses, detail.status);
  return (
    // min-w-0 all the way down: the page column is never wider than the page gives it, whatever a card holds.
    <div className="mx-auto max-w-3xl min-w-0">
      <CurrentTask id={detail.id} title={detail.goalCloser ? closerLabel(detail.title, detail.goal?.title) : detail.title} actionable={abilities.progress} />
      <TaskHeader
        detail={detail}
        abilities={abilities}
        today={today}
        updateContext={updateContext}
        people={people.map(({ id: personId, name, email, image }) => ({ id: personId, name, email, image }))}
        viewerId={viewer.userId}
        subTaskIds={subTasks === null ? null : subTasks.map((item) => item.id)}
        canFlagCodeRed={canManagePlanning(viewer)}
      />
      {/* One column, never wider than the page gives it (grid-cols-1 is minmax(0, 1fr)): what a card cannot wrap, a
          sub-task row's "Part of …" chip say, is cut off inside the card instead of widening every card on the page. */}
      <div className="grid grid-cols-1 gap-5">
        <TaskOverview
          detail={detail}
          links={links}
          removableLinks={removableLinks}
          abilities={abilities}
          statuses={viewer.statuses}
          localChain={localChain}
          canGroup={canGroupTask(viewer, scope) && detail.parent === null && !detail.goalCloser}
          dueChange={dueChange}
          viewerId={viewer.userId}
          viewerIsAdmin={isAdmin(viewer)}
          projects={planning.projects}
          pinnedProjects={pinnedProjects}
          goals={planning.goals}
          today={today}
          timeZone={viewer.timezone}
          now={now}
        />
        {detail.fromComment !== null ? <UpstreamCard fromComment={detail.fromComment} closed={status.closed} /> : null}
        <TaskHistory task={{ id: detail.id, title: detail.title, projectId: detail.project?.id ?? null, goalId: detail.goal?.id ?? null }} initial={history} initialFilter={historyFilter} canComment={abilities.progress} openComments={detail.openComments} links={links} />
        {subTasks !== null && subTasks.length > 0 ? <SubTasksSection items={subTasks} today={today} readOnly={!abilities.progress} /> : null}
        {detail.group !== null && groupTasks !== null ? (
          <GroupSection task={{ id: detail.id, title: detail.title }} group={detail.group} others={groupTasks.filter((item) => item.id !== detail.id)} today={today} canEdit={canGroupTask(viewer, scope)} readOnly={!abilities.progress} />
        ) : null}
        <TaskDrafts drafts={drafts.map((draft) => ({ ...draft, updated: formatRelative(new Date(draft.updatedAt), now, viewer.timezone) }))} />
      </div>
    </div>
  );
}
