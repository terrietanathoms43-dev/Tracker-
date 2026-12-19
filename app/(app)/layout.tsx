import { Suspense, type ReactNode } from "react";
import { LiveNotificationAlerts } from "@/components/shell/live-notification-alerts";
import { ChatProvider } from "@/components/chat/chat-session";
import { NavMotion } from "@/components/shell/nav-motion";
import { RouteFreshness } from "@/components/shell/route-freshness";
import { SidebarSearch } from "@/components/shell/search-button";
import { ShortcutsHelp } from "@/components/shell/shortcuts-help";
import { SidebarCollapseButton, SidebarExpandButton } from "@/components/shell/sidebar-toggle";
import {
  AccountSkeleton,
  ChatSession,
  MobileTabs,
  MobileTopBar,
  NavSkeleton,
  OrgSkeleton,
  ShellCodeRed,
  SidebarAccount,
  SidebarMainNav,
  SidebarNotifications,
  SidebarOrg,
  SidebarProjectScope,
  TabsSkeleton,
  TopBarSkeleton,
} from "@/components/shell/shell-sections";
import { FloatingNotepad } from "@/components/draft/floating-notepad";
import { StatusBoundary } from "@/components/status-boundary";
import { TaskActionsProvider } from "@/components/tasks/task-actions";
import { Skeleton } from "@/components/ui/skeleton";

// The frame is static and prerenders; every session-dependent part streams in its own boundary, and each
// page does its own requireViewer() behind its loading.tsx (docs/PLAN.md §0, apex-architecture §3).
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <TaskActionsProvider>
      <ChatProvider>
        <Suspense fallback={null}><ChatSession /></Suspense>
        {/* The code-red strip sits above the whole shell and publishes its height as --code-red-h (2026-12-01 log):
            the sidebar, its expand button and the mobile top bar all start at that offset. */}
        <Suspense fallback={null}>
          <ShellCodeRed />
        </Suspense>
        <div className="app-frame flex min-w-0 flex-1">
        {/* Minimizing: the aside's width closes to 0 while the panel inside slides out to the left (lib/sidebar.ts). */}
        <aside className="sticky top-[var(--code-red-h,0px)] hidden h-[calc(100dvh_-_var(--code-red-h,0px))] w-60 shrink-0 overflow-hidden transition-[width] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none md:block sidebar-collapsed:w-0">
          <div className="flex h-full w-60 flex-col border-r bg-sidebar transition-[translate,visibility] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none sidebar-collapsed:invisible sidebar-collapsed:-translate-x-full">
          <div className="px-3 pt-3 pb-2">
            <div className="flex items-center gap-1">
              <SidebarCollapseButton />
              <div className="min-w-0 flex-1">
                <Suspense fallback={<OrgSkeleton />}>
                  <SidebarOrg />
                </Suspense>
              </div>
            </div>
            <div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
              <Suspense fallback={<Skeleton className="h-9 w-full" />}>
                <SidebarProjectScope />
              </Suspense>
              <SidebarSearch />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto py-2">
            <Suspense fallback={<NavSkeleton />}>
              <SidebarMainNav />
            </Suspense>
            <div className="mt-2 border-t px-3 pt-2">
              <Suspense fallback={<Skeleton className="h-8 w-full" />}>
                <SidebarNotifications />
              </Suspense>
            </div>
          </div>
          <div className="border-t p-2">
            <Suspense fallback={<AccountSkeleton />}>
              <SidebarAccount />
            </Suspense>
          </div>
          </div>
        </aside>
        <SidebarExpandButton />

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-[var(--code-red-h,0px)] z-30 flex h-14 items-center gap-2 border-b bg-background/90 px-3 backdrop-blur md:hidden">
            <Suspense fallback={<TopBarSkeleton />}>
              <MobileTopBar />
            </Suspense>
          </header>

          <main className="flex-1 pb-24 md:pb-10">
            <div className="mx-auto w-full max-w-[1200px] px-4 pt-6 md:px-6 md:pt-8 md:sidebar-collapsed:pl-14">
              <Suspense fallback={<Skeleton className="h-64 w-full" />}>
                {/* Slides the page out the moment a sidebar item is clicked and the next one in when it arrives. */}
                <NavMotion>
                  <StatusBoundary>{children}</StatusBoundary>
                </NavMotion>
              </Suspense>
            </div>
          </main>

          <div className="task-tabs fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur md:hidden">
            <Suspense fallback={<TabsSkeleton />}>
              <MobileTabs />
            </Suspense>
          </div>
        </div>
        </div>
      </ChatProvider>
      <LiveNotificationAlerts />
      <ShortcutsHelp />
      <FloatingNotepad />
      {/* Fresh data after Back / Forward and when the tab is looked at again (2026-11-11 log); it reads the address, so it streams. */}
      <Suspense fallback={null}>
        <RouteFreshness />
      </Suspense>
    </TaskActionsProvider>
  );
}
