"use client";

import {
   defaultDropAnimationSideEffects,
   DndContext,
   DragOverlay,
   KeyboardSensor,
   MeasuringStrategy,
   PointerSensor,
   useSensor,
   useSensors,
   type DragEndEvent,
   type DragStartEvent,
   type DropAnimation,
   type UniqueIdentifier,
} from "@dnd-kit/core";
import {
   arrayMove,
   defaultAnimateLayoutChanges,
   horizontalListSortingStrategy,
   SortableContext,
   sortableKeyboardCoordinates,
   useSortable,
   type AnimateLayoutChanges,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "cn";
import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState, ViewTransition, type MouseEvent, type MutableRefObject, type ReactNode } from "react";
import { HOME_TAB_LABELS, HOME_TABS_COOKIE, type HomeTab, type HomeTabConfig } from "@/lib/home-tabs";

// The tab row under the /home header (docs/PLAN.md §2): Overview · List · Board · Projects, in the order the
// person chose — hold a tab and pull it sideways to reorder, the same sortable machinery as the board
// (components/kanban.tsx). The active tab's underline is one of the few places the gold highlight appears
// (PLAN §9): one bar that slides to the tab clicked the moment it is clicked, before the page behind it arrives.
// The row is the shared element of the tab-switch motion (components/home/tab-motion.tsx): it glides from under
// Overview's greeting to the top of the page and back. The order lives in the trackwise.homeTabs cookie — a browser preference, not data
// (lib/home-tabs.ts); the first tab is where a bare /home opens.

const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * The order of the row last on screen. The frame a tab switch shows first (components/home/tab-switch-fallback.tsx)
 * draws its row from it, so the row it glides into is the one the person was looking at, workspace default included.
 */
let lastOrder: HomeTab[] | null = null;
export const rememberedTabOrder = (): HomeTab[] | null => lastOrder;

function writeConfig(config: HomeTabConfig) {
  document.cookie = `${HOME_TABS_COOKIE}=${encodeURIComponent(JSON.stringify(config))}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`;
}

// The same smoothness ingredients the kanban uses: droppables measured every frame, tabs animated into
// place after a drop.
const measuringConfig = { droppable: { strategy: MeasuringStrategy.Always } };
const animateLayoutChanges: AnimateLayoutChanges = (args) => defaultAnimateLayoutChanges({ ...args, wasDragging: true });
const dropAnimationConfig: DropAnimation = { sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0.4" } } }) };

/** `underline` draws the gold rule on the tab itself: only the dragged chip does; the row's tabs share the sliding bar. */
const tabClass = (on: boolean, underline = false) =>
  cn(
    "relative -mb-px flex h-9 items-center border-b-2 text-base font-medium transition-colors",
    on && underline ? "border-highlight" : "border-transparent",
    on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
  );

/** The sliding bar's glide, on the same settling curve as the rest of Home's motion. */
const BAR_CLASS = "pointer-events-none absolute -bottom-px left-0 h-0.5 rounded-full bg-highlight opacity-0 transition-[transform,width,opacity] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";

/** A plain click (no modifier, the main button) navigates in this tab, so the bar can move ahead of the page. */
const isPlainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/**
 * A tab, built like a board card: the sortable listeners go on the wrapper (the grab surface), the link
 * inside stays a plain link, and what follows the pointer is a DragOverlay clone — never the real link.
 * A click fires on the common ancestor of pointerdown and pointerup; with the overlay the release lands on
 * the clone, so a finished drag can never count as clicking the tab. Below 10px it simply stays a click.
 */
function SortableTab({ tab, active, href, lastDrop, onPick }: { tab: HomeTab; active: boolean; href: string; lastDrop: MutableRefObject<number>; onPick: (tab: HomeTab) => void }) {
  const { setNodeRef, transform, transition, attributes, listeners, isDragging } = useSortable({ id: tab, animateLayoutChanges });
  return (
    <div
      ref={setNodeRef}
      // Translate, not Transform: scale would stretch the label while it glides.
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("relative touch-none select-none", isDragging ? "z-10 cursor-grabbing opacity-40" : "cursor-grab")}
      data-home-tab={tab}
      {...attributes}
      {...listeners}
    >
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        transitionTypes={["home-tab"]}
        // The pointerup of a finished drag can still resolve to this link: swallow the click it produces.
        onClick={(event) => {
          if (Date.now() - lastDrop.current < 300) event.preventDefault();
          else if (isPlainClick(event)) onPick(tab);
        }}
        className={cn(tabClass(active), "outline-none focus-visible:ring-2 focus-visible:ring-ring")}
      >
        {HOME_TAB_LABELS[tab]}
      </Link>
    </div>
  );
}

/** The clone that follows the pointer while a tab is dragged — a chip, not a link, so it can't navigate. */
function TabOverlay({ tab }: { tab: HomeTab }) {
  return <div className={cn(tabClass(true, true), "w-fit")}>{HOME_TAB_LABELS[tab]}</div>;
}

