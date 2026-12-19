import { populateGroupControls } from "@/lib/dal/task-groups";
import { listWorkflowPolicies } from "@/lib/dal/workflow-policies";
import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import { db, type Tx } from "@/db";
import { goals, projects, taskActivity, taskAssignees, taskLinks, tasks, taskUpdates, taskViews, users } from "@/db/schema";
import { DUE_SOON_DAYS, RECENTLY_FINISHED_DAYS, type ProposalStatus, type TaskActivityKind, type TaskPriority } from "@/lib/constants";
import { assignmentOf } from "@/lib/dal/assignments";
import { listWorkers } from "@/lib/dal/orgs";
import { pinnedProjectIds } from "@/lib/dal/projects";
import { canDeleteTask, canManagePlanning, canReadTask, canUpdateProgress, isLeader, isLive, isStakeholder, type TaskScope, type Viewer } from "@/lib/permissions";
import { describeRecurrence, type Recurrence } from "@/lib/recurrence";
import { catalogOf, isClosedFor, statusDef, statusDefFor, type StatusCatalogs } from "@/lib/statuses";
import { taskClosedSql, taskCountsProgressSql, taskOpenSql } from "@/lib/dal/statuses";
import type { TaskPolicyItem } from "@/lib/tasks/policy-checklist";
import { boardKindColumns, boardStatuses, toBoardColumns, toBoardKindColumns, type BoardColumns } from "@/lib/tasks/board";
import { codeRedFrozen } from "@/lib/tasks/code-red";
import type { TaskFilters, TaskSort } from "@/lib/tasks/filters";
import { DEFAULT_ACTIVITY_TYPES, kindsFor } from "@/lib/activity/types";
import { phraseFeed, type FeedKind } from "@/lib/tasks/history";
import { groupMyWork, resumeOrder, type MyWorkGroups, type MyWorkRow } from "@/lib/tasks/my-work";
import type {
  ActivityFeedItem,
  ApprovalStepView,
  EvidenceLink,
  GoalOption,
  Person,
  PersonOption,
  TaskCounts,
  TaskDetail,
  TaskFormOptions,
  TaskGroupRef,
  TaskListItem,
  TaskPage,
  TaskProgress,
  TaggedComment,
  WorkloadRow,
} from "@/lib/tasks/types";
import { dayKey } from "@/lib/time";

// Every read of tasks, for every screen: lists, the board, My Work, the task page, and the counts, progress,
// workload and feeds that Home, Members, Projects, Goals and Reports build on. Each function takes the Viewer and
// filters by its workspace in SQL. The main board (`visibleWork`) is live work plus the proposals waiting for
// sign-off; counts, progress and reports keep to `liveOnly`; a local task (2026-11-06 log) is in neither and is read
// only by its maker (`localOnly`), in the Local sections of the List and Board tabs, My Work and Home. Every list can
// be narrowed to one project (the navigation's project picker, docs/PLAN.md 2026-11-03 log). Assignment is a set of
// people (task_assignees): every row carries it as JSON, so no list joins people.

const creatorUser = alias(users, "creator_user");
const approverUser = alias(users, "approver_user");
const parentGoal = alias(goals, "parent_goal");

/** The tenancy boundary for tasks: this workspace. Everyone in it reads its tasks. */
function visibility(viewer: Viewer): SQL {
  return eq(tasks.orgId, viewer.orgId);
}

/** Work, not proposals: a task that was live from the start, or a proposal that was approved. */
export const liveOnly = sql`(${tasks.proposalStatus} is null or ${tasks.proposalStatus} = 'approved')`;

/**
 * What a work list shows (2026-11-04 log): live work, every proposal still waiting for sign-off (highlighted, so a
 * task made under a sign-off rule appears the moment it is made), and the viewer's own declined ones (theirs to fix
 * and send again). Counts, progress and reports keep to `liveOnly`.
 */
export const visibleWork = (viewer: Viewer): SQL =>
  sql`(${liveOnly} or ${tasks.proposalStatus} = 'pending' or (${tasks.proposalStatus} = 'declined' and ${tasks.createdBy} = ${viewer.userId}))`;

/** The viewer's own local tasks (2026-11-06 log): made where sign-off applies, not sent on yet, nobody else's to see. */
export const localOnly = (viewer: Viewer): SQL => sql`(${tasks.proposalStatus} = 'local' and ${tasks.createdBy} = ${viewer.userId})`;

/**
 * Whether sending a local task on would start a sign-off chain, from where it sits now: its goal's rule first, else
 * its project's, unless its maker skips that queue (lib/approvals/policy.ts, in SQL so every row can say "Send for
 * sign-off" or "Publish"). Needs the projects and goals joins of selectList(). A step naming only the maker is left
 * to the action: it signs itself and the task goes live, which the toast then says.
 */
export const needsSignOffSql = sql<boolean>`(case
  when ${goals}.requires_approval then not exists (select 1 from approval_bypass b where b.goal_id = ${goals}.id and b.user_id = ${tasks}.created_by)
  when ${projects}.requires_approval then not exists (select 1 from approval_bypass b where b.project_id = ${projects}.id and b.user_id = ${tasks}.created_by)
  else false end)`;

/** The project a list is narrowed to ("" means every project); an undefined condition is dropped by `and`. */
export const projectCondition = (project: string): SQL | undefined => (project === "" ? undefined : eq(tasks.projectId, project));

const todayFor = (viewer: Viewer) => dayKey(new Date(), viewer.timezone);
const isOpen = () => taskOpenSql();
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (match) => `\\${match}`);

/** The goal itself and its sub-goals (one level, docs/PLAN.md 2026-10-30 log): what "under this goal" means. */
const goalFamily = (viewer: Viewer, goalId: string) =>
  sql`(select ${goals.id} from ${goals} where ${goals.orgId} = ${viewer.orgId} and (${goals.id} = ${goalId} or ${goals.parentGoalId} = ${goalId}))`;

/** Tasks serving a goal: linked to it, or to one of its sub-goals. */
function inGoal(viewer: Viewer, goalId: string): SQL {
  return sql`${tasks.goalId} in ${goalFamily(viewer, goalId)}`;
}

// --- assignment and comments, in SQL --------------------------------------------------------------------------

/** The people on the task, as JSON, alphabetically (reports select it too). */
export const assigneesJson = sql<Person[]>`coalesce((select json_agg(json_build_object('id', u.id, 'name', u.name, 'email', u.email, 'image', u.image) order by u.name nulls last, u.email) from task_assignees ta join users u on u.id = ta.user_id where ta.task_id = ${tasks}.id), '[]'::json)`;

const assignedTo = (userId: string) => sql`exists (select 1 from task_assignees ta where ta.task_id = ${tasks}.id and ta.user_id = ${userId})`;
/** Nobody. */
const unassigned = sql`not exists (select 1 from task_assignees ta where ta.task_id = ${tasks}.id)`;

/** Comments nobody has resolved: while there are any, the task can't be completed (lib/tasks/transitions.ts). */
export const openCommentsSql = sql<number>`(select count(*)::int from task_updates u where u.task_id = ${tasks}.id and u.kind = 'comment' and u.resolved_at is null)`;

/**
 * Of the open comments, the ones waiting for a task made from them (2026-11-11 log): such a comment cannot be
 * resolved by hand, and resolves itself when the last open live task made from it is closed.
 */
export const commentsWaitingSql = sql<number>`(select count(*)::int from task_updates u where u.task_id = ${tasks}.id and u.kind = 'comment' and u.resolved_at is null and exists (select 1 from tasks lt where lt.source_comment_id = u.id and (lt.proposal_status is null or lt.proposal_status = 'approved') and not (${taskClosedSql('lt')})))`;

/** The comment a task was made from, as `fromCommentJson` returns it: the task it is on carries what a permission check needs. */
type FromCommentRow = {
  id: string;
  resolved: boolean;
  author: string;
  excerpt: string;
  otherOpen: number;
  task: { id: string; title: string; status: string; projectId: string | null; orgId: string; createdBy: string; approverId: string | null; proposalStatus: ProposalStatus | null; assigneeIds: string[] };
};

/**
 * The comment a task was made from (2026-11-11 log) with the task that comment is on (named by its goal when it is a
 * closer), and how many other live tasks made from it are still open; null for a task made any other way, or when
 * the comment is gone. Whether the viewer may read the comment's task is decided after, by `fromCommentFor`.
 */
