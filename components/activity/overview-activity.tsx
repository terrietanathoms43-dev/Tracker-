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
// so folding a long history doesn't leave them stranded further down the page: the page scrolls up in step with the
// fold, on the same curve and over the same time, so the screen travels with the list as it closes.

/** The fold's length and curve, matching the height transition below (an ease-out "quint", like the Home tabs). */
const FOLD_MS = 480;
const easeOutQuint = (t: number) => 1 - (1 - t) ** 5;
/** Room kept above the panel once it is back in view: the phone's top bar and a code-red strip clear, plus a gap. */
const TOP_ROOM = 72;

/** The element that scrolls the page around `el`: the nearest scrolling ancestor, or the document. */
function scrollerOf(el: HTMLElement): HTMLElement {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

export function OverviewActivity({
  preview,
  types,
  now,
  timeZone,
  empty,
  glide = true,
}: {
  preview: FeedEntry[];
  types: ActivityType[];
  now: Date;
  timeZone: string;
  empty: string;
  /**
   * Whether the list animates its own height. Off inside a Home tab panel (components/home/panel-tabs.tsx), whose body
   * already glides to its tab's height on the same curve: two height animations chasing each other fold in two steps.
   */
  glide?: boolean;
}) {
  const [all, setAll] = useState<{ items: FeedEntry[]; next: ActivityCursor | null; key: FeedEntry[] } | null>(null);
  const [pending, startTransition] = useTransition();
  // A new filter brings a new preview: the history opened for the old one closes with it.
  const open = all !== null && all.key === preview ? all : null;
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!glide || !outer || !inner) return;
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
  }, [glide]);

  const showLess = () => {
    const panel = outerRef.current?.closest<HTMLElement>("[data-panel-tabs], section");
    setAll(null);
    if (!panel) return;
    const codeRed = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--code-red-h")) || 0;
    const room = TOP_ROOM + codeRed;
    const travel = panel.getBoundingClientRect().top - room;
    if (travel >= 0) return; // the tabs are still on screen: nothing to bring back
    const scroller = scrollerOf(panel);
    const from = scroller.scrollTop;
    const to = Math.max(0, from + travel);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      scroller.scrollTop = to;
      return;
    }
    // Step the scroll ourselves rather than smooth-scrolling, so it keeps pace with the fold frame by frame.
    const start = performance.now();
    const step = (time: number) => {
      const t = Math.min(1, (time - start) / FOLD_MS);
      scroller.scrollTop = from + (to - from) * easeOutQuint(t);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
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
      <div ref={outerRef} className={glide ? "overflow-hidden transition-[height] duration-[480ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none" : undefined}>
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
