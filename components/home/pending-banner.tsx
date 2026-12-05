import { ArrowRight, ClipboardCheck } from "lucide-react";
import Link from "next/link";

// The nudge on Home when proposals wait for this person's signature; it opens the Proposals page.

export function ProposalsBanner({ count }: { count: number }) {
  return (
    <Link
      href="/proposals"
      className="flex items-center gap-2.5 rounded-lg border border-status-blue-dot/25 bg-status-blue-bg px-3.5 py-2.5 text-sm text-status-blue-fg transition-colors hover:bg-status-blue-bg/70"
      data-proposals-banner={count}
    >
      <ClipboardCheck className="size-4 shrink-0" aria-hidden />
      <span className="flex-1">
        <span className="font-medium">
          {count} {count === 1 ? "proposal is" : "proposals are"} waiting for your sign-off.
        </span>{" "}
        Open the Proposals page.
      </span>
      <ArrowRight className="size-4 shrink-0" aria-hidden />
    </Link>
  );
}