export const fromCommentJson = sql<FromCommentRow | null>`(
  select json_build_object(
    'id', c.id, 'resolved', c.resolved_at is not null, 'author', coalesce(cu.name, cu.email, 'Someone'), 'excerpt', left(c.body, 280),
    'otherOpen', (select count(*)::int from tasks o where o.source_comment_id = c.id and o.id <> ${tasks}.id and (o.proposal_status is null or o.proposal_status = 'approved') and not (${taskClosedSql('o')})),
    'task', json_build_object(
      'id', ct.id, 'status', ct.status, 'projectId', ct.project_id, 'orgId', ct.org_id, 'createdBy', ct.created_by, 'approverId', ct.approver_id, 'proposalStatus', ct.proposal_status,
      'title', case when ct.goal_closer then coalesce(ct.title || ' · ' || (select cg.title from goals cg where cg.id = ct.goal_id), ct.title) else ct.title end,
      'assigneeIds', coalesce((select json_agg(cta.user_id) from task_assignees cta where cta.task_id = ct.id), '[]'::json)))
  from task_updates c join tasks ct on ct.id = c.task_id join users cu on cu.id = c.author_id
  where c.id = ${tasks}.source_comment_id and c.kind = 'comment' and ct.org_id = ${tasks}.org_id)`;

/**
 * The comment a task came from, as the viewer may see it: the task it is on, its author and its words only when the
 * viewer may read that task (a local task reads by link); "Reopen that task" only when that task is closed and
 * the viewer may put it back in progress.
 */
function fromCommentFor(viewer: Viewer, row: FromCommentRow | null): TaskDetail["fromComment"] {
  if (row === null) return null;
  const scope: TaskScope = { orgId: row.task.orgId, createdBy: row.task.createdBy, approverId: row.task.approverId, proposalStatus: row.task.proposalStatus, assigneeIds: row.task.assigneeIds };
  const readable = canReadTask(viewer, scope);
  return {
    id: row.id,
    resolved: row.resolved,
    otherOpen: row.otherOpen,
    author: readable ? row.author : null,
    excerpt: readable ? row.excerpt : null,
    task: readable ? { id: row.task.id, title: row.task.title, status: row.task.status } : null,
    canReopenTask: readable && isClosedFor(viewer.catalogs, row.task) && canUpdateProgress(viewer, scope),
  };
}

/** The name of the group the task is in (2026-11-11 log): null when the group has none, or the task is in no group. */
export const groupNameSql = sql<string | null>`(select tg.name from task_groups tg where tg.id = ${tasks}.group_id and tg.org_id = ${tasks}.org_id)`;
const groupStatusSql = sql<TaskGroupRef["listStatus"]>`(select tg.list_status from task_groups tg where tg.id = ${tasks}.group_id and tg.org_id = ${tasks}.org_id)`;

/** How many live tasks are in the task's group, itself included; 0 for a task in no group. */
export const groupSizeSql = sql<number>`(select count(*)::int from tasks m where m.group_id = ${tasks}.group_id and m.org_id = ${tasks}.org_id and (m.proposal_status is null or m.proposal_status = 'approved'))`;

/** The title of the task this one is attached to (sub-tasks, 2026-11-08 log), null for a top-level task. */
export const parentTitleSql = sql<string | null>`(select p.title from tasks p where p.id = ${tasks}.parent_task_id)`;

/** How many live tasks are attached to this one. */
export const subTasksSql = sql<number>`(select count(*)::int from tasks c where c.parent_task_id = ${tasks}.id and (c.proposal_status is null or c.proposal_status = 'approved'))`;

/** Open live tasks attached to this one: a parent cannot be completed while there are any. */
export const openSubTasksSql = sql<number>`(select count(*)::int from tasks c where c.parent_task_id = ${tasks}.id and (c.proposal_status is null or c.proposal_status = 'approved') and not (${taskClosedSql('c')}))`;

/** The title of the task's goal, for a read that does not join goals. */
export const goalTitleSql = sql<string | null>`(select g.title from goals g where g.id = ${tasks}.goal_id)`;

/**
 * Open live tasks under the task's goal and its sub-goals, itself aside: what a goal's "Everything completed" task
 * waits for (lib/dal/goal-achievement.ts `openTasksUnderGoal` counts the same inside a transaction).
 */
export const otherOpenGoalTasksSql = sql<number>`(select count(*)::int from tasks o where o.org_id = ${tasks}.org_id and o.id <> ${tasks}.id and (o.proposal_status is null or o.proposal_status = 'approved') and not (${taskClosedSql('o')}) and o.goal_id in (select g.id from goals g where g.id = ${tasks}.goal_id or g.parent_goal_id = ${tasks}.goal_id))`;

/**
 * A task named in plain text: a goal's closer carries its goal, "Everything completed · Ship onboarding", so a feed
 * or a notice never says the bare title (lib/tasks/closer.ts `closerLabel` writes the same in TypeScript).
 */
export const taskLabelSql = sql<string>`(case when ${tasks}.goal_closer then coalesce(${tasks}.title || ' · ' || (select g.title from goals g where g.id = ${tasks}.goal_id), ${tasks}.title) else ${tasks}.title end)`;

/** A proposal's chain with the people in it, in order (lib/dal/approvals.ts reads the same shape). */
export const approvalsJson = sql<ApprovalStepView[]>`coalesce((
  select json_agg(json_build_object(
    'id', a.id, 'position', a.position, 'decision', a.decision, 'decidedAt', a.decided_at, 'note', a.note,
    'users', coalesce((select json_agg(json_build_object('id', su.id, 'name', su.name, 'email', su.email, 'image', su.image) order by su.name nulls last) from users su where su.id = any(coalesce(a.user_ids, case when a.user_id is null then '{}'::text[] else array[a.user_id] end))), '[]'::json),
    'decidedBy', case when du.id is null then null else json_build_object('id', du.id, 'name', du.name, 'email', du.email, 'image', du.image) end
  ) order by a.position)
  from task_approvals a left join users du on du.id = a.decided_by
  where a.task_id = ${tasks}.id), '[]'::json)`;

// --- list rows -----------------------------------------------------------------------------------------------

const listColumns = {
  id: tasks.id,
  title: tasks.title,
  description: sql<string | null>`left(${tasks.description}, 600)`,
  status: tasks.status,
  priority: tasks.priority,
  dueDate: tasks.dueDate,
  dueTime: tasks.dueTime,
  recurrence: tasks.recurrence,
  nextAction: tasks.nextAction,
  latestProgress: sql<string | null>`left(${tasks.latestProgress}, 600)`,
  updatedAt: tasks.updatedAt,
  createdAt: tasks.createdAt,
  createdBy: tasks.createdBy,
  proposalStatus: tasks.proposalStatus,
  needsSignOff: needsSignOffSql,
  goalCloser: tasks.goalCloser,
  workflowPolicyId: tasks.workflowPolicyId,
  goalId: goals.id,
  goalTitle: goals.title,
  projectId: projects.id,
  projectName: projects.name,
  projectCodeRedMode: projects.codeRedMode,
  codeRed: tasks.codeRed,
  parentTaskId: tasks.parentTaskId,
  parentTitle: parentTitleSql,
  subTasks: subTasksSql,
  groupId: tasks.groupId,
  groupName: groupNameSql,
  groupStatus: groupStatusSql,
  groupSize: groupSizeSql,
  sourceCommentId: tasks.sourceCommentId,
  assignees: assigneesJson,
};

type ListRow = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: TaskListItem["priority"];
  dueDate: string | null;
  dueTime: string | null;
  recurrence: Recurrence | null;
  nextAction: string | null;
  latestProgress: string | null;
  updatedAt: Date;
  createdAt: Date;
  createdBy: string;
  proposalStatus: ProposalStatus | null;
  needsSignOff: boolean;
  goalCloser: boolean;
  workflowPolicyId?: string | null;
  goalId: string | null;
  goalTitle: string | null;
  projectId: string | null;
  projectName: string | null;
  projectCodeRedMode: "strict" | "flexible" | null;
  codeRed: boolean;
  parentTaskId: string | null;
  parentTitle: string | null;
  subTasks: number;
  groupId: string | null;
  groupName: string | null;
  groupSize: number;
  groupStatus: TaskGroupRef["listStatus"];
  sourceCommentId: string | null;
  assignees: Person[];
};

const groupOf = (row: Pick<ListRow, "groupId" | "groupName" | "groupSize" | "groupStatus">): TaskGroupRef | null =>
  row.groupId && row.groupSize > 0 ? {
    id: row.groupId, name: row.groupName, size: row.groupSize, listStatus: row.groupStatus,
    catalogProjectId: null, canManage: false,
  } : null;

/** A closer is one while it has its goal: a row flagged `goal_closer` whose goal is gone (old data) is an ordinary task. */
const isCloser = (row: { goalCloser: boolean; goalId: string | null }): boolean => row.goalCloser && row.goalId !== null;

