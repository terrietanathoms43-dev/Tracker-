import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ChatWorkspace } from "@/components/chat/chat-workspace";
import { ChatTaskLinks } from "@/components/chat/chat-session";
import { ChatTaskEditor } from "@/components/chat/chat-task-editor";
import { TaskHistory } from "@/components/tasks/detail/task-history";
import { TaskLink } from "@/components/tasks/task-link";
import { chatTargets } from "@/lib/chat-tasks";
import { getTask, listLinks, tasksForGroup, tasksForParent } from "@/lib/dal/tasks";
import { pendingDueChangeForTask } from "@/lib/dal/due-changes";
import { editLockHolder } from "@/lib/dal/edit-locks";
import { listHistory } from "@/lib/dal/history";
import { catalogOf, statusDef } from "@/lib/statuses";
import { codeRedFrozen } from "@/lib/tasks/code-red";
import { commentSubtaskBlockedReason } from "@/lib/tasks/comment-tasks";
import { taskLabel } from "@/lib/tasks/closer";
import { groupLabel } from "@/lib/tasks/groups";
import { HISTORY_FILTER_COOKIE, parseHistoryFilter } from "@/lib/tasks/history-filter";
import { OrgSwitcher } from "@/components/shell/org-switcher";
import { UserMenu } from "@/components/shell/user-menu";
import type { Room } from "@/lib/chat";
import { listWorkers } from "@/lib/dal/orgs";
import { projectOptions } from "@/lib/dal/projects";
import { catchUpRecurrences } from "@/lib/dal/recurrence";
import { canChat, canEditTask, canReadTask, canUpdateProgress, isAdmin, isLive, type Viewer } from "@/lib/permissions";
import { nameOf } from "@/lib/tasks/people";
import { dayKey } from "@/lib/time";
import { requireViewerContext } from "@/lib/viewer";

export const metadata: Metadata = { title: "Chat" };

// Only load the task thread while its panel is open. Reading, editing and commenting are separate rights.
async function TaskInChat({ viewer, id, today }: { viewer: Viewer; id: string; today: string }) {
  const found = await getTask(viewer, id);
  if (!found || !canReadTask(viewer, found.scope)) return <ChatTaskEditor task={null} />;
  const { detail, scope } = found;
  const filter = parseHistoryFilter((await cookies()).get(HISTORY_FILTER_COOKIE)?.value);
  const canEdit = canEditTask(viewer, scope);
  const canComment = canUpdateProgress(viewer, scope);
  const frozen = codeRedFrozen(detail, viewer);
  const live = isLive(scope);
  const [history, links, waiting, holder, children, group] = await Promise.all([
    listHistory(viewer, id, null, new Date(), filter),
    canComment ? listLinks(viewer, id) : [],
    canEdit && !frozen ? pendingDueChangeForTask(viewer, id) : null,
    canEdit ? editLockHolder(viewer, id) : null,
    live && detail.subTasks > 0 ? tasksForParent(viewer, id) : [],
    detail.group ? tasksForGroup(viewer, detail.group.id) : [],
  ]);
  const locked = holder !== null && holder.id !== viewer.userId;
  const projectId = detail.project?.id ?? null;
  const closed = statusDef(catalogOf(viewer.catalogs, projectId), detail.status).closed;
  return <ChatTaskEditor task={{
    detail, today, editable: canEdit && !locked && !frozen, lockedBy: locked ? holder.name : null,
    immediate: isAdmin(viewer) || !live, waiting: !!waiting,
  }}>
    {[
      { anchor: "sub-tasks", label: "Sub-tasks", tasks: children },
      { anchor: "group", label: detail.group && groupLabel(detail.group), tasks: group.filter((item) => item.id !== id) },
    ].map((section) => section.tasks.length > 0 && (
      <section key={section.anchor} id={section.anchor} className="grid scroll-mt-4 gap-1 px-5 text-sm wrap-anywhere">
        <h3 className="font-medium text-muted-foreground">{section.label}</h3>
        {section.tasks.map((item) => <TaskLink key={item.id} href={"/tasks/" + item.id} className="py-1 text-link hover:underline">
          {taskLabel(item)}
        </TaskLink>)}
      </section>
    ))}
    <TaskHistory
      inChat
      task={{
        id, title: detail.title, projectId, goalId: detail.goal?.id ?? null,
        commentSubtaskBlock: commentSubtaskBlockedReason({
          editable: canEdit && canComment, live, nested: !!detail.parent, closed, locked, frozen,
        }),
      }}
      initial={history} initialFilter={filter} canComment={canComment} openComments={detail.openComments} links={links}
    />
  </ChatTaskEditor>;
}

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const { viewer, user, orgs } = await requireViewerContext();
  if (!canChat(viewer)) redirect("/home");
  const { edit } = await searchParams;
  const today = dayKey(new Date(), viewer.timezone);
  const [people, projects] = await Promise.all([
    listWorkers(viewer), projectOptions(viewer, { activeOnly: false }), catchUpRecurrences(viewer),
  ]);
  const rooms: Room[] = [
    { kind: "workspace", key: "workspace", name: "Workspace", subtitle: `${people.length} people` },
    ...projects.map((item): Room => ({
      kind: "project", key: "project:" + item.id, name: item.name,
      subtitle: item.status === "active" ? "Project · Workspace members" : "Project · " + item.status,
    })),
    ...people.filter((person) => person.userId !== viewer.userId).map((person): Room => ({
      kind: "direct", key: "direct:" + person.userId, name: nameOf(person), image: person.image,
      subtitle: "Direct message",
    })),
  ];
  const targets = chatTargets(people.map((person) => ({ ...person, id: person.userId })), projects.filter((p) => p.status === "active"));
  return <ChatTaskLinks>
    <ChatWorkspace key={viewer.orgId + viewer.userId} rooms={rooms} targets={targets}
    scope={{ userId: viewer.userId, orgId: viewer.orgId }} today={today}
    timezone={viewer.timezone}
    workspace={<OrgSwitcher heading activeOrgId={viewer.orgId} orgs={orgs.map(({ orgId, name }) => ({ orgId, name }))} />}
    account={<UserMenu user={{ name: user.name, email: user.email, image: user.image }} variant="rail" />} />
    {typeof edit === "string" && edit && <TaskInChat key={edit} viewer={viewer} id={edit} today={today} />}
  </ChatTaskLinks>;
}
