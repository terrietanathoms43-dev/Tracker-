"use client";

import { cn } from "cn";
import { useState, type ReactNode, type TransitionEvent } from "react";

// A panel that slides open and shut (2026-12-15: the task page's Update progress area and its evidence fields): its
// height eases between nothing and its content (a grid row from 0fr to 1fr) while it fades. It mounts its children when
// asked to open, enters from closed through @starting-style, and unmounts them once the closing slide has finished,
// so a closed panel holds no form state. Reduced motion keeps a 1ms transition, so the close still finishes.

export function Collapse({
  open,
  children,
  className,
  onClosed,
  appear = true,
  exit = "fold",
  delayOpen = false,
}: {
  open: boolean;
  children: ReactNode;
  className?: string;
  /** After the closing slide, once the children are gone. */
  onClosed?: () => void;
  /** False: something on the page from the start doesn't slide in on load, only when it comes back after closing. */
  appear?: boolean;
  /**
   * How it closes. fold: the height eases shut as it fades. squeeze (2026-12-15, the task page's text boxes): the
   * content closes in on itself horizontally, blurring slightly at the end (collapse-squeeze in globals.css), and
   * only then does the space fold away.
   */
  exit?: "fold" | "squeeze";
  /** Wait for a partner's squeeze before opening, so the two don't both hold their height at once. */
  delayOpen?: boolean;
}) {
  const [mounted, setMounted] = useState(open);
  const [armed, setArmed] = useState(appear);
  if (!open && !armed) setArmed(true);
  // Settled: fully open, so the content may overflow (focus rings at the edges) instead of being clipped.
  const [settled, setSettled] = useState(open && !appear);
  if (open && !mounted) setMounted(true);
  if (!open && settled) setSettled(false);
  if (!mounted) return null;

  const done = (event: TransitionEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.propertyName !== "grid-template-rows") return;
    if (open) return setSettled(true);
    setMounted(false);
    onClosed?.();
  };

  return (
    <div
      className={cn(
        // A parent's gap can ride inside the slide with -mt-* on the panel and pt-* inside it, but only in a flex parent:
        // a grid row never shrinks below zero, so there the gap would snap in and out on the first and last frame.
        "grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:duration-[1ms]",
        armed && "starting:grid-rows-[0fr] starting:opacity-0",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        !open && exit === "squeeze" && "delay-[130ms] duration-[180ms] motion-reduce:delay-0",
        open && delayOpen && "delay-[130ms] motion-reduce:delay-0",
        className,
      )}
      onTransitionEnd={done}
      inert={!open || undefined}
      data-collapse={open ? "open" : "closing"}
    >
      <div
        className={cn(
          "min-h-0",
          settled ? "overflow-visible" : "overflow-hidden",
          !open && exit === "squeeze" && "origin-center animate-[collapse-squeeze_180ms_cubic-bezier(0.4,0,0.6,1)_forwards] motion-reduce:animate-none",
        )}
      >
        {children}
      </div>
    </div>
  );
}
