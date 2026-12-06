import { cn } from "cn";
import { Children, Fragment, isValidElement, type ReactNode } from "react";

// Home's panels stack with a divider between each pair: one thin (1px) line, black at 30% in light mode and the
// site's blue (the primary colour) at 40% in dark mode. A shaped, tapering rule was tried first, but at a few pixels tall its slopes rendered with visible
// steps; a straight 1px line has no slope to step.

export function PanelDivider({ className }: { className?: string }) {
  return <div role="separator" aria-hidden className={cn("h-px w-full shrink-0 bg-black/30 dark:bg-primary/40", className)} />;
}

/** `children` one under another with a divider between each pair; null and false children are skipped, so no two dividers meet. */
export function DividedStack({ children, className }: { children: ReactNode; className?: string }) {
  const items = Children.toArray(children);
  return (
    <div className={cn("grid gap-5", className)}>
      {items.map((child, index) => (
        // Children.toArray gives every child a stable key; keeping it means a panel appearing above another (the
        // Local section) doesn't remount the ones below and lose their state, such as a chosen tab.
        <Fragment key={isValidElement(child) && child.key !== null ? child.key : index}>
          {index > 0 ? <PanelDivider /> : null}
          {child}
        </Fragment>
      ))}
    </div>
  );
}