export function toListItem(row: ListRow, viewer: Viewer): TaskListItem {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    dueDate: row.dueDate,
    dueTime: row.dueTime,
    repeats: row.recurrence ? describeRecurrence(row.recurrence, row.dueDate) : null,
    nextAction: row.nextAction,
    latestProgress: row.latestProgress,
    updatedAt: row.updatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    project: row.projectId && row.projectName ? { id: row.projectId, name: row.projectName } : null,
    codeRed: row.codeRed,
    projectCodeRedMode: row.projectCodeRedMode,
    frozen: codeRedFrozen(row, viewer),
    canFlagCodeRed: canManagePlanning(viewer),
    goal: row.goalId && row.goalTitle ? { id: row.goalId, title: row.goalTitle } : null,
    parent: row.parentTaskId && row.parentTitle !== null ? { id: row.parentTaskId, title: row.parentTitle } : null,
    subTasks: row.subTasks,
    group: isLive(row) ? groupOf(row) : null,
    fromComment: row.sourceCommentId !== null,
    proposal: row.proposalStatus,
    needsSignOff: row.needsSignOff,
    goalCloser: isCloser(row),
    // A goal's closer goes with its goal, never on its own.
    canDelete: !isCloser(row) && canDeleteTask(viewer, { createdBy: row.createdBy, proposalStatus: row.proposalStatus, generatedPolicyChild: Boolean(row.workflowPolicyId) }),
    assignees: row.assignees,
  };
}

/** `select <list row> from tasks` with the joins every row needs (its project and goal); assignees come as JSON. */
export function selectList() {
  return db.select(listColumns).from(tasks).leftJoin(projects, eq(projects.id, tasks.projectId)).leftJoin(goals, eq(goals.id, tasks.goalId));
}

/** The list rows for a set of ids in the viewer's workspace, by id: for a screen that already knows which tasks it shows (the Active scope report). */
export async function listItemsByIds(viewer: Viewer, ids: string[]): Promise<Map<string, TaskListItem>> {
  if (ids.length === 0) return new Map();
  const rows = await selectList().where(and(visibility(viewer), inArray(tasks.id, ids)));
  return new Map(rows.map((row) => [row.id, toListItem(row, viewer)]));
}

// Sort keys are written against a table alias so the keyset cursor can compare the same expressions on the
// cursor's own row ("tasks" for the list, "cur" for the cursor). Every key sorts ascending; id breaks ties.
function sortKeys(sort: TaskSort, table: "tasks" | "cur", today: string): SQL[] {
  const col = (name: string) => sql.raw(`"${table}"."${name}"`);
  const open = sql`not (${taskClosedSql(table)})`;
  const overdue = sql`(case when ${col("due_date")} < ${today}::date and ${open} then 0 else 1 end)`;
  const due = sql`coalesce(${col("due_date")}, '9999-12-31'::date)`;
  const priority = sql`(case ${col("priority")} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end)`;
  const rank = sql`(-${col("sort_rank")})`;
  const updated = sql`(-extract(epoch from ${col("updated_at")}))`;
  const created = sql`(-extract(epoch from ${col("created_at")}))`;
  switch (sort) {
    case "due":
      return [due, priority, updated];
    case "priority":
      return [priority, due, updated];
    case "updated":
    // The keyset list keeps no view history; the grouped lists sort "Recently viewed" themselves (lib/dal/task-list.ts).
    case "viewed":
      return [updated];
    case "created":
      return [created];
    default:
      return [overdue, due, priority, rank, updated];
  }
}

const orderBy = (sort: TaskSort, today: string) => [...sortKeys(sort, "tasks", today).map((key) => sql`${key} asc`), asc(tasks.id)];

const isNull = (column: AnyPgColumn) => sql`${column} is null`;

/** A calendar-day range on an instant column, in the viewer's timezone (written as instant bounds so indexes apply). */
export function dateRangeConditions(column: AnyPgColumn, from: string, to: string, timeZone: string): SQL[] {
  const out: SQL[] = [];
  if (from) out.push(sql`${column} >= (${from}::date::timestamp at time zone ${timeZone})`);
  if (to) out.push(sql`${column} < ((${to}::date + 1)::timestamp at time zone ${timeZone})`);
  return out;
}

/** The From / To range of the filters, on the date they name. */
function dateFilterConditions(viewer: Viewer, filters: Pick<TaskFilters, "dateField" | "from" | "to">): SQL[] {
  if (!filters.dateField || (!filters.from && !filters.to)) return [];
  const column = filters.dateField === "created" ? tasks.createdAt : filters.dateField === "completed" ? tasks.completedAt : tasks.updatedAt;
  return dateRangeConditions(column, filters.from, filters.to, viewer.timezone);
}

/**
 * What a search term is matched against: the title, the description and, for a goal's closer, the goal it closes
 * (the lists name it by its goal, so the goal's name finds it). Needs the goals join of selectList().
 */
const textMatch = (term: string): SQL => or(ilike(tasks.title, term), ilike(tasks.description, term), and(eq(tasks.goalCloser, true), ilike(goals.title, term)))!;

/** The conditions every filter shares between the list and the board (status is handled by each); `scope` is which tasks at all (the main board unless told otherwise). */
export function filterConditions(viewer: Viewer, filters: TaskFilters, today: string, scope: SQL = visibleWork(viewer)): SQL[] {
  const where: SQL[] = [visibility(viewer), scope];
  if (filters.q) {
    where.push(textMatch(`%${escapeLike(filters.q)}%`));
  }
  if (filters.assignee === "me") where.push(assignedTo(viewer.userId));
  else if (filters.assignee === "none") where.push(unassigned);
  else if (filters.assignee) where.push(assignedTo(filters.assignee));
  if (filters.priority) where.push(eq(tasks.priority, filters.priority));
  const scoped = projectCondition(filters.project);
  if (scoped) where.push(scoped);
  if (filters.goal === "none") where.push(isNull(tasks.goalId));
  else if (filters.goal) where.push(inGoal(viewer, filters.goal));
  if (filters.due === "overdue") where.push(sql`${tasks.dueDate} < ${today}::date`, isOpen());
  if (filters.due === "week") where.push(sql`${tasks.dueDate} between ${today}::date and ${today}::date + 6`);
  if (filters.due === "none") where.push(isNull(tasks.dueDate));
  where.push(...dateFilterConditions(viewer, filters));
  return where;
}

export const PAGE_SIZE = 50;

/**
 * The task list: filters from the URL (lib/tasks/filters.ts), one of five sorts, `limit` at a time (50) with a
 * keyset cursor (the id of the last row shown), so "Load more" never skips or repeats a row. Grouped tasks show
 * together (2026-11-11 log): the rest of a group on this page that matches the same filters but sorts onto a later
 * page is brought forward and appended (`groupMates`), for the list to draw beside its group; the cursor stays the
 * last row of the sorted page, and the list drops a row it already shows when the later page brings it again.
 */
export async function listTasks(viewer: Viewer, filters: TaskFilters, options: { today: string; cursor?: string | null; limit?: number }): Promise<TaskPage> {
  const limit = options.limit ?? PAGE_SIZE;
  const { today } = options;
  const where = filterConditions(viewer, filters, today);
  if (filters.status.length > 0) where.push(inArray(tasks.status, filters.status));
  else if (!filters.closed) where.push(isOpen());

  if (options.cursor) {
    const keys = sortKeys(filters.sort, "tasks", today);
    const cursorKeys = sortKeys(filters.sort, "cur", today);
    where.push(
      sql`(${sql.join([...keys, sql`${tasks.id}`], sql`, `)}) > (select ${sql.join([...cursorKeys, sql.raw(`"cur"."id"`)], sql`, `)} from "tasks" "cur" where "cur"."id" = ${options.cursor} and "cur"."org_id" = ${viewer.orgId})`,
    );
  }

  const rows = await selectList()
    .where(and(...where))
    .orderBy(...orderBy(filters.sort, today))
    .limit(limit + 1);
  const items = rows.slice(0, limit).map((row) => toListItem(row, viewer));
  const nextCursor = rows.length > limit ? items[items.length - 1].id : null;
  if (nextCursor === null) return { items, nextCursor };
  return { items: [...items, ...(await groupMates(viewer, items, where, orderBy(filters.sort, today)))], nextCursor };
}

/** How many tasks a page may pull forward to sit with their groups. */
const GROUP_MATES_LIMIT = 100;

/**
 * The tasks that share a group with a row of `items` and pass the same conditions, but are not among them: the part
 * of each group that a page cut off. In the list's own order.
 */
