"use client";

import { cn } from "cn";
import { FolderKanban } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import type { NavKey } from "@/lib/permissions";
import { isActive, NAV_ITEMS } from "./nav-config";
import { NAV_EVENT, type NavEventDetail } from "./nav-motion";

const PROJECTS_NAV = { href: "/home?view=projects", label: "Projects", icon: FolderKanban };

// The active item's blue background is one pill that slides from item to item (2026-12-05) instead of each link
// painting its own. It moves on the click, before the next page has arrived (as /home's tab underline does), settles on
// whatever the address says once it has, is placed without sliding on the first paint, and hides on a page no item
// names (Settings). Positions are measured and written straight to the pill, so moving it re-renders nothing.

export function SidebarNav({ items }: { items: NavKey[] }) {
   const pathname = usePathname();
   const searchParams = useSearchParams();
   const projectsActive = (pathname === "/home" && searchParams.get("view") === "projects") || pathname === "/projects" || pathname.startsWith("/projects/");
   const sidebarKeys = items.flatMap((key) => (key === "home" && items.length > 1 ? [key, "projects" as const] : [key]));
   const activeOf = (key: (typeof sidebarKeys)[number]) => {
      const { href } = key === "projects" ? PROJECTS_NAV : NAV_ITEMS[key];
      return key === "projects" ? projectsActive : key === "home" ? isActive(pathname, href) && !projectsActive : isActive(pathname, href);
   };
   const current = sidebarKeys.find(activeOf) ?? null;
   // The item clicked, until the address catches up with it.
   const [picked, setPicked] = useState<{ key: string; from: string } | null>(null);
   const location = `${pathname}?${searchParams.toString()}`;
   const shown = picked !== null && picked.from === location ? picked.key : current;

   const navRef = useRef<HTMLElement>(null);
   const pillRef = useRef<HTMLSpanElement>(null);
   const placed = useRef(false);
   useLayoutEffect(() => {
      const nav = navRef.current;
      const pill = pillRef.current;
      if (!nav || !pill) return;
      const place = () => {
         const link = shown === null ? null : nav.querySelector<HTMLElement>(`[data-nav-key="${shown}"]`);
         if (!link) {
            pill.style.opacity = "0";
            return;
         }
         if (!placed.current) pill.style.transitionProperty = "none";
         pill.style.height = `${link.offsetHeight}px`;
         pill.style.transform = `translateY(${link.offsetTop}px)`;
         pill.style.opacity = "1";
         if (!placed.current) {
            void pill.offsetHeight; // commit the first place before the slide comes back
            pill.style.transitionProperty = "";
            placed.current = true;
         }
      };
      place();
      const observer = new ResizeObserver(place);
      observer.observe(nav);
      return () => observer.disconnect();
   }, [shown]);

   return (
      <nav ref={navRef} aria-label="Main" className="relative flex flex-col gap-0.5 px-3">
         <span ref={pillRef} aria-hidden className="pointer-events-none absolute inset-x-3 top-0 rounded-md bg-sidebar-accent opacity-0 transition-[transform,height,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none" />
         {sidebarKeys.map((key) => {
            const { href, label, icon: Icon } = key === "projects" ? PROJECTS_NAV : NAV_ITEMS[key];
            const active = activeOf(key);
            const lit = shown === key;
            return (
               <Link
                  key={key}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  data-nav-key={key}
                  onClick={(event) => {
                     if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                     setPicked({ key, from: location });
                     // The main page slides the way the pill moves (components/shell/nav-motion.tsx); not for the item already shown.
                     if (key !== shown) {
                        const from = sidebarKeys.findIndex((each) => each === shown);
                        const detail: NavEventDetail = { direction: sidebarKeys.indexOf(key) >= from ? 1 : -1 };
                        window.dispatchEvent(new CustomEvent(NAV_EVENT, { detail }));
                     }
                  }}
                  className={cn(
                     "relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium transition-colors duration-200",
                     lit ? "text-primary" : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                  )}
               >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {label}
               </Link>
            );
         })}
      </nav>
   );
}
