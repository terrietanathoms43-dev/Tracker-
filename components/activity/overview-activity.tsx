"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { useLayoutEffect, useRef, useState, useTransition } from "react";
import { loadActivityPage } from "@/actions/activity";
import { ActivityFeed } from "@/components/dashboard/activity-feed";
import { Button } from "@/components/ui/button";
import type { ActivityType } from "@/lib/activity/types";
import type { ActivityCursor, FeedEntry } from "@/lib/dal/dashboard";
import { toastResult } from "@/lib/toast-result";
import { ActivityHistory } from "./activity-history";

// Recent Activity on the Overview (2026-12-06): the same short preview as before, through the person's activity
// filter (which sits at the right of the tab row, components/activity/activity-type-filter.tsx), and a Show all
// activity button that opens the whole history right here, under a heading per day, older entries a page at a time.
// The panel grows with it; Show less folds it back to the preview. Nothing opens a new page.
//
// Opening and closing glide: the list's height is written in pixels from a ResizeObserver, so the CSS transition has
// two numbers to move between (the same curve as the Home tabs), and the full history floats up as it fades in
// (globals.css `--animate-home-tab-in`). Nothing moves on the first paint or for someone who asks for reduced motion.
// Show less also brings the panel's top (its tab row or title) back into view when the person had scrolled past it,
// so folding a long history doesn't leave them stranded further down the page.

export function OverviewActivity({ preview, types, now, timeZone, empty }: { preview: FeedEntry[]; types: ActivityType[]; now: Date; timeZone: string; empty: string }) {
  const [all, setAll] = useState<{ items: FeedEntry[]; next: ActivityCursor | null; key: FeedEntry[] } | null>(null);
  const [pending, startTransition] = useTransition();
  // A new filter brings a new preview: the history opened for the old one closes with it.
  const open = all !== null && all.key === preview ? all : null;
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const follow = () => {
      outer.style.height = `${inner.offsetHeight}px`;
    };
    // The first height lands without a slide; every change after it glides.
    outer.style.transition = "none";
    follow();
    void outer.offsetHeight;
    outer.style.transition = "";
    const observer = new ResizeObserver(follow);
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  const showLess = () => {
    const panel = outerRef.current?.closest<HTMLElement>("[data-panel-tabs], section");
    if (panel && panel.getBoundingClientRect().top < 80) {
      // Clear of the phone's top bar and a code-red strip, with a little room above the tabs.
      panel.style.scrollMarginTop = "calc(var(--code-red-h, 0px) + 72px)";
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      panel.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    }
    setAll(null);
  };

  const showAll = () =>
    startTransition(async () => {
      const result = await loadActivityPage({});
      if (!result.ok) return void toastResult(result);
      setAll({ ...result.data, key: preview });
    });

  if (types.length === 0) return <ActivityFeed items={[]} now={now} timeZone={timeZone} empty="No activity types are picked. Choose some in Showing above." />;

  return (
    <div data-overview-activity>
      <div ref={outerRef} className="overflow-hidden transition-[height] duration-[480ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none">
        <div ref={innerRef}>
          {open ? (
            <div key="all" className="animate-home-tab-in motion-reduce:animate-none" data-activity-expanded>
              <ActivityHistory items={open.items} next={open.next} now={now} timeZone={timeZone} empty={empty} />
            </div>
          ) : (
            <ActivityFeed items={preview} now={now} timeZone={timeZone} empty={empty} />
          )}
        </div>
      </div>
      {preview.length > 0 ? (
        <div className="flex justify-center border-t p-2">
          {open ? (
            <Button type="button" variant="ghost" size="sm" onClick={showLess} data-activity-show-less>
              <ChevronUp aria-hidden />
              Show less
            </Button>
          ) : (
            <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={showAll} data-activity-show-all>
              <ChevronDown aria-hidden />
              {pending ? "Loading…" : "Show all activity"}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}
