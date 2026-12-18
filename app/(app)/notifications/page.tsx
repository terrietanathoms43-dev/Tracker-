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
 * The global inbox (2026-12-18): every workspace the viewer belongs to, merged newest-first, narrowed by
 * workspace, project or type through the URL so a filtered view is a shareable place. A row from another
 * workspace confirms the switch before it opens (the row itself carries that flow).
 */
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { viewer, orgs } = await requireViewerContext();
  const params = await searchParams;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const filters: FilterSpec = { orgId: first(params.workspace), projectId: first(params.project), type: first(params.type) };
  const orgIds = orgs.map((org) => org.orgId);
  const [items, projects] = await Promise.all([listNotifications(viewer, orgIds, filters), notificationProjects(viewer, orgIds)]);
  const now = new Date();
  const unread = items.filter((item) => item.readAt === null).length;
  const multiWorkspace = orgs.length > 1;
  const orgNameOf = new Map(orgs.map((org) => [org.orgId, org.name]));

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
          workspaces={orgs.map((org) => ({ value: org.orgId, label: org.name }))}
          projects={projects.map((project) => ({
            value: project.id,
            label: multiWorkspace ? `${project.name} · ${orgNameOf.get(project.orgId) ?? ""}` : project.name,
          }))}
        />
      </div>
      {items.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="You're all caught up."
          description={
            filters.orgId || filters.projectId || filters.type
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
