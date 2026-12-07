"use client";

import { cn } from "cn";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

// A Home panel with two or more lists sharing one card, a tab each in its title row, so they take one space and the
// person picks which to read (a leader's Home: Needs Attention · Recent Activity, Workload · Goals). The first tab
// opens. Every list is rendered on the server and kept mounted (the hidden ones only hidden), so a row expanded in one
// tab is still open on coming back.
//
// Switching never snaps: the gold bar slides to the tab picked, the old list fades out where it was and the new one
// floats up as it fades in (globals.css `--animate-home-tab-in`), and the body glides to its new height. The height is
// either the shown list's (it follows it with a ResizeObserver, written straight to the element, so a row expanding in
// place glides too) or, with `heightFrom`, always one tab's: the others keep that height and scroll inside it when they
// are longer. Nothing moves for someone who asks the system for reduced motion, and nothing animates on the first
// paint.

export type PanelTab = {
  value: string;
  label: string;
  /** A count beside the label; `highlight` draws it as the gold badge (PLAN §9: Needs attention counts only). */
  count?: number;
  highlight?: boolean;
  /** The link at the row's right end while this tab is shown ("All open tasks →"). */
  link?: { href: string; label: string };
  /** A control at the row's right end while this tab is shown, in place of a link (Recent Activity's filter). */
  aside?: ReactNode;
  content: ReactNode;
};

/** The curve every part of the switch shares: a quick start that settles slowly (an ease-out "quint"), so nothing stops dead. */
const EASE = "ease-[cubic-bezier(0.22,1,0.36,1)]";

/**
 * Every list sits in the same place. The shown one is in the flow; the others are lifted out (absolute, at the top),
 * fade out quickly and then go invisible, which also takes them out of the tab order and the accessibility tree while
 * still letting them be measured. Once the person has switched, the list coming in floats up as it fades in, a moment
 * after the old one starts to fade, so the two cross over instead of jumping.
 */
const panelClass = cn(
  "outline-none transition-[opacity,visibility] duration-200 ease-out",
  "data-[state=inactive]:pointer-events-none data-[state=inactive]:invisible data-[state=inactive]:absolute data-[state=inactive]:inset-x-0 data-[state=inactive]:top-0 data-[state=inactive]:opacity-0",
  "motion-reduce:transition-none",
);
const enterClass = "data-[state=active]:animate-home-tab-in motion-reduce:animate-none";

/** A tab: the whole row height is the hit area; the label inside is what the bar is measured from. */
const triggerClass = "group relative inline-flex h-11 shrink-0 items-center text-base font-semibold text-muted-foreground outline-none transition-colors hover:text-foreground data-[state=active]:text-foreground";
const labelClass = "inline-flex items-center gap-2 rounded-md px-2 py-1 transition-colors group-hover:bg-accent/50 group-focus-visible:ring-2 group-focus-visible:ring-ring";

