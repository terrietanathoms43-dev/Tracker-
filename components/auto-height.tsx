"use client";

import { cn } from "cn";
import { useLayoutEffect, useRef, type ReactNode } from "react";

// A box whose height glides to its content's instead of snapping when the content changes (the Reports activity
// chart's day panel as the pointer moves from day to day, 2026-12-05). The content is measured with a ResizeObserver
// and the height written straight to the element, so nothing re-renders as it moves; the first measurement is placed
// without a transition, and someone who asks for reduced motion gets no glide. The glide's length follows the
// distance: a small change stays quick (`duration`), a long list opening or closing takes longer (up to `maxDuration`)
// so it can be followed.

/** Extra milliseconds per pixel the height moves, on top of `duration`. */
const MS_PER_PX = 0.9;

export function AutoHeight({ children, className, duration = 280, maxDuration = 720 }: { children: ReactNode; className?: string; duration?: number; maxDuration?: number }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (!box || !content) return;
    let placed = false;
    let last = 0;
    const follow = () => {
      const height = content.offsetHeight;
      if (!placed) {
        box.style.transitionProperty = "none";
        box.style.height = `${height}px`;
        void box.offsetHeight; // commit the first height before the glide comes back
        box.style.transitionProperty = "";
        placed = true;
        last = height;
        return;
      }
      box.style.transitionDuration = `${Math.round(Math.min(maxDuration, duration + Math.abs(height - last) * MS_PER_PX))}ms`;
      box.style.height = `${height}px`;
      last = height;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(content);
    return () => observer.disconnect();
  }, [duration, maxDuration]);
  return (
    <div ref={outer} className={cn("overflow-hidden transition-[height] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none", className)}>
      {/* flow-root keeps the content's own margins inside what is measured. */}
      <div ref={inner} className="flow-root">
        {children}
      </div>
    </div>
  );
}