/**
 * List and Board keep the current filters (`query`, without `view`) so switching keeps the same tasks in view.
 * `config` is the server-read cookie, so the first render already shows the person's own order. `aside` sits at the
 * row's right end from sm up (the Projects tab's New project, which had the page heading's place before the row took
 * the top); below sm the page shows it under the row itself.
 */
export function ViewTabs({ active, query = "", config, aside }: { active: HomeTab; query?: string; config: HomeTabConfig; aside?: ReactNode }) {
  const [state, setState] = useState(config);
  // Same pattern as TaskToolbar: when a fresh server render brings a different cookie, the row follows it.
  const [prev, setPrev] = useState(config);
  if (config !== prev) {
    setPrev(config);
    setState(config);
  }
  // The tab clicked, shown as selected (its label and the bar) while its page is on the way; the page's own `active`
  // takes over once it arrives.
  const [picked, setPicked] = useState<HomeTab | null>(null);
  const [prevActive, setPrevActive] = useState(active);
  if (active !== prevActive) {
    setPrevActive(active);
    setPicked(null);
  }
  const shown = picked ?? active;
  const navRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const barPlaced = useRef(false);
  const [dragged, setDragged] = useState<UniqueIdentifier | null>(null);
  const lastDrop = useRef(0);
  const dndId = useId();
  // Same constraint as the board: 10px of movement starts a drag, less stays a click.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 10 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const dragStart = ({ active: draggedItem }: DragStartEvent) => setDragged(draggedItem.id);
  const dragEnd = ({ active: draggedItem, over }: DragEndEvent) => {
    setDragged(null);
    lastDrop.current = Date.now();
    if (over === null || draggedItem.id === over.id) return;
    const next = { order: arrayMove(state.order, state.order.indexOf(draggedItem.id as HomeTab), state.order.indexOf(over.id as HomeTab)) };
    setState(next);
    writeConfig(next);
  };

  useLayoutEffect(() => {
    lastOrder = state.order;
  }, [state.order]);

  // The bar sits under the shown tab. Measured with offsetLeft (the tab's slot in the row), which a drag's transform
  // doesn't move, so a reorder lands the bar where the tab settles. The first placement skips the glide, so the bar
  // doesn't fly in from the left on load; after that every move glides, and a ResizeObserver keeps it in place when
  // the row reflows.
  useLayoutEffect(() => {
    const nav = navRef.current;
    const bar = barRef.current;
    const slot = nav?.querySelector<HTMLElement>(`[data-home-tab="${shown}"]`);
    if (!nav || !bar || !slot) return;
    const place = () => {
      bar.style.width = `${slot.offsetWidth}px`;
      bar.style.transform = `translateX(${slot.offsetLeft}px)`;
    };
    if (!barPlaced.current) {
      bar.style.transition = "none";
      place();
      bar.style.opacity = "1";
      void bar.offsetWidth; // commit the first position before the glide comes back
      bar.style.transition = "";
      barPlaced.current = true;
    } else {
      place();
    }
    const observer = new ResizeObserver(place);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [shown, state.order]);

  const hrefFor = (tab: HomeTab): string => {
    const params = new URLSearchParams(query);
    params.set("view", tab);
    return `/home?${params}`;
  };

  if (state.order.length <= 1) return null;
  return (
    <DndContext id={dndId} sensors={sensors} measuring={measuringConfig} onDragStart={dragStart} onDragEnd={dragEnd} onDragCancel={() => setDragged(null)}>
      {/* The shared element of a tab switch: it glides between its place under Overview's greeting and the top. The
          row usually stays the same element across the two pages (it sits in the same place in both trees), which
          React counts as an update; `share` covers the case where it is remounted instead. */}
      <ViewTransition name="home-tabs" update={{ "home-tab": "home-tabs", default: "none" }} share={{ "home-tab": "home-tabs", default: "none" }} default="none">
        <nav ref={navRef} aria-label="Sections" className="relative -mt-2 mb-5 flex items-center gap-5 border-b bg-background">
          <SortableContext items={state.order} strategy={horizontalListSortingStrategy}>
            {state.order.map((tab) => (
              <SortableTab key={tab} tab={tab} active={tab === shown} href={hrefFor(tab)} lastDrop={lastDrop} onPick={setPicked} />
            ))}
          </SortableContext>
          {/* From sm up: a phone's row is full with the tabs, so the page puts its own copy under the row there. Laid
              over the row's right end rather than in its flow, so the row is the tabs' height on every tab. */}
          {aside ? <div className="absolute right-0 bottom-1.5 hidden sm:block">{aside}</div> : null}
          <span ref={barRef} aria-hidden className={cn(BAR_CLASS, dragged !== null && "!opacity-0")} />
        </nav>
      </ViewTransition>
      <DragOverlay dropAnimation={dropAnimationConfig}>
        {dragged !== null ? <TabOverlay tab={dragged as HomeTab} /> : null}
      </DragOverlay>
    </DndContext>
  );
}
