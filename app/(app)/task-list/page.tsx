import Link from "next/link";
import { notFound } from "next/navigation";
import { TaskList } from "@/components/tasks/task-list";
import { TaskListReturn } from "@/components/tasks/task-list-return";
import { GroupSaveProvider } from "@/components/tasks/group-save";
import { SelectionProvider } from "@/components/tasks/selection";
import { taskListSection } from "@/lib/dal/task-list";
import { taskListQuerySchema, taskListSectionHref, safeListReturn, LIST_PAGE_SIZE, listPageNumbers } from "@/lib/tasks/list-model";
import { isLeader, isStakeholder } from "@/lib/permissions";
import { requireViewer } from "@/lib/viewer";
import { GuardError } from "@/lib/action-result";

export const metadata = { title: "Task list" };
export default async function TaskListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await requireViewer();
  const raw = await searchParams;
  let input: unknown;
  try { input = JSON.parse(typeof raw.list === "string" ? raw.list : ""); } catch { notFound(); }
  const parsed = taskListQuerySchema.safeParse(input);
  if (!parsed.success || typeof raw.section !== "string" || raw.section.length > 300) notFound();
  const query = parsed.data;
  const requested = typeof raw.page === "string" ? Number(raw.page) : 1;
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 1_000_000 ? requested : 1;
  const section = await taskListSection(viewer, query, raw.section, (page - 1) * LIST_PAGE_SIZE, LIST_PAGE_SIZE).catch((error: unknown) => {
    if (error instanceof GuardError) notFound();
    throw error;
  });
  const current = Math.floor(section.offset / LIST_PAGE_SIZE) + 1;
  const pages = Math.max(1, Math.ceil(section.total / LIST_PAGE_SIZE));
  const returnTo = safeListReturn(typeof raw.returnTo === "string" ? raw.returnTo : undefined);
  const href = (number: number) => taskListSectionHref(query, section.key, returnTo, number);
  return <>
    <TaskListReturn href={returnTo} />
    <GroupSaveProvider><SelectionProvider enabled={!isStakeholder(viewer)} canDelete={isLeader(viewer)}>
      <TaskList.Section title={section.label} total={section.taskCount}>
        <TaskList.Rows page={{ items: section.items, nextCursor: null }} today={query.today} readOnly={isStakeholder(viewer)} />
      </TaskList.Section>
    </SelectionProvider></GroupSaveProvider>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">Showing {section.total ? section.offset + 1 : 0}–{section.offset + section.shown} of {section.total}{section.items.some((item) => item.group) ? " list items" : section.taskCount !== section.total ? " top-level tasks" : " tasks"}</p>
      <nav aria-label="Task list pages" className="flex flex-wrap items-center gap-1">
        {current > 1 ? <Link replace className="rounded-md border px-3 py-2 text-sm" href={href(current - 1)}>Previous</Link> : null}
        {listPageNumbers(current, pages).map((number, index) => number === "gap" ? <span key={`gap-${index}`} className="px-2">…</span> : <Link replace key={number} aria-current={current === number ? "page" : undefined} className={`rounded-md border px-3 py-2 text-sm ${current === number ? "bg-primary text-primary-foreground" : "hover:bg-accent"}`} href={href(number)}>{number}</Link>)}
        {current < pages ? <Link replace className="rounded-md border px-3 py-2 text-sm" href={href(current + 1)}>Next</Link> : null}
      </nav>
    </div>
  </>;
}
