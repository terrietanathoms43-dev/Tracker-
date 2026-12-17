import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { GroupSection } from "@/components/tasks/detail/group-section";
import { SubTasksSection } from "@/components/tasks/detail/sub-tasks-section";
import { TaskDrafts } from "@/components/tasks/detail/task-drafts";
import { TaskHeader } from "@/components/tasks/detail/task-header";
import { TaskHistory } from "@/components/tasks/detail/task-history";
import { EditLock } from "@/components/tasks/detail/edit-lock";
import { ProjectSwitchPrompt } from "@/components/tasks/detail/project-switch";
import { TaskOverview, TaskSidebar } from "@/components/tasks/detail/task-overview";
import { UpstreamCard } from "@/components/tasks/detail/upstream-card";
import { CurrentTask } from "@/components/tasks/task-actions";
import { db } from "@/db";
import { chainForPlacement } from "@/lib/approvals/chain";
import { canDecideProposal, describeStepPeople } from "@/lib/approvals/policy";
import { draftsForTask } from "@/lib/dal/drafts";
import { pendingDueChangeForTask } from "@/lib/dal/due-changes";
import { editLockHolder } from "@/lib/dal/edit-locks";
import { listHistory } from "@/lib/dal/history";
import { taskPreview } from "@/lib/dal/link-preview";
import { recordTaskView } from "@/lib/dal/task-views";
import { pinnedProjectIds } from "@/lib/dal/projects";
import { scopedProject } from "@/lib/project-scope-server";
import { activePlanning, getTask, listLinks, taskPeople, tasksForGroup, tasksForParent } from "@/lib/dal/tasks";
import { limitOf } from "@/lib/limits";
import { canApproveTask, canDeleteTask, canEditTask, canGroupTask, canManagePlanning, canReadTask, canRejectTask, canUpdateProgress, isAdmin, isWorker } from "@/lib/permissions";
import { describeRecurrence } from "@/lib/recurrence";
import { catalogOf, statusDef } from "@/lib/statuses";
import { defaultApproverFor } from "@/lib/tasks/approver";
import { commentSubtaskBlockedReason } from "@/lib/tasks/comment-tasks";
import { codeRedFrozen } from "@/lib/tasks/code-red";
import { closerLabel } from "@/lib/tasks/closer";
import { HISTORY_FILTER_COOKIE, parseHistoryFilter } from "@/lib/tasks/history-filter";
import { nameOf } from "@/lib/tasks/people";
import type { TaskAbilities, UpdateContext } from "@/lib/tasks/types";
import { dayKey, formatRelative } from "@/lib/time";
import { requireViewer } from "@/lib/viewer";

// /tasks/[id]: one task.

/**
 * The tab title and a shared link's preview (2026-12-14): the task's title and project, so a link pasted into Slack,
 * WhatsApp or a post reads as the task, not "Task". Read without a viewer (preview bots are signed out), which is why
 * it says nothing more (lib/dal/link-preview.ts); proposals and local tasks stay "Task".
 */
