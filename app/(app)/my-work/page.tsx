import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { MyWorkDates } from "@/components/tasks/my-work-dates";
import { QuickAddTask } from "@/components/tasks/quick-add-task";
import { TaggedCommentsSection } from "@/components/tasks/tagged-comments";
import { TaskListContent } from "@/components/tasks/task-list-content";
import { groupedTaskList } from "@/lib/dal/task-list";
import { myWorkMentions } from "@/lib/dal/tasks";
import { catchUpRecurrences } from "@/lib/dal/recurrence";
import { isStakeholder } from "@/lib/permissions";
import { scopedProject } from "@/lib/project-scope-server";
import { parseFilters, filtersToParams } from "@/lib/tasks/filters";
import type { TaskListQuery } from "@/lib/tasks/list-model";
import { dayKey } from "@/lib/time";
import { requireViewer } from "@/lib/viewer";

export const metadata: Metadata = { title: "My Work" };
export default async function MyWorkPage(props: PageProps<"/my-work">) {
  const viewer = await requireViewer();
  if (isStakeholder(viewer)) redirect("/home");
  await catchUpRecurrences(viewer);
  const [raw, scope] = await Promise.all([props.searchParams, scopedProject(viewer)]);
  const today = dayKey(new Date(), viewer.timezone);
  const dates = parseFilters(raw);
  const params = filtersToParams(dates);
  const query: TaskListQuery = { source: "my-work", orgId: viewer.orgId, project: scope?.id ?? "", goal: "", filters: Object.fromEntries(params), sort: dates.sort, today };
  const [data, mentions] = await Promise.all([groupedTaskList(viewer, query), myWorkMentions(viewer, query.project)]);
  return <>
    <PageHeader title="My Work" description={`Your assignments and approvals.${scope ? ` In ${scope.name}.` : ""}`} action={<MyWorkDates filters={dates} today={today} />} />
    <QuickAddTask today={today} defaults={scope?.status === "active" ? { projectId: scope.id } : {}} />
    <TaskListContent viewer={viewer} query={query} data={data} returnTo={`/my-work?${params}`}
      between={<TaggedCommentsSection items={mentions} today={today} timeZone={viewer.timezone} catalogs={viewer.catalogs} />} />
  </>;
}
