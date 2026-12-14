import "server-only";
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { goals, projects, tasks } from "@/db/schema";
import { GuardError } from "@/lib/action-result";
import { canSeeReports, isStakeholder, type Viewer } from "@/lib/permissions";
import { isClosedWithoutCompletion, statusDefFor } from "@/lib/statuses";
import { parseFilters } from "@/lib/tasks/filters";
import { attentionReason } from "@/lib/tasks/my-work";
import { LIST_BATCH, LIST_PAGE_SIZE, type GroupedTaskPage, type ListSectionPage, type TaskListQuery } from "@/lib/tasks/list-model";
import { statusSectionKey, statusSections } from "@/lib/tasks/list-status";
import { dayKey, formatDay } from "@/lib/time";
import { populateGroupControls } from "./task-groups";
import { viewedAtSql } from "./task-views";
import { filterConditions, liveOnly, localOnly, selectList, toListItem, visibleWork } from "./tasks";

type Definition = { key: string; label: string };
type Count = { key: string; total: number; taskCount: number };
type Selected = { id: string; matches: boolean; key: string; anchor: string; position: number; closedAt: string | null; approverId: string | null; sentBack: boolean; blockedReason: string | null; blockedBy: string | null; rejectionReason: string | null; completionSummary: string | null };

export async function goalDirectTaskCount(viewer: Viewer, goalId: string): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(tasks).where(and(eq(tasks.orgId, viewer.orgId), eq(tasks.goalId, goalId), eq(tasks.goalCloser, false), visibleWork(viewer)));
  return row.count;
}

/** Resolve membership on the server on EVERY request, including bound pagination actions. */
async function scopeFor(viewer: Viewer, query: TaskListQuery) {
  if (query.orgId !== viewer.orgId) throw new GuardError("forbidden");
  if (query.source === "scope" && (!canSeeReports(viewer) || !query.since)) throw new GuardError("forbidden");
  if (isStakeholder(viewer) && (query.source === "list" || query.source === "my-work")) throw new GuardError("forbidden");
  if (query.project && query.project !== "none") {
    const [project] = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.orgId, viewer.orgId), eq(projects.id, query.project)));
    if (!project) throw new GuardError("not_found");
  }
  if (query.source === "goal") {
    const [goal] = await db.select({ id: goals.id }).from(goals).where(and(eq(goals.orgId, viewer.orgId), eq(goals.id, query.goal)));
    if (!goal) throw new GuardError("not_found");
  }
  const filters = parseFilters(query.filters, query.project);
  if (query.source === "goal") filters.goal = query.goal;
  // Page boundaries always hold. A matching row may bring along readable relatives inside them.
  const visible = query.source === "scope" ? liveOnly : or(visibleWork(viewer), localOnly(viewer))!;
  const bounds = parseFilters({}, query.project);
  if (query.source === "goal") bounds.goal = query.goal;
  const where = filterConditions(viewer, bounds, query.today, visible);
  const matches = filterConditions(viewer, filters, query.today, visible);
  if (filters.status.length) matches.push(inArray(tasks.status, filters.status));
  return { where, matches };
}