export async function generateMetadata(props: PageProps<"/tasks/[id]">): Promise<Metadata> {
  const preview = await taskPreview((await props.params).id);
  if (preview === null) return { title: "Task" };
  const where = preview.project ? `A task in ${preview.project}` : "A task";
  return {
    title: preview.title,
    description: `${where} on Trackwise.`,
    openGraph: { title: preview.title, description: `${where} on Trackwise.`, siteName: "Trackwise", type: "website" },
    twitter: { card: "summary", title: preview.title, description: `${where} on Trackwise.` },
  };
}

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
  const [found, links, history, people, planning, pinnedProjects, drafts, dueChange, lockHolder, pickedProject] = await Promise.all([
    getTask(viewer, id),
    listLinks(viewer, id),
    listHistory(viewer, id, null, new Date(), historyFilter),
    worker ? taskPeople(viewer) : [],
    activePlanning(viewer),
    pinnedProjectIds(viewer),
    draftsForTask(viewer, id),
    pendingDueChangeForTask(viewer, id),
    editLockHolder(viewer, id),
    scopedProject(viewer),
  ]);
  if (found === null || !canReadTask(viewer, found.scope)) notFound();
  // Recently viewed (2026-12-14): written after the response, so opening a task never waits on it.
  after(() => recordTaskView(viewer, found.detail.id));
  const { detail, scope } = found;
  // Sub-tasks (2026-11-08 log): a live, top-level task lists the tasks attached to it; a sub-task has no section of its own.
  const live = detail.proposalStatus === null || detail.proposalStatus === "approved";
  const [subTasks, groupTasks] = await Promise.all([live && detail.parent === null ? tasksForParent(viewer, id) : null, detail.group !== null ? tasksForGroup(viewer, detail.group.id) : null]);
  const allowed: TaskAbilities = {
    edit: canEditTask(viewer, scope),
    progress: canUpdateProgress(viewer, scope),
    approve: canApproveTask(viewer, scope),
    reject: canRejectTask(viewer, scope),
    decideProposal:
      detail.proposalStatus === "pending" &&
      canDecideProposal(
        viewer,
        detail.approvals.map((step) => ({
          position: step.position,
          userIds: step.users.map((user) => user.id),
          decision: step.decision,
        })),
      ),
  };
  // Edit access (2026-12-05, lib/dal/edit-locks.ts): while someone else has the task open, the page is read-only for
  // this viewer except its comments, and the server refuses the same changes. Whoever may change it claims it on arrival.
  const canClaim = allowed.edit || allowed.progress;
  const lockedOut = lockHolder !== null && lockHolder.id !== viewer.userId;
  const abilities: TaskAbilities = lockedOut
    ? {
        edit: false,
        progress: false,
        approve: false,
        reject: false,
        decideProposal: false,
      }
    : allowed;
  const now = new Date();
  const today = dayKey(now, viewer.timezone);
  // A local task's strip says who would sign it: the chain its placement gives its maker, read now (2026-11-06 log).
  const localChain =
    detail.proposalStatus === "local"
      ? (
          (await chainForPlacement(db, viewer, {
            projectId: detail.project?.id ?? null,
            goalId: detail.goal?.id ?? null,
          })) ?? []
        ).map((step) => describeStepPeople(step.userIds.map((userId) => nameOf(people.find((person) => person.id === userId)))))
      : [];
  const taskCatalog = catalogOf(viewer.catalogs, detail.project?.id);
  const removableLinks = links.filter((link) => abilities.edit || (abilities.progress && link.addedBy === viewer.userId)).map((link) => link.id);
  const updateContext: UpdateContext | null = abilities.progress
    ? {
        statuses: taskCatalog,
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
          fromComment:
            detail.fromComment === null
              ? null
              : {
                  resolved: detail.fromComment.resolved,
                  taskTitle: detail.fromComment.task?.title ?? null,
                  taskKind: detail.fromComment.task === null ? null : statusDef(catalogOf(viewer.catalogs, detail.fromComment.task.projectId), detail.fromComment.task.status).kind,
                  otherOpen: detail.fromComment.otherOpen,
                },
          repeats: detail.recurrence ? describeRecurrence(detail.recurrence, detail.dueDate) : null,
          parent: detail.parent,
          openSubTasks: subTasks === null ? 0 : subTasks.filter((item) => !statusDef(catalogOf(viewer.catalogs, item.project?.id), item.status).closed).length,
          closer: detail.goalCloser ? { goalTitle: detail.goal?.title ?? null, openOthers: detail.closerWaitsFor } : null,
          codeRed: detail.codeRed,
          projectCodeRedMode: detail.projectCodeRedMode,
          requireStarted: detail.requireStarted,
        },
        people,
        defaultApprover: defaultApproverFor(people, detail.approver?.id ?? null, scope.assigneeIds),
        abilities,
        evidenceLimit: limitOf(viewer.limits, "evidenceLinks"),
        frozen: codeRedFrozen(detail, viewer),
      }
    : null;

  const status = statusDef(taskCatalog, detail.status);
  const assignable = people.map(({ id: personId, name, email, image }) => ({ id: personId, name, email, image }));
  const canGroup = !lockedOut && canGroupTask(viewer, scope) && detail.parent === null && !detail.goalCloser;
  return (
    // min-w-0 all the way down: no column is ever wider than the page gives it, whatever a card holds.
    <div className="mx-auto max-w-6xl min-w-0">
      <CurrentTask id={detail.id} title={detail.goalCloser ? closerLabel(detail.title, detail.goal?.title) : detail.title} actionable={abilities.progress} />
      <EditLock taskId={detail.id} viewerId={viewer.userId} canClaim={canClaim} initialHolder={lockHolder} />
      {/* Heading into another project (2026-12-14): only when the picker names a project and it isn't this task's. */}
      {pickedProject !== null && pickedProject.id !== (detail.project?.id ?? null) ? (
        <ProjectSwitchPrompt key={detail.id} from={{ id: pickedProject.id, name: pickedProject.name }} to={detail.project ? { id: detail.project.id, name: detail.project.name } : null} />
      ) : null}
      {/* Two columns from lg (2026-12-05): the work down the main column (header with title and status, the card with
          guidelines and description, then comments and history and the rest), the sidebar on the right (latest progress,
          then assignees and the other administrative facts). On a phone the sidebar comes right after the main card. */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr] lg:gap-x-6">
        <div className="min-w-0">
          <TaskHeader detail={detail} abilities={abilities} today={today} updateContext={updateContext} subTaskIds={subTasks === null ? null : subTasks.map((item) => item.id)} works={allowed.progress} canFlagCodeRed={canManagePlanning(viewer)} people={assignable} viewerId={viewer.userId} dueImmediate={isAdmin(viewer) || !(detail.proposalStatus === null || detail.proposalStatus === "approved")} dueWaiting={dueChange !== null} />
          <TaskOverview detail={detail} links={links} removableLinks={removableLinks} abilities={abilities} statuses={taskCatalog} localChain={localChain} timeZone={viewer.timezone} now={now} evidenceLimit={limitOf(viewer.limits, "evidenceLinks")} />
        </div>
        <aside aria-label="Task details" className="grid min-w-0 content-start gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:pt-8" data-task-sidebar>
          <TaskSidebar
            detail={detail}
            abilities={abilities}
            statuses={taskCatalog}
            canGroup={canGroup}
            canUpdate={updateContext !== null && live}
            dueChange={dueChange}
            viewerId={viewer.userId}
            viewerIsAdmin={isAdmin(viewer)}
            projects={planning.projects}
            pinnedProjects={pinnedProjects}
            goals={planning.goals}
            today={today}
            timeZone={viewer.timezone}
            now={now}
            canDelete={!lockedOut && !detail.goalCloser && !codeRedFrozen(detail, viewer) && canDeleteTask(viewer, scope)}
          />
        </aside>
        {/* One column, never wider than the page gives it (grid-cols-1 is minmax(0, 1fr)): what a card cannot wrap, a
            sub-task row's "Part of …" chip say, is cut off inside the card instead of widening every card on the page. */}
        <div className="grid min-w-0 grid-cols-1 content-start gap-5 lg:col-start-1">
          {detail.fromComment !== null ? <UpstreamCard fromComment={detail.fromComment} closed={status.closed} /> : null}
          <TaskHistory
            task={{
              id: detail.id,
              title: detail.title,
              projectId: detail.project?.id ?? null,
              goalId: detail.goal?.id ?? null,
              commentSubtaskBlock: commentSubtaskBlockedReason({ editable: allowed.edit && allowed.progress, live, nested: detail.parent !== null, closed: status.closed, locked: lockedOut, frozen: codeRedFrozen(detail, viewer) }),
            }}
            initial={history}
            initialFilter={historyFilter}
            canComment={allowed.progress}
            openComments={detail.openComments}
            links={links}
          />
          {subTasks !== null && subTasks.length > 0 ? <SubTasksSection items={subTasks} today={today} readOnly={!abilities.progress} /> : null}
          {detail.group !== null && groupTasks !== null ? (
            <GroupSection
              task={{ id: detail.id, title: detail.title }}
              group={detail.group}
              others={groupTasks.filter((item) => item.id !== detail.id)}
              today={today}
              canEdit={!lockedOut && canGroupTask(viewer, scope)}
              readOnly={!abilities.progress}
            />
          ) : null}
          <TaskDrafts
            drafts={drafts.map((draft) => ({
              ...draft,
              updated: formatRelative(new Date(draft.updatedAt), now, viewer.timezone),
            }))}
          />
        </div>
      </div>
    </div>
  );
}
