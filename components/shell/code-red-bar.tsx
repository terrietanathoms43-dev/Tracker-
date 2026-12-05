"use client";

import { ChevronDown, ChevronUp, Siren } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CODE_RED_COLLAPSED_COOKIE, CODE_RED_MODE_LABELS, type CodeRedMode } from "@/lib/constants";

// The workspace-wide code-red strip (2026-12-01 log): pinned to the very top of the shell, above the sidebar and
// every screen, while the navigation's project scope takes in a project under code red — one line per project.
// The chevron tucks it to a thin red line for the session (a session cookie, read server-side on the next render,
// so it comes back thin after a reload). Its measured height is published as --code-red-h so the sidebar, its
// expand button and the mobile top bar all sit below it.

export type CodeRedBarProject = { id: string; name: string; mode: CodeRedMode; note: string | null };

/** One line per project — up to this many; past it, the rest sit behind a "…and N more" row so the strip stays short. */
const MAX_SHOWN = 4;

export function CodeRedBar({ projects, initialCollapsed = false }: { projects: CodeRedBarProject[]; initialCollapsed?: boolean }) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [showAll, setShowAll] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const overflow = projects.length > MAX_SHOWN && !showAll;
  const shown = overflow ? projects.slice(0, MAX_SHOWN) : projects;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty("--code-red-h", `${el.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--code-red-h");
    };
  }, []);

  const toggle = (next: boolean) => {
    setCollapsed(next);
    document.cookie = next
      ? `${CODE_RED_COLLAPSED_COOKIE}=1; path=/; samesite=lax`
      : `${CODE_RED_COLLAPSED_COOKIE}=; path=/; samesite=lax; max-age=0`;
  };

  return (
    <div ref={ref} className="sticky top-0 z-40" data-code-red-bar>
      {collapsed ? (
        <button
          type="button"
          onClick={() => toggle(false)}
          aria-expanded={false}
          aria-label={`Code red in ${projects.length} project${projects.length === 1 ? "" : "s"} — show the alert`}
          title="Code red — show the alert"
          className="block h-1.5 w-full bg-status-red-dot transition-colors hover:bg-status-red-fg"
        />
      ) : (
        <div className="border-b border-status-red-dot/50 bg-status-red-bg text-status-red-fg" role="alert">
          <div className="flex items-start">
            <ul className="min-w-0 flex-1">
              {shown.map((project) => (
                <li key={project.id} className="flex items-baseline gap-2 px-3 py-1.5 text-sm sm:px-4">
                  <Siren className="size-3.5 shrink-0 translate-y-0.5" aria-hidden />
                  <span className="min-w-0 truncate">
                    <Link href={`/projects/${project.id}`} className="font-semibold underline-offset-4 outline-none hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring">
                      {project.name}
                    </Link>
                    <span className="opacity-80">{" is under code red · "}{CODE_RED_MODE_LABELS[project.mode]}</span>
                    {project.note ? <span className="opacity-80">{" — "}{project.note}</span> : null}
                  </span>
                </li>
              ))}
              {projects.length > MAX_SHOWN ? (
                <li>
                  <button
                    type="button"
                    onClick={() => setShowAll((value) => !value)}
                    className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-sm outline-none transition-colors hover:bg-status-red-dot/15 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4"
                  >
                    {showAll ? <ChevronUp className="size-3.5 shrink-0 translate-y-0.5" aria-hidden /> : <ChevronDown className="size-3.5 shrink-0 translate-y-0.5" aria-hidden />}
                    <span className="opacity-80">{showAll ? "Show fewer" : `…and ${projects.length - MAX_SHOWN} more under code red`}</span>
                  </button>
                </li>
              ) : null}
            </ul>
            <button
              type="button"
              onClick={() => toggle(true)}
              aria-expanded={true}
              aria-label="Tuck the code-red alert away for this session"
              title="Tuck the code-red alert away"
              className="m-1 grid size-7 shrink-0 place-items-center rounded-md outline-none transition-colors hover:bg-status-red-dot/20 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronUp className="size-4" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