/** Only narrow scalar columns are ranked. Expensive row details are fetched AFTER the batch is selected. */
export async function buildTaskListPlan(viewer: Viewer, query: TaskListQuery) {
  const { where, matches } = await scopeFor(viewer, query);
  const definitions: Definition[] = statusSections(viewer.catalogs, query.project, query.source === "scope").map(({ key, status }) => ({ key, label: status.label }));
  if (query.sort === "status") {
    // A cross-project group may use a status absent from the scoped project.
    const keys = new Set(definitions.map((section) => section.key));
    for (const { key, status } of statusSections(viewer.catalogs, "", query.source === "scope")) {
      if (!keys.has(key)) definitions.push({ key, label: status.label });
    }
    definitions.push({ key: "group:unset", label: "No group status" }, { key: "group:missing", label: "Unavailable group status" });
  }
  const values = Object.entries({ "": viewer.catalogs.default, ...viewer.catalogs.byProject }).flatMap(([project, catalog]) => catalog.map((s) => sql`(${project}::text, ${s.key}::text, ${statusSectionKey(s)}::text, ${s.closed}::boolean, ${s.kind}::text)`));
  const closed = sql`coalesce(c.closed, d.closed, false)`;
  const kind = sql`coalesce(c.kind, d.kind, 'open')`;
  const closedAt = sql`coalesce(tasks.closed_at, tasks.completed_at, (select max(a.created_at) from task_activity a where a.org_id = ${viewer.orgId} and a.task_id = tasks.id and a.after->>'status' = tasks.status))`;
  const codeRed = query.source === "project" || query.source === "my-work" || query.source === "scope";
  const red = sql`(tasks.code_red and projects.code_red_mode is not null and not ${closed} and ${liveOnly})`;
  let bucket: SQL = sql`coalesce(c.bucket, d.bucket, 'status:open:not started')`;
  const viewedAt = query.sort === "viewed" ? viewedAtSql(viewer) : sql`null::timestamptz`;
  if (query.sort === "priority") {
    bucket = sql`tasks.priority::text`;
    definitions.splice(0, definitions.length, ...["urgent", "high", "normal", "low"].map((key) => ({ key, label: key[0].toUpperCase() + key.slice(1) })));
  } else if (query.sort === "created" || query.sort === "updated") {
    const column = query.sort === "created" ? sql`tasks.created_at` : sql`tasks.updated_at`;
    bucket = sql`case when (${column} at time zone ${viewer.timezone})::date >= ${query.today}::date then 'today' when (${column} at time zone ${viewer.timezone})::date = ${query.today}::date - 1 then 'yesterday' else 'older' end`;
    definitions.splice(0, definitions.length, ...[{ key: "today", label: "Today" }, { key: "yesterday", label: "Yesterday" }, { key: "older", label: "Older" }]);
  } else if (query.sort === "viewed") {
    // Recently viewed (2026-12-14): when the viewer last opened it; never opened (or opened too long ago to be kept)
    // sorts into Older, after the ones they did open.
    bucket = sql`case when ${viewedAt} is null then 'older' when (${viewedAt} at time zone ${viewer.timezone})::date >= ${query.today}::date then 'today' when (${viewedAt} at time zone ${viewer.timezone})::date = ${query.today}::date - 1 then 'yesterday' else 'older' end`;
    definitions.splice(0, definitions.length, ...[{ key: "today", label: "Today" }, { key: "yesterday", label: "Yesterday" }, { key: "older", label: "Older" }]);
  } else if (query.sort === "due" || query.sort === "smart") {
    bucket = sql`case when tasks.due_date is null then 'none' when tasks.due_date < ${query.today}::date then case when ${closed} then 'earlier' else 'overdue' end when tasks.due_date = ${query.today}::date then 'today' when tasks.due_date = ${query.today}::date + 1 then 'tomorrow' when tasks.due_date <= ${query.today}::date + 7 then 'week' else 'later' end`;
    definitions.splice(0, definitions.length, ...Object.entries({ overdue: "Overdue", earlier: "Earlier", today: "Today", tomorrow: "Tomorrow", week: "Next 7 days", later: "Later", none: "No due date" }).map(([key, label]) => ({ key, label })));
  }
  if (codeRed) {
    definitions.unshift({ key: "code-red", label: "Code red" });
    bucket = sql`case when ${red} then 'code-red' else ${bucket} end`;
  }
  const since = query.since ?? query.today;
  if (query.source === "scope") where.push(sql`(not ${closed} or ${closedAt} >= (${since}::date::timestamp at time zone ${viewer.timezone}))`);
  // Approval obligations do not include unrelated historical tasks merely because the approver field persists.
  if (query.source === "my-work") matches.push(sql`(exists(select 1 from task_assignees a where a.task_id = tasks.id and a.user_id = ${viewer.userId}) or (${kind} = 'awaiting_approval' and tasks.approver_id = ${viewer.userId}) or ${localOnly(viewer)})`);
  // An entire saved group (including each parent's children) occupies one page slot.
  // Pick a stable leading task for order and date/priority placement, independently of the match.
  const leadOrder = query.sort === "priority"
    ? sql`closed, case priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, due_date nulls last`
    : query.sort === "due" || query.sort === "smart" ? sql`closed, due_date nulls last`
    : query.sort === "updated" ? sql`updated_at desc`
    : query.sort === "viewed" ? sql`viewed_at desc nulls last, updated_at desc` : sql`created_at desc`;
  const groupBucket = query.sort === "status"
    ? sql`case when g.id is null then lead.bucket when g.list_status is null then 'group:unset' else coalesce(gc.bucket, gd.bucket, 'group:missing') end`
    : sql`lead.bucket`;
  const base = sql`with catalog(project_id, status, bucket, closed, kind) as (values ${sql.join(values, sql`, `)}),
    readable as materialized (
      select tasks.id, tasks.parent_task_id, tasks.created_at, tasks.updated_at, tasks.due_date, tasks.priority,
        case when ${liveOnly} then tasks.group_id end as group_id, (${and(...matches)}) is true as matches,
        tasks.goal_closer, tasks.title, tasks.sort_rank, tasks.approver_id, ${viewedAt} as viewed_at, ${bucket} as bucket, ${closed} as closed, ${kind} as kind,
        case when ${closed} then ${closedAt} else null end as closed_at
      from tasks left join projects on projects.id = tasks.project_id and projects.org_id = ${viewer.orgId}
      left join goals on goals.id = tasks.goal_id and goals.org_id = ${viewer.orgId}
      left join catalog c on c.project_id = coalesce(tasks.project_id, '') and c.status = tasks.status
      left join catalog d on d.project_id = '' and d.status = tasks.status
      where ${and(...where)}
    ), eligible as (select * from readable where matches),
    families as (
      select e.*, coalesce(p.id, e.id) as anchor, coalesce(p.group_id, e.group_id) as family_group
      from readable e left join readable p on p.id = e.parent_task_id and (p.matches or p.group_id is not null)
    ), units as (
      select f.*, first_value(id) over w as unit_id, bool_or(bucket = 'code-red') over w as urgent,
        bool_or(matches) over w as included
      from families f
      where matches or family_group is not null
      window w as (partition by family_group, case when family_group is null then anchor end
        order by (anchor <> id), ${leadOrder}, id rows between unbounded preceding and unbounded following)
    ), members as (
      select u.id, u.unit_id as anchor, u.matches, u.approver_id, u.closed_at, u.closed, u.created_at,
        u.updated_at, u.due_date, u.priority, u.title, u.goal_closer, u.sort_rank, u.viewed_at,
        case when u.urgent then 'code-red' else ${groupBucket} end as section
      from units u join readable lead on lead.id = u.unit_id
      left join task_groups g on g.id = u.family_group and g.org_id = ${viewer.orgId}
      left join catalog gc on gc.project_id = coalesce(g.list_status->>'projectId', '') and gc.status = g.list_status->>'status'
      -- Like a task's own row (c, then d): a project without its own catalog follows the workspace default.
      left join catalog gd on gd.project_id = '' and gd.status = g.list_status->>'status'
      where u.included
    ), roots as (select * from members where id = anchor)`;
  let order = sql`r.created_at desc, r.id asc`;
  if (query.source === "scope" && query.sort === "status") order = sql`case when r.closed then r.closed_at end desc nulls last, case when not r.closed then r.due_date end asc nulls last, r.title, r.id`;
  else if (query.sort === "due" || query.sort === "smart" || query.sort === "priority") order = sql`r.due_date asc nulls last, case r.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, r.updated_at desc, r.id`;
  else if (query.sort === "updated") order = sql`r.updated_at desc, r.id`;
  else if (query.sort === "viewed") order = sql`r.viewed_at desc nulls last, r.updated_at desc, r.id`;
  if (query.sort === "smart") order = sql`case when r.due_date < ${query.today}::date and not r.closed then 0 else 1 end, r.due_date asc nulls last, case r.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, r.sort_rank desc, r.updated_at desc, r.id`;
  if (query.source === "goal") order = sql`r.goal_closer asc, ${order}`;
  return { base, order, definitions };
}

