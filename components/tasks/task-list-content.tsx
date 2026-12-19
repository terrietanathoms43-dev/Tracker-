import type { ReactNode } from "react";
import { loadTaskListSection } from "@/actions/task-list";
import { isLeader, isStakeholder, type Viewer } from "@/lib/permissions";
import { taskListSectionHref, type TaskListQuery, type GroupedTaskPage } from "@/lib/tasks/list-model";
import { TaskList } from "./task-list";

/** Server composition only: the page has already selected its scope and fetched its first batches. */
export function TaskListContent({ viewer, query, data, returnTo, between, toolbar, showOrder = true }: {
  viewer: Viewer; query: TaskListQuery; data: GroupedTaskPage; returnTo: string; between?: ReactNode; toolbar?: ReactNode; showOrder?: boolean;
}) {
  return <TaskList.Root key={JSON.stringify(query)} data={data} today={query.today} instance={`${viewer.userId}:${JSON.stringify(query)}`}
    readOnly={isStakeholder(viewer)} canDelete={isLeader(viewer)} loadAction={loadTaskListSection.bind(null, query)}
    links={Object.fromEntries(data.sections.map((section) => [section.key, taskListSectionHref(query, section.key, returnTo)]))}>
    <TaskList.Toolbar order={query.sort} showOrder={showOrder}>{toolbar}</TaskList.Toolbar>
    <div className="grid gap-5">
      <TaskList.Groups only={["code-red"]} />
      {between}
      <TaskList.Groups exclude={["code-red"]} />
      {data.sections.length === 0 ? <p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground">No tasks match this view.</p> : null}
    </div>
  </TaskList.Root>;
}