export function PanelTabs({ label, tabs, heightFrom, className }: { label: string; tabs: PanelTab[]; /** The tab whose height the panel always keeps; the others scroll inside it. Omit to follow the shown tab. */ heightFrom?: string; className?: string }) {
  const [tab, setTab] = useState(tabs[0]?.value ?? "");
  const [switched, setSwitched] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const barPlaced = useRef(false);
  const current = tabs.find((item) => item.value === tab) ?? tabs[0];

  // The body's height in pixels, so the CSS transition has two numbers to move between: the shown list's, or with
  // `heightFrom` that tab's always, every other list capped to it and scrolling inside.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const panelOf = (value: string) => body.querySelector<HTMLElement>(`:scope > [data-panel-value="${value}"]`);
    const measured = panelOf(heightFrom ?? tab);
    if (!measured) return;
    const follow = () => {
      const height = measured.offsetHeight;
      body.style.height = `${height}px`;
      if (heightFrom === undefined) return;
      for (const item of tabs) {
        const panel = panelOf(item.value);
        if (!panel || item.value === heightFrom) continue;
        panel.style.maxHeight = `${height}px`;
        panel.style.overflowY = "auto";
      }
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(measured);
    return () => observer.disconnect();
  }, [tab, heightFrom, tabs]);

  // The gold bar sits under the shown tab's label and slides to the next one. Measured against the row (a label's own
  // offsetLeft is relative to its tab). The first placement skips the slide, so the bar doesn't fly in on load; a
  // ResizeObserver keeps it in place when the row reflows (a count growing a digit).
  useLayoutEffect(() => {
    const bar = barRef.current;
    const list = listRef.current;
    const labelEl = list?.querySelector<HTMLElement>(`[data-panel-tab="${tab}"] > span`);
    if (!bar || !list || !labelEl) return;
    const place = () => {
      bar.style.width = `${labelEl.offsetWidth}px`;
      bar.style.transform = `translateX(${labelEl.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft}px)`;
    };
    if (!barPlaced.current) {
      bar.style.transition = "none";
      place();
      bar.style.opacity = "1";
      void bar.offsetWidth; // commit the first position before the slide comes back
      bar.style.transition = "";
      barPlaced.current = true;
    } else {
      place();
    }
    const observer = new ResizeObserver(place);
    observer.observe(list);
    return () => observer.disconnect();
  }, [tab]);

  return (
    <TabsPrimitive.Root
      value={tab}
      onValueChange={(value) => {
        setSwitched(true);
        setTab(value);
      }}
      asChild
    >
      <section aria-label={label} className={cn("min-w-0 overflow-hidden rounded-lg border bg-card", className)} data-panel-tabs>
        {/* On a narrow screen the tabs scroll sideways and the control at the right drops to its own line under them,
            instead of the two overlapping (2026-12-06). */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 border-b px-2 pr-4">
          <TabsPrimitive.List ref={listRef} aria-label="Show" className="relative flex min-w-0 max-w-full items-center gap-2 self-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {tabs.map((item) => (
              <TabsPrimitive.Trigger key={item.value} value={item.value} className={triggerClass} data-panel-tab={item.value}>
                <span className={labelClass}>
                  {item.label}
                  {item.count !== undefined ? (
                    <span
                      className={cn(
                        "inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1.5 text-xs font-medium tabular-nums",
                        item.highlight && item.count > 0 ? "bg-highlight text-highlight-foreground" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {item.count}
                    </span>
                  ) : null}
                </span>
              </TabsPrimitive.Trigger>
            ))}
            {/* The gold bar: one element that slides under whichever tab is shown, laid over the row's bottom rule. */}
            <span ref={barRef} aria-hidden className={cn("pointer-events-none absolute -bottom-px left-0 h-0.5 rounded-full bg-highlight opacity-0 transition-[transform,width] duration-[420ms] motion-reduce:transition-none", EASE)} />
          </TabsPrimitive.List>
          {current?.aside ? (
            <div className="flex shrink-0 items-center pb-2 sm:pb-0">{current.aside}</div>
          ) : current?.link ? (
            <Link href={current.link.href} className="inline-flex shrink-0 items-center gap-1 pb-2 text-[13px] sm:pb-0 text-muted-foreground transition-colors hover:text-foreground">
              {current.link.label}
              <ArrowRight className="size-3" aria-hidden />
            </Link>
          ) : null}
        </div>
        <div ref={bodyRef} className={cn("relative overflow-hidden transition-[height] duration-[480ms] motion-reduce:transition-none", EASE)}>
          {tabs.map((item) => (
            <TabsPrimitive.Content key={item.value} value={item.value} forceMount className={cn(panelClass, switched && enterClass)} data-panel-value={item.value}>
              {item.content}
            </TabsPrimitive.Content>
          ))}
        </div>
      </section>
    </TabsPrimitive.Root>
  );
}