async function batch(viewer: Viewer, query: TaskListQuery, prepared: Awaited<ReturnType<typeof buildTaskListPlan>>, key?: string, offset = 0, limit = LIST_BATCH) {
  // Numbered pages rank only the requested section. Initial load ranks all sections once, never N queries.
  const selected = await db.execute<Selected>(sql`${prepared.base}, ranked as (
    select r.id, r.section, row_number() over(partition by r.section order by ${prepared.order})::int as position
    from roots r ${key === undefined ? sql`` : sql`where r.section = ${key}`}
  ) select m.id, m.matches, m.section as key, m.anchor, r.position, m.closed_at as "closedAt", m.approver_id as "approverId",
    t.blocked_reason as "blockedReason", t.blocked_by as "blockedBy", t.rejection_reason as "rejectionReason", t.completion_summary as "completionSummary",
    (select a.kind = 'sent_back' from task_activity a where a.org_id = ${viewer.orgId} and a.task_id = m.id
      and a.kind in ('sent_back','status_changed','approval_requested','approved','completed','reopened','blocked','unblocked','rejected') order by a.created_at desc limit 1) as "sentBack"
    from ranked r join members m on m.anchor = r.id join tasks t on t.id = m.id and t.org_id = ${viewer.orgId}
    where r.position > ${offset} and r.position <= ${offset + limit}
    order by r.section, r.position, (m.id <> m.anchor), m.created_at desc, m.id`);
  if (!selected.rows.length) return [];
  const rows = await selectList().where(and(eq(tasks.orgId, viewer.orgId), inArray(tasks.id, selected.rows.map((row) => row.id)), query.source === "scope" ? liveOnly : or(visibleWork(viewer), localOnly(viewer))));
  const items = new Map(rows.map((row) => [row.id, toListItem(row, viewer)]));
  await populateGroupControls(viewer, [...items.values()].map((item) => item.group));
  return selected.rows.flatMap((row) => {
    const item = items.get(row.id);
    if (!item) return [];
    if (!row.matches) item.contextOnly = true;
    if (row.matches && query.source === "my-work") item.reason = attentionReason({ item, mine: item.assignees.some((person) => person.id === viewer.userId), approverId: row.approverId, sortRank: 0, completedAt: null, sentBack: Boolean(row.sentBack) }, viewer.userId, query.today, viewer.catalogs) ?? undefined;
    if (query.source === "scope") {
      const status = statusDefFor(viewer.catalogs, { projectId: item.project?.id, status: item.status });
      const detail = status.kind === "completed" || status.kind === "merged" ? row.completionSummary
        : status.kind === "blocked" ? [row.blockedReason ?? status.label, row.blockedBy ? `Waiting on ${row.blockedBy}` : null].filter(Boolean).join(" · ")
        : isClosedWithoutCompletion(status) && row.rejectionReason ? `${status.label}: ${row.rejectionReason}` : undefined;
      item.listMeta = {
        attributes: { "data-scope-task": item.id, "data-added": item.createdAt && dayKey(new Date(item.createdAt), viewer.timezone) >= query.since! ? "yes" : "no" },
        badge: item.createdAt && dayKey(new Date(item.createdAt), viewer.timezone) >= query.since! ? "New this cycle" : undefined,
        context: [item.project?.name ?? "No project", item.goal?.title].filter(Boolean).join(" · "),
        note: detail ?? undefined,
        trailing: status.closed && row.closedAt ? `${status.label} ${formatDay(dayKey(new Date(row.closedAt), viewer.timezone), query.today)}` : undefined,
      };
    }
    return [{ ...row, item }];
  });
}

