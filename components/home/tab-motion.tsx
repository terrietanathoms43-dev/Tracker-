"use client";

import { ViewTransition, type ReactNode } from "react";
import type { HomeTab } from "@/lib/home-tabs";

// The motion between /home's tabs (React's <ViewTransition>, which Next.js runs on every navigation). Only a switch
// made from the tab row plays the switch: those links carry the `home-tab` transition type
// (components/home/view-tabs.tsx). The tab then streams into the frame the switch showed (app/(app)/home/page.tsx),
// and that arrival fades up on its own; a refresh changes nothing that would animate. The tab row itself is the shared
// element that glides between its two places (named in view-tabs.tsx); the classes below are drawn in app/globals.css.

/** Only the tab row's own links animate; anything else swaps as it always did. */
const onTabSwitch = (className: string) => ({ "home-tab": className, default: "none" });
/**
 * A switch shows its frame first (components/home/tab-switch-fallback.tsx) and the tab streams into it a moment
 * later, in a commit of its own that carries no transition type: what arrives then animates under `default`.
 */
const onTabSwitchOrArrival = (onSwitch: string, onArrival: string) => ({ "home-tab": onSwitch, default: onArrival });

/**
 * Overview's greeting: on leaving Overview it is pushed up off the top while the tab row rises into its place, and
 * on coming back it drops in from above.
 */
export function TabHeaderMotion({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter={onTabSwitchOrArrival("home-header-in", "home-arrive")} exit={onTabSwitch("home-header-out")} default="none">
      <div>{children}</div>
    </ViewTransition>
  );
}

/**
 * Everything under the tab row. The tab being left shrinks a little and fades out; the one arriving fades in as it
 * slides up. Keyed by the tab, so going from List to Board swaps too.
 */
export function TabContentMotion({ tab, children }: { tab: HomeTab; children: ReactNode }) {
  return (
    <ViewTransition key={tab} enter={onTabSwitchOrArrival("home-content-in", "home-content-in")} exit={onTabSwitch("home-content-out")} default="none">
      <div>{children}</div>
    </ViewTransition>
  );
}

/**
 * The frame's placeholder under the tab row: it arrives with the switch like content does, and gets out of the way
 * quickly when the real tab streams in to take its place.
 */
export function TabPlaceholderMotion({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter={onTabSwitch("home-content-in")} exit={{ "home-tab": "home-content-out", default: "home-placeholder-out" }} default="none">
      <div>{children}</div>
    </ViewTransition>
  );
}
