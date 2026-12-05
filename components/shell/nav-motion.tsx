"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

// The main page's slide when a sidebar item is clicked (2026-12-05), to cover the wait for the next page. The click
// (components/shell/sidebar-nav.tsx sends `trackwise:nav` with the direction the pill is moving) sends the page out at
// once, up when the item is below the current one and down when above, so the screen answers before the server does;
// when the new page has arrived (the address changed) it glides in from the other side. Written straight to the
// element: no re-render. If the page never changes (the click was cancelled), the old one comes back after a moment.

export const NAV_EVENT = "trackwise:nav";
export type NavEventDetail = { direction: 1 | -1 };

const OUT_MS = 220;
const IN_MS = 380;
const DISTANCE = 18;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
/** If no page arrives by then, the old one slides back. */
const GIVE_UP_MS = 6000;

export function NavMotion({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const location = `${pathname}?${searchParams.toString()}`;
  const box = useRef<HTMLDivElement>(null);
  const leaving = useRef<{ direction: 1 | -1; timer: number } | null>(null);
  const first = useRef(true);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onNav = (event: Event) => {
      const el = box.current;
      if (!el || reduced.matches) return;
      const { direction } = (event as CustomEvent<NavEventDetail>).detail;
      if (leaving.current) window.clearTimeout(leaving.current.timer);
      const timer = window.setTimeout(() => {
        leaving.current = null;
        el.style.transition = `transform ${IN_MS}ms ${EASE}, opacity ${IN_MS}ms ${EASE}`;
        el.style.transform = "";
        el.style.opacity = "";
      }, GIVE_UP_MS);
      leaving.current = { direction, timer };
      el.style.transition = `transform ${OUT_MS}ms ${EASE}, opacity ${OUT_MS}ms ease-out`;
      el.style.transform = `translateY(${-direction * DISTANCE}px)`;
      el.style.opacity = "0";
    };
    window.addEventListener(NAV_EVENT, onNav);
    return () => window.removeEventListener(NAV_EVENT, onNav);
  }, []);

  // The new page is in: start it on the far side, then glide it into place.
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const el = box.current;
    const out = leaving.current;
    if (!el || !out) return;
    window.clearTimeout(out.timer);
    leaving.current = null;
    el.style.transition = "none";
    el.style.transform = `translateY(${out.direction * DISTANCE}px)`;
    el.style.opacity = "0";
    void el.offsetHeight; // commit the start before gliding
    el.style.transition = `transform ${IN_MS}ms ${EASE}, opacity ${IN_MS}ms ${EASE}`;
    el.style.transform = "";
    el.style.opacity = "";
  }, [location]);

  return (
    <div ref={box} data-nav-motion>
      {children}
    </div>
  );
}