export async function groupedTaskList(viewer: Viewer, query: TaskListQuery): Promise<GroupedTaskPage> {
  const prepared = await buildTaskListPlan(viewer, query);
  const [counts, rows, summary] = await Promise.all([
    db.execute<Count>(sql`${prepared.base} select section as key, count(distinct anchor)::int as total, count(*) filter(where matches)::int as "taskCount" from members group by section`),
    batch(viewer, query, prepared),
    db.execute<GroupedTaskPage["summary"]>(sql`${prepared.base} select count(*)::int as total,
      count(*) filter(where kind in ('completed','merged'))::int as completed,
      count(*) filter(where kind not in ('completed','merged'))::int as "notCompleted",
      count(*) filter(where not closed and due_date < ${query.today}::date)::int as overdue,
      count(*) filter(where kind = 'blocked')::int as blocked,
      count(*) filter(where (created_at at time zone ${viewer.timezone})::date >= ${query.since ?? query.today}::date)::int as added from eligible`),
  ]);
  return {
    sections: prepared.definitions.flatMap((definition) => {
      const count = counts.rows.find((row) => row.key === definition.key);
      if (!count) return [];
      const matches = rows.filter((row) => row.key === definition.key);
      const shown = new Set(matches.map((row) => row.anchor)).size;
      return [{ ...definition, ...count, items: matches.map((row) => row.item), offset: 0, shown, hasMore: shown < count.total }];
    }),
    summary: summary.rows[0],
  };
}

export async function taskListSection(viewer: Viewer, query: TaskListQuery, key: string, offset: number, limit = LIST_BATCH): Promise<ListSectionPage> {
  const prepared = await buildTaskListPlan(viewer, query);
  const definition = prepared.definitions.find((entry) => entry.key === key);
  if (!definition) throw new GuardError("not_found");
  const count = await db.execute<Count>(sql`${prepared.base} select count(distinct anchor)::int as total, count(*) filter(where matches)::int as "taskCount" from members where section = ${key}`);
  const total = count.rows[0].total;
  const size = Math.min(limit, LIST_PAGE_SIZE);
  const start = Math.min(offset, Math.max(0, Math.ceil(total / size) - 1) * size);
  const rows = await batch(viewer, query, prepared, key, start, size);
  const shown = new Set(rows.map((row) => row.anchor)).size;
  return { ...definition, ...count.rows[0], items: rows.map((row) => row.item), offset: start, shown, hasMore: start + shown < total };
}
