"use client";

import { ViewTransition } from "react";
import { DashboardSkeleton, PanelSkeleton } from "@/components/dashboard/dashboard-skeleton";
import { TabPlaceholderMotion } from "@/components/home/tab-motion";
import { rememberedTabOrder, ViewTabs } from "@/components/home/view-tabs";
import { Skeleton } from "@/components/ui/skeleton";
import type { HomeTab } from "@/lib/home-tabs";

// The frame a /home tab shows while its data is on the way (the keyed Suspense fallback in app/(app)/home/page.tsx).
// A switch from the tab row commits this within a server round trip's first bytes, so the switch's motion plays at
// once: the tab row glides to the place it has on the new tab (it is the same shared element as the real row), with
// Overview's greeting space above it when that is where it goes, and placeholders where the lists will be. The real
// tab then streams in and fades up over it. A bare /home (the landing tab, which may be a stakeholder's Home without a
// tab row) gets the plain loading shape instead.

/** Overview's greeting, as space of the same height, so the row lands where it will stay. */
function GreetingPlaceholder() {
  return (
    <ViewTransition enter={{ "home-tab": "home-header-in", default: "none" }} exit={{ "home-tab": "home-header-out", default: "home-placeholder-out" }} default="none">
      <div className="mb-6 space-y-2 pt-[5px]" aria-hidden>
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-44" />
      </div>
    </ViewTransition>
  );
}

export function TabSwitchFallback({ tab, order, query }: { tab: HomeTab | null; order: HomeTab[]; query: string }) {
  if (tab === null) return <DashboardSkeleton tiles={false} columns={false} />;
  const config = { order: rememberedTabOrder() ?? order };
  return (
    <div aria-busy="true" aria-label="Loading">
      {tab === "home" ? <GreetingPlaceholder /> : null}
      <ViewTabs active={tab} query={tab === "list" || tab === "board" ? query : ""} config={config} />
      <TabPlaceholderMotion>
        <div className="grid gap-5" aria-hidden>
          {tab === "list" || tab === "board" ? <Skeleton className="h-28 rounded-xl" /> : null}
          <PanelSkeleton rows={tab === "home" ? 4 : 6} />
          {tab === "home" ? <PanelSkeleton rows={4} /> : null}
        </div>
      </TabPlaceholderMotion>
    </div>
  );
}