async function groupMates(viewer: Viewer, items: TaskListItem[], where: SQL[], order: SQL[]): Promise<TaskListItem[]> {
  const groupIds = [...new Set(items.flatMap((item) => (item.group ? [item.group.id] : [])))];
  if (groupIds.length === 0) return [];
  const rows = await selectList()
    .where(
      and(
        ...where,
        inArray(tasks.groupId, groupIds),
        notInArray(
          tasks.id,
          items.map((item) => item.id),
        ),
      ),
    )
    .orderBy(...order)
    .limit(GROUP_MATES_LIMIT);
  return rows.map((row) => toListItem(row, viewer));
}

/**
 * The board (`/home?view=board`): the same filters as the list, split into five status columns. Completed shows
 * only the last RECENTLY_FINISHED_DAYS days; a status filter narrows the board to those columns.
 */
export async function boardTasks(viewer: Viewer, filters: TaskFilters, options: { today: string }): Promise<BoardColumns> {
  // One project picked → its own statuses are the columns. All projects → one column per status kind
  // (every project's statuses differ; a task keeps its own label and colour inside its kind's column).
  if (filters.project === "") {
    const shown = boardKindColumns(viewer.statuses);
    const where = filterConditions(viewer, filters, options.today);
    where.push(
      sql`(${taskOpenSql()} or ${tasks.status} = 'completed')`,
      sql`(${tasks.status} <> 'completed' or ${tasks.completedAt} > now() - make_interval(days => ${RECENTLY_FINISHED_DAYS}))`,
    );
    if (filters.status.length > 0) where.push(inArray(tasks.status, filters.status));
    const rows = await selectList()
      .where(and(...where))
      .orderBy(...orderBy(filters.sort, options.today))
      .limit(500);
    return toBoardKindColumns(rows.map((row) => toListItem(row, viewer)), shown, viewer.catalogs);
  }
  const shown = boardStatuses(catalogOf(viewer.catalogs, filters.project));
  const statuses = filters.status.length > 0 ? shown.filter((status) => filters.status.includes(status.key)) : shown;
  if (statuses.length === 0) return toBoardColumns([], shown);
  const where = filterConditions(viewer, filters, options.today);
  where.push(
    inArray(tasks.status, statuses.map((status) => status.key)),
    sql`(${tasks.status} <> 'completed' or ${tasks.completedAt} > now() - make_interval(days => ${RECENTLY_FINISHED_DAYS}))`,
  );
  const rows = await selectList()
    .where(and(...where))
    .orderBy(...orderBy(filters.sort, options.today))
    .limit(500);
  return toBoardColumns(rows.map((row) => toListItem(row, viewer)), shown);
}

/**
 * The viewer's local tasks under the List and Board tabs' filters (2026-11-06 log): the same search, people,
 * priority, project, goal, due and date conditions as the main board, in the smart order. A status filter that
 * leaves out Not started hides them, since a local task has not started (nothing on it is work yet).
 */
export async function localTasks(viewer: Viewer, filters: TaskFilters, today: string, limit = 200): Promise<TaskListItem[]> {
  if (filters.status.length > 0 && !filters.status.includes("not_started")) return [];
  const rows = await selectList()
    .where(and(...filterConditions(viewer, filters, today, localOnly(viewer))))
    .orderBy(...orderBy(filters.sort, today))
    .limit(limit);
  return rows.map((row) => toListItem(row, viewer));
}

/** The viewer's local tasks in a project (or everywhere), newest first: Home's Local panel. */
export async function localTasksFor(viewer: Viewer, project = "", limit = 50): Promise<TaskListItem[]> {
  const rows = await selectList()
    .where(and(visibility(viewer), localOnly(viewer), projectCondition(project)))
    .orderBy(desc(tasks.createdAt), asc(tasks.id))
    .limit(limit);
  return rows.map((row) => toListItem(row, viewer));
}

/** What the palette may show: the main board, plus the viewer's own local tasks. */
const paletteScope = (viewer: Viewer): SQL => or(visibleWork(viewer), localOnly(viewer))!;

/** Title and description search for the command palette: open tasks first, then the most recently touched. */
export async function searchTasks(viewer: Viewer, q: string, limit = 8): Promise<TaskListItem[]> {
  const term = q.trim().slice(0, 100);
  if (term === "") return [];
  const like = `%${escapeLike(term)}%`;
  const rows = await selectList()
    .where(and(visibility(viewer), paletteScope(viewer), textMatch(like)))
    .orderBy(sql`((${taskClosedSql()}))`, desc(tasks.updatedAt))
    .limit(limit);
  return rows.map((row) => toListItem(row, viewer));
}

/** The tasks most recently touched in the workspace: what the palette offers before anything is typed. */
export async function recentTasks(viewer: Viewer, limit = 6): Promise<TaskListItem[]> {
  const rows = await selectList()
    .where(and(visibility(viewer), paletteScope(viewer)))
    .orderBy(desc(tasks.updatedAt))
    .limit(limit);
  return rows.map((row) => toListItem(row, viewer));
}

/**
 * The ⌘K palette's Recent list (2026-12-14): the tasks the viewer opened last, newest first, kept on the server so
 * it is the same on every device. Only tasks they may still read.
 */
export async function viewedTasks(viewer: Viewer, limit = 8): Promise<TaskListItem[]> {
  const rows = await selectList()
    .innerJoin(taskViews, and(eq(taskViews.taskId, tasks.id), eq(taskViews.userId, viewer.userId)))
    .where(and(visibility(viewer), paletteScope(viewer)))
    .orderBy(desc(taskViews.viewedAt))
    .limit(limit);
  return rows.map((row) => toListItem(row, viewer));
}

// --- attention, My Work --------------------------------------------------------------------------------------

const ATTENTION_RANK: Record<string, number> = { Overdue: 0, Blocked: 1, "Your approval": 2, "Awaiting approval": 3, Unassigned: 4, "Due soon": 5 };

/**
 * Open work in the workspace that needs someone's hand (Home and Members): overdue, blocked, awaiting approval,
 * unassigned, or due within DUE_SOON_DAYS. Each item carries one `reason`; the most pressing wins, then the
 * nearest due date.
 */
export async function attentionTasks(viewer: Viewer, today: string, limit = 50, project = ""): Promise<TaskListItem[]> {
  const rows = await db
    .select({ ...listColumns, approverId: tasks.approverId })
    .from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(goals, eq(goals.id, tasks.goalId))
    .where(
      and(
        visibility(viewer),
        liveOnly,
        projectCondition(project),
        isOpen(),
        or(eq(tasks.status, "blocked"), eq(tasks.status, "awaiting_approval"), sql`${tasks.dueDate} <= ${today}::date + ${DUE_SOON_DAYS}::int`, unassigned),
      ),
    );
  const items = rows.map((row) => {
    const nobody = row.assignees.length === 0;
    const kind = statusDefFor(viewer.catalogs, row).kind;
    const reason =
      row.dueDate !== null && row.dueDate < today
        ? "Overdue"
        : kind === "blocked"
          ? statusDefFor(viewer.catalogs, row).label
          : kind === "awaiting_approval"
            ? row.approverId === viewer.userId
              ? "Your approval"
              : statusDefFor(viewer.catalogs, row).label
            : nobody
              ? "Unassigned"
              : "Due soon";
    return { ...toListItem(row, viewer), reason };
  });
  items.sort((a, b) => ATTENTION_RANK[a.reason] - ATTENTION_RANK[b.reason] || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  return items.slice(0, limit);
}

export type ApprovalStagingTask = {
  id: string;
  title: string;
  priority: TaskPriority;
  dueDate: string | null;
  updatedAt: string;
  latestProgress: string | null;
  completionSummary: string | null;
  nextAction: string | null;
  approverId: string | null;
  project: { id: string; name: string } | null;
  /** The goal the task serves: what the decision touches. */
  goal: { id: string; title: string } | null;
  assignees: Person[];
  evidence: { url: string; label: string | null }[];
  /** Open comments: approving is refused until they are resolved. */
  openComments: number;
  /** Of those, the ones waiting for a task made from them (2026-11-11 log). */
  commentsWaitingOnTasks: number;
  policyChecklist: TaskPolicyItem[];
  /** Whether the viewer may approve or send it back: its named approver, or a leader (canApproveTask). */
  canApprove: boolean;
};

/**
 * Tasks waiting for approval across the workspace, along with their latest progress,
 * completion summaries, and evidence links so supervisors have the facts before approving.
 * `project` narrows them the way every list is: "" for all, or a project id.
 */
export async function approvalStagingTasks(viewer: Viewer, project = ""): Promise<ApprovalStagingTask[]> {
  const rows = await db
    .select({
      id: tasks.id,
      title: taskLabelSql,
      priority: tasks.priority,
      dueDate: tasks.dueDate,
      updatedAt: tasks.updatedAt,
      latestProgress: tasks.latestProgress,
      completionSummary: tasks.completionSummary,
      policyChecklist: tasks.policyChecklist,
      nextAction: tasks.nextAction,
      approverId: tasks.approverId,
      projectId: projects.id,
      projectName: projects.name,
      goalId: goals.id,
      goalTitle: goals.title,
      people: assigneesJson,
      openComments: openCommentsSql,
      commentsWaiting: commentsWaitingSql,
      evidence: sql<{ url: string; label: string | null }[]>`coalesce((select json_agg(json_build_object('url', l.url, 'label', l.label) order by l.created_at) from task_links l where l.task_id = ${tasks}.id), '[]'::json)`,
    })
    .from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(goals, eq(goals.id, tasks.goalId))
    .where(and(eq(tasks.orgId, viewer.orgId), liveOnly, projectCondition(project), eq(tasks.status, "awaiting_approval")))
    .orderBy(asc(tasks.updatedAt));

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    priority: row.priority,
    dueDate: row.dueDate,
    updatedAt: row.updatedAt.toISOString(),
    latestProgress: row.latestProgress,
    completionSummary: row.completionSummary,
    nextAction: row.nextAction,
    approverId: row.approverId,
    project: row.projectId && row.projectName ? { id: row.projectId, name: row.projectName } : null,
    goal: row.goalId && row.goalTitle ? { id: row.goalId, title: row.goalTitle } : null,
    assignees: row.people,
    evidence: row.evidence,
    openComments: row.openComments,
    commentsWaitingOnTasks: row.commentsWaiting,
    policyChecklist: row.policyChecklist ?? [],
    canApprove: !isStakeholder(viewer) && (isLeader(viewer) || row.approverId === viewer.userId),
  }));
}

