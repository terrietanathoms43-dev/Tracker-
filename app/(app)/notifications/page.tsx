import { Bell, Settings } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { MarkAllReadButton } from "@/components/notifications/mark-all-read-button";
import { NotificationFilters } from "@/components/notifications/notification-filters";
import { NotificationRow } from "@/components/notifications/notification-row";
import { PageHeader } from "@/components/page-header";
import { RelativeTime } from "@/components/relative-time";
import { Button } from "@/components/ui/button";
import { listNotifications, notificationProjects, type NotificationFilters as FilterSpec, type NotificationItem } from "@/lib/dal/notifications";
import { projectScopeFor } from "@/lib/project-scope-server";
import { safePath } from "@/lib/safe-path";
import { dayKey } from "@/lib/time";
import { requireViewerContext } from "@/lib/viewer";

export const metadata: Metadata = { title: "Notifications" };

/** "Today" is the viewer's calendar day, not the last 24 hours. */
function groupByDay(items: NotificationItem[], now: Date, timeZone: string): { label: string; items: NotificationItem[] }[] {
  const today = dayKey(now, timeZone);
  const isToday = (item: NotificationItem) => dayKey(new Date(item.createdAt), timeZone) === today;
  return [
    { label: "Today", items: items.filter(isToday) },
    { label: "Earlier", items: items.filter((item) => !isToday(item)) },
  ].filter((group) => group.items.length > 0);
}

/**
 * The global inbox (2026-12-18): every workspace the viewer belongs to, narrowed by one scope pick — whole
 * workspaces, single projects, a workspace's no-project notices — and by type, all through the URL
 * (comma-joined, "none" an empty pick, "none:<orgId>" a workspace's unprojected notices) so a filtered view is
 * a shareable place. With no params it reads the way it did before the inbox went global: the current
 * workspace, or just the sidebar picker's project. A row from another workspace confirms the switch before it
 * opens (the row itself carries that flow).
 */
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { viewer, orgs } = await requireViewerContext();
  const params = await searchParams;
  const list = (key: string): string[] | undefined => {
    const raw = params[key];
    if (raw === undefined) return undefined;
    const parts = (Array.isArray(raw) ? raw : [raw])
      .flatMap((value) => value.split(","))
      .map((value) => value.trim())
      .filter((value) => value !== "");
    return parts.length === 0 || parts.includes("none") ? [] : [...new Set(parts)];
  };
  const pickedWorkspaces = list("workspace");
  const pickedProjectsAndNone = list("project");
  const pickedTypes = list("type");
  const pickedProjects = (pickedProjectsAndNone ?? []).filter((value) => !value.startsWith("none:"));
  const pickedNoProjectOrgs = (pickedProjectsAndNone ?? []).filter((value) => value.startsWith("none:")).map((value) => value.slice("none:".length));
  // The sidebar pick is the default view only — once a scope is picked in the URL, it's out of play.
  const scope = await projectScopeFor(viewer);
  const defaults = { orgs: scope === "" ? [viewer.orgId] : [], projects: scope === "" ? [] : [scope], noProjectOrgs: [] as string[] };
  const scopedView = pickedWorkspaces === undefined && pickedProjectsAndNone === undefined;
  const filters: FilterSpec = {
    orgIds: scopedView ? defaults.orgs : (pickedWorkspaces ?? []),
    projectIds: scopedView ? defaults.projects : pickedProjects,
    noProjectOrgIds: scopedView ? defaults.noProjectOrgs : pickedNoProjectOrgs,
    types: pickedTypes,
  };
  const orgIds = orgs.map((org) => org.orgId);
  const [items, projects] = await Promise.all([listNotifications(viewer, orgIds, filters), notificationProjects(viewer, orgIds)]);
  const now = new Date();
  const unread = items.filter((item) => item.readAt === null).length;
  const multiWorkspace = orgs.length > 1;
  const narrowed = !scopedView || scope !== "" || pickedTypes !== undefined;

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Notifications"
        description={unread > 0 ? `${unread} unread` : undefined}
        action={
          <div className="flex items-center gap-1.5">
            {unread > 0 ? <MarkAllReadButton /> : null}
            <Button variant="outline" size="icon" asChild aria-label="Notification settings">
              <Link href="/settings#notifications" prefetch={false}>
                <Settings aria-hidden />
              </Link>
            </Button>
          </div>
        }
      />
      <div className="mb-4">
        <NotificationFilters
          workspaces={orgs.map((org) => ({
            orgId: org.orgId,
            name: org.name,
            projects: projects.filter((project) => project.orgId === org.orgId).map((project) => ({ id: project.id, name: project.name })),
          }))}
          scope={{ orgs: filters.orgIds ?? [], projects: filters.projectIds ?? [], noProjectOrgs: filters.noProjectOrgIds ?? [] }}
          scopeDefaults={defaults}
          type={filters.types ?? null}
        />
      </div>
      {items.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="You're all caught up."
          description={
            narrowed
              ? "Nothing matches this filter — widen it, or mark it the other way."
              : "Assignments, handovers, approvals, blockers and decisions on your requests show up here, from every workspace you're in."
          }
        />
      ) : (
        <div className="grid gap-6">
          {groupByDay(items, now, viewer.timezone).map((group) => (
            <section key={group.label} aria-labelledby={`notifications-${group.label}`}>
              <h2 id={`notifications-${group.label}`} className="mb-2 text-[13px] font-medium text-muted-foreground">
                {group.label}
              </h2>
              <ul className="divide-y overflow-hidden rounded-lg border bg-card">
                {group.items.map((item) => (
                  <NotificationRow
                    key={item.id}
                    activeOrgId={viewer.orgId}
                    item={{
                      id: item.id,
                      title: item.title,
                      body: item.body,
                      href: safePath(item.href, "/home"),
                      unread: item.readAt === null,
                      orgId: item.orgId,
                      orgName: item.orgName,
                      projectId: item.projectId,
                      context: multiWorkspace
                        ? item.projectName
                          ? `${item.orgName} · ${item.projectName}`
                          : item.orgName
                        : item.projectName,
                    }}
                    time={<RelativeTime date={new Date(item.createdAt)} timeZone={viewer.timezone} now={now} />}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
