import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { DraftView } from "@/components/draft/draft-view";
import { HomeView } from "@/components/home/home-view";
import { NoWorkspaceHome } from "@/components/home/no-workspace-home";
import { TabSwitchFallback } from "@/components/home/tab-switch-fallback";
import { ProjectsView } from "@/components/projects/projects-view";
import { TasksView } from "@/components/tasks/tasks-view";
import { DEFAULT_TIMEZONE, HOME_TABS_COOKIE, TASK_SORT_COOKIE } from "@/lib/constants";
import { listInvitationsForEmail } from "@/lib/dal/invitations";
import { decodeTabConfig, landingTab, parseTabParam, tabsForRole } from "@/lib/home-tabs";
import { readHomeTabConfig } from "@/lib/home-tabs-server";
import { isStakeholder } from "@/lib/permissions";
import { scopedProject } from "@/lib/project-scope-server";
import { parseFilters } from "@/lib/tasks/filters";
import { catchUpRecurrences } from "@/lib/dal/recurrence";
import { safeTimeZone } from "@/lib/time";
import { getViewerContext, requireUser } from "@/lib/viewer";

// /home: the first screen, and the hub the whole app hangs off (docs/PLAN.md §2). A tab row — List, Board,
// Projects, Home — sits under the header; a bare /home opens the person's landing tab (the trackwise.homeTabs
// cookie, falling back to List for members and leaders, Home for admins and stakeholders). /tasks and
// /projects redirect here, and the no-workspace state lives here too (create one, or accept an invitation).
// The navigation's project picker narrows the List, Board and Home tabs (docs/PLAN.md, 2026-11-03 log).

export const metadata: Metadata = { title: "Home" };

type HomeSearchParams = Awaited<PageProps<"/home">["searchParams"]>;

/**
 * The address and the tab cookie are read first (neither touches the database), and everything that needs the
 * session and the data sits inside a Suspense boundary keyed by the tab. A switch from the tab row therefore gets its
 * frame back at once: the tab row in its new place over a placeholder (components/home/tab-switch-fallback.tsx), which
 * is what the switch's motion plays to, and the tab's content fades up into it when the server has it, instead of the
 * old tab sitting frozen until then. A change that keeps the tab (a filter on List) keeps the boundary, as before.
 */
export default async function HomePage(props: PageProps<"/home">) {
  const [raw, jar] = await Promise.all([props.searchParams, cookies()]);
  const requested = parseTabParam(typeof raw.view === "string" ? raw.view : "");
  let cookieValue = jar.get(HOME_TABS_COOKIE)?.value;
  try {
    cookieValue = cookieValue ? decodeURIComponent(cookieValue) : undefined;
  } catch {
    // A cookie that isn't URI-encoded is read as it is.
  }
  // The person's own order (every tab: only stakeholders see fewer, and they never switch tabs). The workspace's
  // default order needs the database, so on a direct load the frame may start from the canonical order; on a switch
  // it uses the order the row on screen already had.
  const order = decodeTabConfig(cookieValue, "member").order;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (key === "view") continue;
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
  }
  return (
    <Suspense key={requested ?? ""} fallback={<TabSwitchFallback tab={requested} order={order} query={query.toString()} />}>
      <HomeContent raw={raw} savedSort={jar.get(TASK_SORT_COOKIE)?.value ?? ""} />
    </Suspense>
  );
}

/** The requested tab, or the landing tab when the address does not pick a valid one. */
async function HomeContent({ raw, savedSort }: { raw: HomeSearchParams; savedSort: string }) {
  // Signed in first (a visitor is sent to /login); only then is the clock read, so the prerender never sees it.
  const user = await requireUser();
  const context = await getViewerContext();

  if (context === null) {
    // Signed in, no workspace: the one screen that doesn't need one (docs/PLAN.md, 2026-10-18 log).
    const invitations = await listInvitationsForEmail(user.email);
    const now = new Date();
    return (
      <NoWorkspaceHome
        firstName={(user.name ?? "").split(" ")[0] || null}
        email={user.email}
        invitations={invitations.map((invitation) => ({ ...invitation, expiresAt: invitation.expiresAt.toISOString() }))}
        now={now}
        timeZone={safeTimeZone(user.timezone ?? DEFAULT_TIMEZONE)}
      />
    );
  }

  const { viewer, org } = context;
  await catchUpRecurrences(viewer);
  const role = viewer.orgRole;
  const [config, scope] = await Promise.all([readHomeTabConfig(role, viewer.orgId), scopedProject(viewer)]);
  const requested = parseTabParam(typeof raw.view === "string" ? raw.view : "");
  const allowed = tabsForRole(role);
  const active = requested !== null && allowed.includes(requested) && !(isStakeholder(viewer) && requested !== "home") ? requested : landingTab(config);

  if (active === "home") return <HomeView viewer={viewer} user={user} org={org} tabsConfig={config} scope={scope} />;
  if (active === "projects") return <ProjectsView viewer={viewer} showAll={raw.all === "1"} tabsConfig={config} />;
  if (active === "draft") return <DraftView viewer={viewer} user={user} tabsConfig={config} scope={scope} draftId={typeof raw.draft === "string" ? raw.draft.slice(0, 64) : ""} />;
  return <TasksView viewer={viewer} filters={parseFilters(raw, scope?.id ?? "", savedSort)} view={active} tabsConfig={config} scope={scope} />;
}
