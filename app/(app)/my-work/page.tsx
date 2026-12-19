import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MyWorkDates } from "@/components/tasks/my-work-dates";
import { QuickAddTask } from "@/components/tasks/quick-add-task";
import { ApprovalStaging } from "@/components/tasks/approval-staging";
import { TaggedCommentsSection } from "@/components/tasks/tagged-comments";
import { TaskListContent } from "@/components/tasks/task-list-content";
import { pendingProposals } from "@/lib/dal/approvals";
import { groupedTaskList } from "@/lib/dal/task-list";
import { approvalStagingTasks, myWorkMentions } from "@/lib/dal/tasks";
import { catchUpRecurrences } from "@/lib/dal/recurrence";
import { isStakeholder } from "@/lib/permissions";
import { scopedProject } from "@/lib/project-scope-server";
import { parseFilters, filtersToParams } from "@/lib/tasks/filters";
import type { TaskListQuery } from "@/lib/tasks/list-model";
import { dayKey } from "@/lib/time";
import { requireViewer } from "@/lib/viewer";

/** How many rows My Work's Waiting for approval shows before "Show all". */
const MY_WORK_APPROVAL_ROWS = 5;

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
  const [data, mentions, staging, pending] = await Promise.all([
    groupedTaskList(viewer, query),
    myWorkMentions(viewer, query.project),
    approvalStagingTasks(viewer, query.project),
    pendingProposals(viewer, query.project),
  ]);
  const approvals = staging.filter((task) => task.canApprove);
  const proposals = pending.filter((item) => item.canDecide);
  const add = <QuickAddTask composer today={today} defaults={scope?.status === "active" ? { projectId: scope.id } : {}} />;
  const empty = !data.sections.length && !mentions.length && !approvals.length && !proposals.length && !dates.from && !dates.to;
  if (empty) return <div className="mx-auto flex min-h-[65dvh] max-w-3xl flex-col justify-center gap-6">
    <h1 className="text-center text-2xl font-semibold tracking-tight sm:text-4xl">What do you wanna do next?</h1>
    {add}
    <p className="text-center text-sm text-muted-foreground">
      {scope ? "Nothing assigned to you in this project yet." : "It’s empty around here. Why not plan your first project!"}
    </p>
  </div>;

  return <div className="flex min-h-[calc(100dvh-10rem-var(--code-red-h,0px))] flex-col md:min-h-[calc(100dvh-3rem-var(--code-red-h,0px))]">
    <h1 className="sr-only">My Work</h1>
    <div className="flex-1">
      <TaskListContent viewer={viewer} query={query} data={data} returnTo={`/my-work?${params}`}
        toolbar={<MyWorkDates filters={dates} today={today} />}
        between={<>
          <ApprovalStaging tasks={approvals} proposals={proposals} hideWhenEmpty limit={MY_WORK_APPROVAL_ROWS} />
          <TaggedCommentsSection items={mentions} today={today} timeZone={viewer.timezone} catalogs={viewer.catalogs} />
        </>} />
    </div>
    <div className="sticky bottom-16 z-20 mt-4 bg-background/95 py-3 backdrop-blur md:bottom-0 md:py-4 print:hidden">
      {add}
    </div>
  </div>;
}