/** What narrows My Work: the project scope, and an optional date range (the List tab's "Dates" filter). */
export type MyWorkOptions = { project?: string; dates?: Pick<TaskFilters, "dateField" | "from" | "to"> };

/**
 * Everything My Work groups, in one query: my open work and my recently finished work, approvals I owe, and my
 * local tasks (mine whoever they are assigned to: nobody else sees them). With a date range, "recently finished" is
 * whatever completed inside it instead of the last two weeks.
 */
export async function myWorkRows(viewer: Viewer, options: MyWorkOptions = {}): Promise<MyWorkRow[]> {
  const me = viewer.userId;
  const dated = options.dates !== undefined && options.dates.dateField !== "" && (options.dates.from !== "" || options.dates.to !== "");
  const finished = dated ? eq(tasks.status, "completed") : sql`(${tasks.status} = 'completed' and ${tasks.completedAt} > now() - make_interval(days => ${RECENTLY_FINISHED_DAYS}))`;
  const rows = await db
    .select({
      ...listColumns,
      mine: sql<boolean>`${assignedTo(me)}`,
      approverId: tasks.approverId,
      sortRank: tasks.sortRank,
      completedAt: tasks.completedAt,
      lastStatusKind: sql<string | null>`(select a.kind::text from task_activity a where a.task_id = ${tasks}.id and a.kind in ('sent_back', 'approval_requested', 'approved', 'status_changed', 'blocked', 'unblocked', 'completed', 'reopened', 'rejected') order by a.created_at desc limit 1)`,
    })
    .from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(goals, eq(goals.id, tasks.goalId))
    .where(
      and(
        visibility(viewer),
        or(visibleWork(viewer), localOnly(viewer)),
        projectCondition(options.project ?? ""),
        ...(options.dates ? dateFilterConditions(viewer, options.dates) : []),
        or(and(assignedTo(me), or(isOpen(), finished)), and(eq(tasks.approverId, me), eq(tasks.status, "awaiting_approval")), localOnly(viewer)),
      ),
    );
  return rows.map((row) => ({
    item: toListItem(row, viewer),
    approverId: row.approverId,
    mine: row.mine,
    sortRank: row.sortRank,
    completedAt: row.completedAt,
    sentBack: statusDefFor(viewer.catalogs, row).kind === "in_progress" && row.lastStatusKind === "sent_back",
  }));
}

/** My Work's four groups (Needs attention · Continue working · Waiting on others · Recently finished). */
export async function myWorkGroups(viewer: Viewer, today: string, options: MyWorkOptions = {}): Promise<MyWorkGroups> {
  return groupMyWork(await myWorkRows(viewer, options), viewer.userId, today, viewer.catalogs);
}

/**
 * "Pick up where you left off": the viewer's work they can act on now, in My Work order (Needs attention with
 * its reasons, then Continue working). Waiting and finished work is left out. Home shows the first five.
 */
export async function myWorkTasks(viewer: Viewer, project = ""): Promise<TaskListItem[]> {
  return resumeOrder(await myWorkGroups(viewer, todayFor(viewer), { project }));
}

/**
 * The open comments that tag the viewer, newest first — My Work's "Tagged in comments" section, which shows the
 * comments themselves with enough of their task to know what each is about (the 2026-12-03 ticket: a dedicated
 * group above Needs attention, replacing mentions-as-attention-reason). A resolved comment, or one on a task the
 * viewer cannot see, drops out.
 */
export async function myWorkMentions(viewer: Viewer, project = ""): Promise<TaggedComment[]> {
  const rows = await db
    .select({
      id: taskUpdates.id,
      body: taskUpdates.body,
      createdAt: taskUpdates.createdAt,
      authorId: users.id,
      authorName: users.name,
      authorEmail: users.email,
      authorImage: users.image,
      taskId: tasks.id,
      taskTitle: taskLabelSql,
      taskStatus: tasks.status,
      projectId: projects.id,
      projectName: projects.name,
    })
    .from(taskUpdates)
    .innerJoin(tasks, eq(tasks.id, taskUpdates.taskId))
    .innerJoin(users, eq(users.id, taskUpdates.authorId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        eq(tasks.orgId, viewer.orgId),
        or(visibleWork(viewer), localOnly(viewer)),
        projectCondition(project),
        eq(taskUpdates.kind, "comment"),
        isNull(taskUpdates.resolvedAt),
        sql`${viewer.userId} = any(${taskUpdates.mentions})`,
      ),
    )
    .orderBy(desc(taskUpdates.createdAt))
    .limit(50);
  return rows.map((row) => ({
    id: row.id,
    body: row.body,
    author: { id: row.authorId, name: row.authorName, email: row.authorEmail, image: row.authorImage },
    at: row.createdAt.toISOString(),
    task: { id: row.taskId, title: row.taskTitle, status: row.taskStatus },
    project: row.projectId && row.projectName ? { id: row.projectId, name: row.projectName } : null,
  }));
}

// --- projects, goals, counts, workload ---------------------------------------------------------------------

const groupedOrder = (viewer: Viewer, today: string) => [sql`((${taskClosedSql()}))`, ...orderBy("smart", today)];

/** Every live task in a project (open first, in the smart order), for the project page to group by status. */
export async function tasksForProject(viewer: Viewer, projectId: string): Promise<TaskListItem[]> {
  const rows = await selectList()
    .where(and(visibility(viewer), visibleWork(viewer), eq(tasks.projectId, projectId)))
    .orderBy(...groupedOrder(viewer, todayFor(viewer)))
    .limit(500);
  return rows.map((row) => toListItem(row, viewer));
}

/** Every live task serving a goal: linked to it or to one of its sub-goals (open first, the goal's closer after the work it waits for). */
export async function tasksForGoal(viewer: Viewer, goalId: string): Promise<TaskListItem[]> {
  const today = todayFor(viewer);
  const rows = await selectList()
    .where(and(visibility(viewer), visibleWork(viewer), inGoal(viewer, goalId)))
    .orderBy(sql`((${taskClosedSql()}))`, asc(tasks.goalCloser), ...orderBy("smart", today))
    .limit(500);
  return rows.map((row) => toListItem(row, viewer));
}

/** The open tasks of several goals at once (the Goals page lists a few under each goal), keyed by goal id. */
export async function openTasksForGoals(viewer: Viewer, goalIds: string[]): Promise<Map<string, TaskListItem[]>> {
  const out = new Map<string, TaskListItem[]>(goalIds.map((id) => [id, []]));
  if (goalIds.length === 0) return out;
  const rows = await selectList()
    .where(and(visibility(viewer), visibleWork(viewer), isOpen(), inArray(tasks.goalId, goalIds)))
    .orderBy(asc(tasks.goalCloser), ...orderBy("smart", todayFor(viewer)))
    .limit(1000);
  for (const row of rows) {
    if (row.goalId === null) continue;
    out.get(row.goalId)?.push(toListItem(row, viewer));
  }
  return out;
}

