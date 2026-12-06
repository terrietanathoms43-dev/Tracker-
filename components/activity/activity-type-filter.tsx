"use client";

import { cn } from "cn";
import { Check, ChevronsUpDown, ListFilter } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Command, CommandGroup, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ACTIVITY_TYPES, ACTIVITY_TYPES_COOKIE, DEFAULT_ACTIVITY_TYPES, describeActivityTypes, encodeActivityTypes, type ActivityType } from "@/lib/activity/types";

// Which kinds of activity show (2026-12-06): a checkbox list like the assignee picker. Each change is saved in the
// trackwise.activityTypes cookie (a year, like the other preferences) and the page is read again, so the Overview's
// Recent Activity preview and the full history it opens always agree, and a refresh or a later visit keeps the choice.

const MAX_AGE = 60 * 60 * 24 * 365;

function save(types: readonly ActivityType[]) {
  document.cookie = `${ACTIVITY_TYPES_COOKIE}=${encodeActivityTypes(types)}; path=/; max-age=${MAX_AGE}; samesite=lax`;
}

export function ActivityTypeFilter({ value, className }: { value: ActivityType[]; className?: string }) {
  const router = useRouter();
  const [picked, setPicked] = useState<ActivityType[]>(value);
  const [pending, startTransition] = useTransition();
  const apply = (next: ActivityType[]) => {
    setPicked(next);
    save(next);
    startTransition(() => router.refresh());
  };
  const toggle = (key: ActivityType) => apply(picked.includes(key) ? picked.filter((each) => each !== key) : [...picked, key]);
  const changed = encodeActivityTypes(picked) !== encodeActivityTypes(DEFAULT_ACTIVITY_TYPES);

  return (
    <Popover>
      <PopoverTrigger
        aria-label="Activity types shown"
        className={cn(
          "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md border border-input bg-transparent px-2.5 text-[13px] shadow-xs transition-colors outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50",
          changed && "border-primary bg-sidebar-accent font-medium text-foreground",
          pending && "opacity-70",
          className,
        )}
        data-activity-filter
      >
        <ListFilter className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">Showing: {describeActivityTypes(picked)}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-0">
        <Command loop>
          <CommandList>
            <CommandGroup heading="Activity types">
              {ACTIVITY_TYPES.map((type) => {
                const on = picked.includes(type.key);
                return (
                  <CommandItem key={type.key} value={type.label} onSelect={() => toggle(type.key)} aria-selected={on} data-picked={on ? "true" : undefined} data-activity-type={type.key}>
                    <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-[4px] border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")} aria-hidden>
                      {on ? <Check className="size-3" /> : null}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{type.label}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem value="Select all" onSelect={() => apply(ACTIVITY_TYPES.map((type) => type.key))}>
                Select all
              </CommandItem>
              <CommandItem value="Back to the defaults" onSelect={() => apply([...DEFAULT_ACTIVITY_TYPES])}>
                Back to the defaults
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
