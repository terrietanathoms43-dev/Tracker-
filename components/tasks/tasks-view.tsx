import { catalogOf } from "@/lib/statuses";
import { SearchX, SquareCheckBig } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { ApprovalStaging } from "@/components/tasks/approval-staging";
import { LastFilters } from "@/components/tasks/last-filters";
import { LocalTasksSection } from "@/components/tasks/local-section";
import { QuickAddTask } from "@/components/tasks/quick-add-task";
import { SelectionProvider } from "@/components/tasks/selection";
import { TaskBoard } from "@/components/tasks/task-board";
import { TaskList } from "@/components/tasks/task-list";
import { TaskToolbar } from "@/components/tasks/task-toolbar";
import { TabContentMotion } from "@/components/home/tab-motion";
import { ViewTabs } from "@/components/home/view-tabs";
import { Button } from "@/components/ui/button";
import { pendingProposals } from "@/lib/dal/approvals";
import { approvalStagingTasks, boardTasks, listTasks, localTasks, taskFormOptions } from "@/lib/dal/tasks";
import type { HomeTabConfig } from "@/lib/home-tabs";
import { isLeader, type Viewer } from "@/lib/permissions";
import type { ScopedProject } from "@/lib/project-scope-server";
import { boardKindColumns, boardStatuses } from "@/lib/tasks/board";
import { filtersToParams, isFiltered, tasksHref, type TaskFilters, type TaskView } from "@/lib/tasks/filters";
import { dayKey } from "@/lib/time";

// The List and Board tabs of /home: the main board (every live task in the workspace or the chosen project, and the
// proposals waiting for sign-off), filtered by the address, with the viewer's own local tasks in a Local section of
// their own above it while there are any (docs/PLAN.md, 2026-11-06 log).

/** "Find the thing": the task list or board under the /home tab row. */
export async function TasksView({ viewer, filters, view, tabsConfig, scope }: { viewer: Viewer; filters: TaskFilters; view: TaskView; tabsConfig: HomeTabConfig; scope: ScopedProject | null }) {
  const today = dayKey(new Date(), viewer.timezone);
  // The sort always travels in the list's own links (tabs, pages), Smart order included, so they keep this order
  // whatever the person's saved sort is (2026-12-06). "Back to your last view" remembers the filters alone.
  const query = filtersToParams(filters);
  query.set("sort", filters.sort);
  const filtersOnly = filtersToParams({ ...filters, sort: "smart" }).toString();
  const [options, page, columns, local, staging, pending] = await Promise.all([
    taskFormOptions(viewer),
    view === "list" ? listTasks(viewer, filters, { today }) : null,
    view === "board" ? boardTasks(viewer, filters, { today }) : null,
    localTasks(viewer, filters, today),
    // The List tab carries the Overview's Waiting for approval section too (2026-12-06), shown while anything waits.
    view === "list" ? approvalStagingTasks(viewer, filters.project) : [],
    view === "list" ? pendingProposals(viewer, filters.project) : [],
  ]);
  const empty = page ? page.items.length === 0 : columns ? Object.values(columns).every((items) => items.length === 0) : true;

  return (
    <>
      {/* The tab row is the top of the page here (only Overview has a greeting above it); the heading stays for
          screen readers, and the selected tab names the page for everyone else. */}
      <ViewTabs active={view} query={query.toString()} config={tabsConfig} />
      <TabContentMotion tab={view}>
        {/* First inside the content, not above the tab row: an absolutely placed first element makes the router scroll the page to it on arrival. */}
        <h1 className="sr-only">Tasks</h1>
        {scope ? <p className="-mt-1 mb-3 text-sm text-muted-foreground">In {scope.name}</p> : null}
        <QuickAddTask today={today} defaults={scope && scope.status === "active" ? { projectId: scope.id } : {}} />
        <TaskToolbar filters={filters} view={view} people={options.people} goals={options.goals} today={today} statuses={filters.project === "" ? viewer.statuses : catalogOf(viewer.catalogs, filters.project)} />
        <LastFilters current={filtersOnly} view={view} />
        {staging.length + pending.length > 0 ? (
          <div className="mb-5">
            <ApprovalStaging tasks={staging} proposals={pending} hideWhenEmpty />
          </div>
        ) : null}
        {local.length > 0 ? (
          <div className="mb-6">
            <LocalTasksSection items={local} today={today} />
          </div>
        ) : null}
        {empty ? (
          isFiltered(filters) ? (
            <EmptyState
              icon={SearchX}
              title="Nothing matches these filters"
              action={
                <Button asChild variant="outline">
                  <Link href={tasksHref({ sort: filters.sort }, view, true)}>Clear filters</Link>
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={SquareCheckBig}
              title={local.length > 0 ? "Nothing on the main board yet" : view === "board" ? "No tasks yet" : "No open tasks"}
              description={
                local.length > 0
                  ? "Your local tasks above are yours alone until you send them on."
                  : scope
                    ? `Nothing in ${scope.name} yet. Add the first task above, or pick All projects in the navigation.`
                    : view === "board"
                      ? "Add the first one above and it will show up in its column."
                      : "Add the first one above, or switch on Show closed to see finished work."
              }
            />
          )
        ) : page ? (
          <SelectionProvider canDelete={isLeader(viewer)}>
            {filters.sort === "smart" || filters.sort === "due" ? (
              // In date order the list draws one card per date section itself, with gaps between them.
              <TaskList page={page} today={today} query={Object.fromEntries(query)} dateSections />
            ) : (
              <div className="overflow-hidden rounded-lg border bg-card">
                <TaskList page={page} today={today} query={Object.fromEntries(query)} />
              </div>
            )}
          </SelectionProvider>
        ) : columns ? (
          <TaskBoard columns={columns} today={today} statuses={filters.project === "" ? boardKindColumns(viewer.statuses) : (() => { const board = boardStatuses(catalogOf(viewer.catalogs, filters.project)); return filters.status.length > 0 ? board.filter((status) => filters.status.includes(status.key)) : board; })()} />
        ) : null}
      </TabContentMotion>
    </>
  );
}