type ProgressRow = { key: string; taskId: string; status: string; dueDate: string | null; projectId: string | null };

/** Counts each (key, task) pair once. */
function tallyProgress(rows: ProgressRow[], keys: string[], today: string, catalogs: StatusCatalogs): Map<string, TaskProgress> {
  const out = new Map<string, TaskProgress>(keys.map((key) => [key, { completed: 0, total: 0, blocked: 0, overdue: 0 }]));
  const seen = new Set<string>();
  for (const row of rows) {
    const pair = `${row.key}:${row.taskId}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const tally = out.get(row.key);
    if (!tally) continue;
    tally.total += 1;
    const def = statusDefFor(catalogs, row);
    if (def.kind === "completed" || def.kind === "merged") tally.completed += 1;
    if (def.kind === "blocked") tally.blocked += 1;
    if (!def.closed && row.dueDate !== null && row.dueDate < today) tally.overdue += 1;
  }
  return out;
}

/**
 * What progress is counted over: every status but the closed-without-completion ones (Rejected, Cancelled and any
 * custom closed status). Such a task will never be completed, so it is in neither the done nor the total: a goal
 * with three tasks done and one cancelled is three of three, not three of four, and is not "behind pace" because
 * of it (2026-11-11 log). A merged sub-task is completed work (2026-11-24 log, the task model): it is in the total
 * and in the done. The reports' own pace counts the same way (`countsTowardsPace` in lib/reports/data.ts).
 */
export const countsTowardsProgress = taskCountsProgressSql;

/**
 * Progress per goal (completed / total, plus blocked and overdue), counting the live tasks linked to the goal and
 * to its sub-goals. Tasks closed without being completed are left out of the total (`countsTowardsProgress`). Every
 * id asked for gets an entry, zeros included.
 */
export async function progressForGoals(viewer: Viewer, goalIds: string[]): Promise<Map<string, TaskProgress>> {
  if (goalIds.length === 0) return new Map();
  // A sub-goal's tasks count for the sub-goal and roll up into its parent.
  const children = await db
    .select({ id: goals.id, parentGoalId: goals.parentGoalId })
    .from(goals)
    .where(and(eq(goals.orgId, viewer.orgId), inArray(goals.parentGoalId, goalIds)));
  const parentOf = new Map(children.map((child) => [child.id, child.parentGoalId!]));
  const allIds = [...new Set([...goalIds, ...parentOf.keys()])];
  const direct = await db
    .select({ taskId: tasks.id, status: tasks.status, dueDate: tasks.dueDate, key: tasks.goalId, projectId: tasks.projectId })
    .from(tasks)
    .where(and(visibility(viewer), liveOnly, taskCountsProgressSql(), inArray(tasks.goalId, allIds)));
  const rows: ProgressRow[] = [];
  for (const row of direct) {
    if (row.key === null) continue;
    if (goalIds.includes(row.key)) rows.push({ ...row, key: row.key });
    const parent = parentOf.get(row.key);
    if (parent !== undefined && goalIds.includes(parent)) rows.push({ ...row, key: parent });
  }
  return tallyProgress(rows, goalIds, todayFor(viewer), viewer.catalogs);
}

/** Progress per project, the same shape as progressForGoals: every live task in the project. */
export async function progressForProjects(viewer: Viewer, projectIds: string[]): Promise<Map<string, TaskProgress>> {
  if (projectIds.length === 0) return new Map();
  const rows = await db
    .select({ key: tasks.projectId, taskId: tasks.id, status: tasks.status, dueDate: tasks.dueDate, projectId: tasks.projectId })
    .from(tasks)
    .where(and(visibility(viewer), liveOnly, taskCountsProgressSql(), inArray(tasks.projectId, projectIds)));
  return tallyProgress(
    rows.filter((row): row is ProgressRow => row.key !== null),
    projectIds,
    todayFor(viewer),
    viewer.catalogs,
  );
}

const countIf = (condition: SQL) => sql<number>`(count(*) filter (where ${condition}))::int`;

/**
 * The count tiles on Home: open work, work completed since `since`, and the three kinds of trouble.
 * Facts, never scores.
 */
export async function taskCounts(viewer: Viewer, options: { today: string; since: Date; project?: string }): Promise<TaskCounts> {
  const [row] = await db
    .select({
      active: countIf(isOpen()),
      completed: countIf(and(eq(tasks.status, "completed"), gte(tasks.completedAt, options.since))!),
      overdue: countIf(and(isOpen(), sql`${tasks.dueDate} < ${options.today}::date`)!),
      blocked: countIf(eq(tasks.status, "blocked")),
      awaiting: countIf(eq(tasks.status, "awaiting_approval")),
    })
    .from(tasks)
    .where(and(visibility(viewer), liveOnly, projectCondition(options.project ?? "")));
  return row ?? { active: 0, completed: 0, overdue: 0, blocked: 0, awaiting: 0 };
}

/**
 * Open work per person (Home's Workload): every worker, even with nothing assigned, then an "Unassigned" row
 * (person null) when open work has nobody on it. A task with three people on it is in three rows. Each row also
 * counts the tasks the person was on that were completed since `since` (2026-12-05: Home's period, like its
 * Completed tile), so the list can be ordered by open or by completed work.
 */
export async function workload(viewer: Viewer, project = "", since?: Date): Promise<WorkloadRow[]> {
  if (isStakeholder(viewer)) return [];
  const today = todayFor(viewer);
  const [workers, rows, done] = await Promise.all([
    listWorkers(viewer),
    selectList()
      .where(and(visibility(viewer), liveOnly, projectCondition(project), isOpen()))
      .orderBy(...orderBy("smart", today)),
    db
      .select({ personId: taskAssignees.userId, n: sql<number>`count(*)::int` })
      .from(taskAssignees)
      .innerJoin(tasks, eq(tasks.id, taskAssignees.taskId))
      .where(and(visibility(viewer), liveOnly, projectCondition(project), eq(tasks.status, "completed"), since ? gte(tasks.completedAt, since) : undefined))
      .groupBy(taskAssignees.userId),
  ]);
  const completedBy = new Map(done.map((row) => [row.personId, row.n]));
  const byPerson = new Map<string | null, TaskListItem[]>();
  const people = new Map<string, Person>();
  for (const row of rows) {
    const item = toListItem(row, viewer);
    if (item.assignees.length === 0) byPerson.set(null, [...(byPerson.get(null) ?? []), item]);
    for (const person of item.assignees) {
      people.set(person.id, person);
      byPerson.set(person.id, [...(byPerson.get(person.id) ?? []), item]);
    }
  }
  const summarise = (person: Person | null, active: TaskListItem[]): WorkloadRow => ({
    person,
    active,
    blocked: active.filter((item) => statusDef(catalogOf(viewer.catalogs, item.project?.id), item.status).kind === "blocked").length,
    overdue: active.filter((item) => item.dueDate !== null && item.dueDate < today).length,
    completed: person === null ? 0 : (completedBy.get(person.id) ?? 0),
  });
  const out = workers.map((worker) => summarise({ id: worker.userId, name: worker.name, email: worker.email, image: worker.image }, byPerson.get(worker.userId) ?? []));
  // Someone who left the workspace can still hold open work; they are listed after the members.
  for (const [key, active] of byPerson) {
    if (key !== null && !workers.some((worker) => worker.userId === key)) out.push(summarise(people.get(key) ?? null, active));
  }
  const nobody = byPerson.get(null);
  if (nobody) out.push(summarise(null, nobody));
  return out;
}

/** Narrows the feed: which kinds (the activity filter), and older than a cursor (paging). */
export type ActivityOptions = {
  kinds?: readonly TaskActivityKind[];
  /** In a DM, show both participants' actions, except the ones already shown as a comment card in that DM. */
  directPeer?: string;
  /** A null id includes the entire millisecond when a chat message starts the next page. */
  before?: { at: string; id: string | null };
};

/**
 * Task activity in the workspace, newest first (Home's Recent Activity and the full history it opens, 2026-12-06): the
 * kinds the person's activity filter picks (lib/activity/types.ts), decisions and problems by default. Only tasks
 * the viewer may see in a list (visibleWork): someone else's local task never shows.
 */
export async function recentActivity(viewer: Viewer, limit: number, since?: Date, project = "", options: ActivityOptions = {}): Promise<ActivityFeedItem[]> {
  const actor = alias(users, "actor_user");
  const kinds = options.kinds ?? kindsFor(DEFAULT_ACTIVITY_TYPES);
  if (kinds.length === 0) return [];
  const where: SQL[] = [eq(taskActivity.orgId, viewer.orgId), visibility(viewer), visibleWork(viewer), inArray(taskActivity.kind, [...kinds])];
  if (since) where.push(gte(taskActivity.createdAt, since));
  if (options.directPeer) {
    const pair = [viewer.userId, options.directPeer];
    where.push(inArray(taskActivity.actorId, pair), sql`(${taskActivity.kind} not in ('commented', 'comment_tagged') or not exists (
      select 1 from chat_messages cm
      where cm.org_id = ${taskActivity}.org_id and cm.comment_id = ${taskActivity}.after->>'commentId'
        and cm.sender_id = ${taskActivity}.actor_id and cm.recipient_id in (${viewer.userId}, ${options.directPeer})
        and cm.created_at = ${taskActivity}.created_at
    ))`);
  }
  if (options.before) {
    const { at, id } = options.before;
    where.push(id === null
      ? sql`date_trunc('milliseconds', ${taskActivity.createdAt}) <= ${at}::timestamptz`
      : sql`(date_trunc('milliseconds', ${taskActivity.createdAt}), ${taskActivity.id}) < (${at}::timestamptz, ${id})`);
  }
  const scoped = projectCondition(project);
  if (scoped) where.push(scoped);
  const rows = await db
    .select({
      id: taskActivity.id,
      kind: taskActivity.kind,
      note: taskActivity.note,
      before: taskActivity.before,
      after: taskActivity.after,
      createdAt: taskActivity.createdAt,
      taskId: tasks.id,
      taskTitle: taskLabelSql,
      projectId: tasks.projectId,
      actorId: actor.id,
      actorName: actor.name,
      actorEmail: actor.email,
      actorImage: actor.image,
    })
    .from(taskActivity)
    .innerJoin(tasks, eq(tasks.id, taskActivity.taskId))
    .innerJoin(actor, eq(actor.id, taskActivity.actorId))
    .where(and(...where))
    .orderBy(sql`date_trunc('milliseconds', ${taskActivity.createdAt}) desc`, desc(taskActivity.id))
    .limit(limit * 2);
  const today = todayFor(viewer);
  // An approval writes "approved" and "completed" together; the feed says it once.
  const approvals = rows.filter((row) => row.kind === "approved");
  const isApproval = (row: (typeof rows)[number]) =>
    row.kind === "completed" && approvals.some((approval) => approval.taskId === row.taskId && Math.abs(approval.createdAt.getTime() - row.createdAt.getTime()) < 1000);
  const kept = rows.filter((row) => !isApproval(row)).slice(0, limit);
  return kept.map((row) =>
    phraseFeed(
      {
        ...row,
        kind: row.kind as FeedKind,
        actor: { id: row.actorId, name: row.actorName, email: row.actorEmail, image: row.actorImage },
      },
      today,
      catalogOf(viewer.catalogs, row.projectId),
    ),
  );
}

// --- one task ---------------------------------------------------------------------------------------------------

type PersonColumns = { id: AnyPgColumn; name: AnyPgColumn; email: AnyPgColumn; image: AnyPgColumn };
const personJson = (table: PersonColumns) => sql`json_build_object('id', ${table.id}, 'name', ${table.name}, 'email', ${table.email}, 'image', ${table.image})`;

const scopeOf = (task: { orgId: string; createdBy: string; approverId: string | null; proposalStatus: ProposalStatus | null; workflowPolicyId?: string | null; policyChecklist?: TaskPolicyItem[] }, assignees: Person[] | string[]): TaskScope => ({
  orgId: task.orgId,
  assigneeIds: assignees.map((each) => (typeof each === "string" ? each : each.id)),
  createdBy: task.createdBy,
  approverId: task.approverId,
  proposalStatus: task.proposalStatus,
  generatedPolicyChild: Boolean(task.workflowPolicyId),
  hasWorkflowPolicy: task.policyChecklist?.some((item) => Boolean(item.policyId)) ?? false,
});

/** One task with everything its page shows, plus the scope its permission checks need (null when not found). */
export async function getTask(viewer: Viewer, id: string): Promise<{ detail: TaskDetail; scope: TaskScope } | null> {
  const [row] = await db
    .select({
      task: tasks,
      projectName: projects.name,
      projectCodeRedMode: projects.codeRedMode,
      requireStarted: projects.requireStarted,
      goalTitle: goals.title,
      assignees: assigneesJson,
      approvals: approvalsJson,
      needsSignOff: needsSignOffSql,
      openComments: openCommentsSql,
      commentsWaiting: commentsWaitingSql,
      parentTitle: parentTitleSql,
      subTasks: subTasksSql,
      groupName: groupNameSql,
      groupStatus: groupStatusSql,
      groupSize: groupSizeSql,
      fromComment: fromCommentJson,
      otherOpenGoalTasks: otherOpenGoalTasksSql,
      approver: sql<Person | null>`case when ${approverUser.id} is null then null else ${personJson(approverUser)} end`,
      creator: sql<Person>`${personJson(creatorUser)}`,
      lastUpdate: sql<{ author: Person; at: string } | null>`(select json_build_object('at', u.created_at, 'author', json_build_object('id', au.id, 'name', au.name, 'email', au.email, 'image', au.image)) from task_updates u join users au on au.id = u.author_id where u.task_id = ${tasks}.id and u.kind = 'progress' order by u.created_at desc limit 1)`,
    })
    .from(tasks)
    .innerJoin(creatorUser, eq(creatorUser.id, tasks.createdBy))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(goals, eq(goals.id, tasks.goalId))
    .leftJoin(approverUser, eq(approverUser.id, tasks.approverId))
    .where(and(eq(tasks.id, id), eq(tasks.orgId, viewer.orgId)));
  if (!row) return null;
  const t = row.task;
  const detail: TaskDetail = {
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    dueDate: t.dueDate,
    dueTime: t.dueTime,
    recurrence: t.recurrence ?? null,
    seriesId: t.seriesId,
    project: t.projectId && row.projectName ? { id: t.projectId, name: row.projectName } : null,
    codeRed: t.codeRed,
    projectCodeRedMode: row.projectCodeRedMode,
    requireStarted: row.requireStarted,
    goal: t.goalId && row.goalTitle ? { id: t.goalId, title: row.goalTitle } : null,
    parent: t.parentTaskId && row.parentTitle !== null ? { id: t.parentTaskId, title: row.parentTitle } : null,
    subTasks: row.subTasks,
    group: isLive(t) ? groupOf({ ...row, groupId: t.groupId }) : null,
    fromComment: fromCommentFor(viewer, row.fromComment),
    assignees: row.assignees,
    approver: row.approver,
    creator: row.creator,
    proposalStatus: t.proposalStatus,
    needsSignOff: row.needsSignOff,
    goalCloser: isCloser(t),
    closerWaitsFor: isCloser(t) ? row.otherOpenGoalTasks : 0,
    approvals: row.approvals.map((step) => ({ ...step, decidedAt: step.decidedAt ? new Date(step.decidedAt).toISOString() : null })),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    startedAt: t.startedAt?.toISOString() ?? null,
    completedAt: t.completedAt?.toISOString() ?? null,
    blockedReason: t.blockedReason,
    blockedBy: t.blockedBy,
    rejectionReason: t.rejectionReason,
    latestProgress: t.latestProgress,
    nextAction: t.nextAction,
    completionSummary: t.completionSummary,
    policyChecklist: t.policyChecklist ?? [],
    openComments: row.openComments,
    commentsWaitingOnTasks: row.commentsWaiting,
    lastUpdate: row.lastUpdate ? { author: row.lastUpdate.author, at: new Date(row.lastUpdate.at).toISOString() } : null,
  };
  if (detail.group && canReadTask(viewer, scopeOf(t, row.assignees))) await populateGroupControls(viewer, [detail.group]);
  return { detail, scope: scopeOf(t, row.assignees) };
}

/** A task's basics and permission scope: for read actions and the Update progress form. */
export async function getTaskBasics(viewer: Viewer, id: string) {
  const [row] = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      status: tasks.status,
      startedAt: tasks.startedAt,
      policyChecklist: tasks.policyChecklist,
      workflowPolicyId: tasks.workflowPolicyId,
      createdBy: tasks.createdBy,
      approverId: tasks.approverId,
      proposalStatus: tasks.proposalStatus,
      nextAction: tasks.nextAction,
      blockedReason: tasks.blockedReason,
      blockedBy: tasks.blockedBy,
      recurrence: tasks.recurrence,
      dueDate: tasks.dueDate,
      codeRed: tasks.codeRed,
      projectCodeRedMode: projects.codeRedMode,
      requireStarted: projects.requireStarted,
      projectId: tasks.projectId,
      parentTaskId: tasks.parentTaskId,
      parentTitle: parentTitleSql,
      openSubTasks: openSubTasksSql,
      goalCloser: tasks.goalCloser,
      goalId: tasks.goalId,
      goalTitle: goalTitleSql,
      otherOpenGoalTasks: otherOpenGoalTasksSql,
      assignees: assigneesJson,
      openComments: openCommentsSql,
      commentsWaiting: commentsWaitingSql,
      fromCommentRow: fromCommentJson,
    })
    .from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(tasks.id, id), eq(tasks.orgId, viewer.orgId)));
  if (!row) return null;
  const { assignees, fromCommentRow, ...basics } = row;
  const from = fromCommentFor(viewer, fromCommentRow);
  return {
    ...basics,
    /** Made from a comment: what closing or reopening this task does to that comment (the forms say it before the save). */
    fromComment: from === null ? null : { resolved: from.resolved, taskTitle: from.task?.title ?? null, taskKind: from.task === null ? null : statusDefFor(viewer.catalogs, from.task).kind, otherOpen: from.otherOpen },
    parent: row.parentTaskId && row.parentTitle !== null ? { id: row.parentTaskId, title: row.parentTitle } : null,
    /** A goal's closer: the goal it marks achieved and how many other tasks it still waits for. */
    closer: isCloser(row) ? { goalTitle: row.goalTitle, openOthers: row.otherOpenGoalTasks } : null,
    assigneeIds: assignees.map((person) => person.id),
    scope: scopeOf({ orgId: viewer.orgId, createdBy: row.createdBy, approverId: row.approverId, proposalStatus: row.proposalStatus, workflowPolicyId: row.workflowPolicyId, policyChecklist: row.policyChecklist }, assignees),
  };
}

/** A task's evidence links, oldest first. */
export async function listLinks(viewer: Viewer, taskId: string): Promise<EvidenceLink[]> {
  return db
    .select({ id: taskLinks.id, url: taskLinks.url, label: taskLinks.label, addedBy: taskLinks.addedBy })
    .from(taskLinks)
    .innerJoin(tasks, eq(tasks.id, taskLinks.taskId))
    .where(and(eq(taskLinks.taskId, taskId), eq(tasks.orgId, viewer.orgId)))
    .orderBy(asc(taskLinks.createdAt));
}

/**
 * The task row an action works on, locked (`select … for update`) for the rest of the transaction, with its
 * assignment, its open-comment count (the transition rules need it), its goal's title (a goal's closer is named by
 * it) and the scope its permission checks need. Null when the id is unknown or belongs to another workspace.
 */
export async function lockTask(tx: Tx, orgId: string, id: string) {
  const [row] = await tx
    .select({ task: tasks, projectCodeRedMode: projects.codeRedMode, requireStarted: projects.requireStarted, openComments: openCommentsSql, commentsWaitingOnTasks: commentsWaitingSql, goalTitle: goalTitleSql })
    .from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(tasks.id, id), eq(tasks.orgId, orgId)))
    .for("update", { of: tasks });
  if (!row) return null;
  const t = { ...row.task, projectCodeRedMode: row.projectCodeRedMode, requireStarted: row.requireStarted, goalCloser: isCloser(row.task), openComments: row.openComments, commentsWaitingOnTasks: row.commentsWaitingOnTasks, goalTitle: row.goalTitle };
  const assignment = await assignmentOf(tx, t.id);
  return { task: t, assignment, scope: scopeOf(t, assignment) };
}

/** The live tasks attached to one task (sub-tasks, 2026-11-08 log), in the smart order, for its page. */
export async function tasksForParent(viewer: Viewer, parentId: string): Promise<TaskListItem[]> {
  const today = todayFor(viewer);
  const rows = await selectList()
    .where(and(visibility(viewer), visibleWork(viewer), eq(tasks.parentTaskId, parentId)))
    .orderBy(...groupedOrder(viewer, today));
  return rows.map((row) => toListItem(row, viewer));
}

/**
 * The tasks of one group the viewer may see (2026-11-11 log), open first in the smart order: the task page lists
 * them, the task itself included, so the group reads there the way it does in a list.
 */
export async function tasksForGroup(viewer: Viewer, groupId: string): Promise<TaskListItem[]> {
  const today = todayFor(viewer);
  const rows = await selectList()
    .where(and(visibility(viewer), liveOnly, eq(tasks.groupId, groupId)))
    .orderBy(...groupedOrder(viewer, today));
  return rows.map((row) => toListItem(row, viewer));
}

/** Open live tasks attached to a task, inside a transaction: a parent cannot be completed while there are any. */
export async function openSubTasks(tx: Tx, orgId: string, parentId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(eq(tasks.orgId, orgId), eq(tasks.parentTaskId, parentId), liveOnly, isOpen()));
  return row?.n ?? 0;
}

/** The ids of every task attached to a task, inside a transaction: they move with it and are counted against it. */
export async function subTaskIds(tx: Tx, orgId: string, parentId: string): Promise<string[]> {
  const rows = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.orgId, orgId), eq(tasks.parentTaskId, parentId)));
  return rows.map((row) => row.id);
}

/** Whether another occurrence of a repeating series is still open (so finishing one never makes two next ones). */
export async function seriesHasOpenTask(tx: Tx, orgId: string, seriesId: string, exceptId: string): Promise<boolean> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(eq(tasks.orgId, orgId), eq(tasks.seriesId, seriesId), ne(tasks.id, exceptId), isOpen()));
  return (row?.n ?? 0) > 0;
}

// --- pickers --------------------------------------------------------------------------------------------------------

/** The workers who can be assigned, take over or approve a task, with their role (for default approvers and labels). */
export async function taskPeople(viewer: Viewer): Promise<PersonOption[]> {
  const workers = await listWorkers(viewer);
  return workers.map((worker) => ({ id: worker.userId, name: worker.name, email: worker.email, image: worker.image, role: worker.role }));
}

/** A sub-goal is offered as "Parent › Sub-goal", so two goals with similar names stay apart in a short list. */
export const goalOptionLabel = (title: string, parentTitle: string | null): string => (parentTitle ? `${parentTitle} › ${title}` : title);

/**
 * The projects and goals new work can join: the active ones, by name (goals grouped by project, sub-goals after
 * their parent). Each says whether a task this viewer adds there starts local (`signOff`: the goal's rule first,
 * else the project's, unless the viewer skips that queue), so the forms can say so before the save.
 */
export async function activePlanning(viewer: Viewer): Promise<Pick<TaskFormOptions, "projects" | "goals">> {
  const projectSignOff = sql<boolean>`(${projects}.requires_approval and not exists (select 1 from approval_bypass b where b.project_id = ${projects}.id and b.user_id = ${viewer.userId}))`;
  const goalSignOff = sql<boolean>`(case when ${goals}.requires_approval then not exists (select 1 from approval_bypass b where b.goal_id = ${goals}.id and b.user_id = ${viewer.userId}) else ${projectSignOff} end)`;
  const [projectRows, goalRows] = await Promise.all([
    db
      .select({ id: projects.id, name: projects.name, signOff: projectSignOff })
      .from(projects)
      .where(and(eq(projects.orgId, viewer.orgId), eq(projects.status, "active")))
      .orderBy(asc(projects.name)),
    db
      .select({ id: goals.id, title: goals.title, projectId: goals.projectId, parentTitle: parentGoal.title, projectName: projects.name, signOff: goalSignOff })
      .from(goals)
      .innerJoin(projects, eq(projects.id, goals.projectId))
      .leftJoin(parentGoal, eq(parentGoal.id, goals.parentGoalId))
      .where(and(eq(goals.orgId, viewer.orgId), eq(goals.status, "active")))
      .orderBy(asc(projects.name), asc(sql`coalesce(${parentGoal.title}, ${goals.title})`), sql`${goals.parentGoalId} is not null`, asc(goals.title)),
  ]);
  const goalOptions: GoalOption[] = goalRows.map((row) => ({ id: row.id, title: goalOptionLabel(row.title, row.parentTitle), projectId: row.projectId, signOff: row.signOff }));
  return { projects: projectRows, goals: goalOptions };
}

/** What the New task form offers: the workers, the active projects and the active goals. */
export async function taskFormOptions(viewer: Viewer): Promise<TaskFormOptions> {
  const [people, planning, pinnedProjects] = await Promise.all([taskPeople(viewer), activePlanning(viewer), pinnedProjectIds(viewer)]);
  return {
    viewerId: viewer.userId,
    people: people.map(({ id, name, email, image }) => ({ id, name, email, image })),
    ...planning,
    pinnedProjects,
    canCapture: false,
    proposesOnly: isStakeholder(viewer),
    workflowPolicies: (await listWorkflowPolicies(viewer.orgId)).map(({ id, name }) => ({ id, name })),
  };
}
