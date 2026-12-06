"use client";

import { useState, useTransition } from "react";
import { loadActivityPage } from "@/actions/activity";
import { ActivityFeed } from "@/components/dashboard/activity-feed";
import { Button } from "@/components/ui/button";
import type { ActivityCursor, FeedEntry } from "@/lib/dal/dashboard";
import { dayKey, formatDay } from "@/lib/time";
import { toastResult } from "@/lib/toast-result";

// The full history Recent Activity opens in place (2026-12-06): every entry the person's activity filter keeps, newest
// first, under a heading per day, a page at a time ("Load more" goes back further, to the very first entry).

export function ActivityHistory({ items: first, next: firstNext, now, timeZone, empty }: { items: FeedEntry[]; next: ActivityCursor | null; now: Date; timeZone: string; empty: string }) {
  // Extra pages are keyed to the first page, so a new filter (a new first page) starts the list over.
  const [more, setMore] = useState<{ key: FeedEntry[]; items: FeedEntry[]; next: ActivityCursor | null } | null>(null);
  const [pending, startTransition] = useTransition();
  const extra = more !== null && more.key === first ? more : null;
  const items = extra ? [...first, ...extra.items] : first;
  const next = extra ? extra.next : firstNext;
  const today = dayKey(now, timeZone);

  if (items.length === 0) return <ActivityFeed items={[]} now={now} timeZone={timeZone} empty={empty} />;
  const days: { day: string; items: FeedEntry[] }[] = [];
  for (const item of items) {
    const day = dayKey(new Date(item.at), timeZone);
    const last = days.at(-1);
    if (last && last.day === day) last.items.push(item);
    else days.push({ day, items: [item] });
  }

  return (
    <div data-activity-history>
      {days.map((group) => (
        <section key={group.day} aria-label={group.day === today ? "Today" : formatDay(group.day, today)}>
          <h2 className="border-y bg-muted/40 px-4 py-1.5 text-[12px] font-semibold tracking-wide text-muted-foreground uppercase first:border-t-0">{group.day === today ? "Today" : formatDay(group.day, today)}</h2>
          <ActivityFeed items={group.items} now={now} timeZone={timeZone} empty="" />
        </section>
      ))}
      {next ? (
        <div className="flex justify-center border-t p-3">
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await loadActivityPage(next);
                if (!result.ok) return void toastResult(result);
                setMore({ key: first, items: [...(extra?.items ?? []), ...result.data.items], next: result.data.next });
              })
            }
            data-activity-load-more
          >
            {pending ? "Loading…" : "Load more"}
          </Button>
        </div>
      ) : (
        <p className="border-t px-4 py-3 text-center text-[13px] text-muted-foreground">That is everything, back to the first entry.</p>
      )}
    </div>
  );
}
