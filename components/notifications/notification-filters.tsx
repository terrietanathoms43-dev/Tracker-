"use client";

import { cn } from "cn";
import { Check, ChevronsUpDown, ListFilter } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Command, CommandGroup, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NOTIFICATION_GROUP_LABELS } from "@/lib/constants";

// The global inbox's narrowing (2026-12-18): one scope picker — each workspace heading holds "Everything in it",
// "No project" and its projects — plus an event-type list, all checkbox lists like the Overview's activity filter.
// Every ticked leaf adds rows (a project pick already implies its workspace, so no dead combinations), carried in
// the URL (?workspace=…&project=…&type=…, comma-joined, "none" an empty pick, "none:<orgId>" a workspace's
// no-project notices) so a filtered view is a linkable place. No params means the pre-feature behaviour: the
// current workspace, or just the sidebar picker's project.

export type ScopeWorkspace = {
  orgId: string;
  name: string;
  projects: { id: string; name: string }[];
};

/** What shows: workspaces whole, individual projects, and per-workspace "no project". Every tick adds rows. */
export type ScopeSelection = { orgs: string[]; projects: string[]; noProjectOrgs: string[] };

function sameScope(a: ScopeSelection, b: ScopeSelection): boolean {
  const same = (xs: string[], ys: string[]) => xs.length === ys.length && xs.every((x) => ys.includes(x));
  return same(a.orgs, b.orgs) && same(a.projects, b.projects) && same(a.noProjectOrgs, b.noProjectOrgs);
}

function scopeDescription(workspaces: ScopeWorkspace[], picked: ScopeSelection): string {
  const total = picked.orgs.length + picked.projects.length + picked.noProjectOrgs.length;
  if (total === 0) return "Nothing";
  if (picked.orgs.length === workspaces.length && picked.projects.length === 0 && picked.noProjectOrgs.length === 0) return "All workspaces";
  if (total === 1) {
    if (picked.orgs.length === 1) return workspaces.find((org) => org.orgId === picked.orgs[0])?.name ?? "1 workspace";
    if (picked.projects.length === 1) {
      for (const org of workspaces) {
        const project = org.projects.find((each) => each.id === picked.projects[0]);
        if (project) return project.name;
      }
      return "1 project";
    }
    return "No project";
  }
  const parts: string[] = [];
  if (picked.orgs.length > 0) parts.push(`${picked.orgs.length} workspace${picked.orgs.length === 1 ? "" : "s"}`);
  if (picked.projects.length > 0) parts.push(`${picked.projects.length} project${picked.projects.length === 1 ? "" : "s"}`);
  if (picked.noProjectOrgs.length > 0) parts.push("no project");
  return parts.join(" · ");
}

function ScopeFilter({ workspaces, value, defaults }: { workspaces: ScopeWorkspace[]; value: ScopeSelection; defaults: ScopeSelection }) {
  const router = useRouter();
  const params = useSearchParams();
  // Remounted by the caller's key when the URL selection moves (back/forward), so this never goes stale.
  const [picked, setPicked] = useState<ScopeSelection>(value);
  const [pending, startTransition] = useTransition();

  const apply = (next: ScopeSelection) => {
    setPicked(next);
    const query = new URLSearchParams(params.toString());
    if (next.orgs.length === defaults.orgs.length && next.orgs.every((id) => defaults.orgs.includes(id))) query.delete("workspace");
    else query.set("workspace", next.orgs.length === 0 ? "none" : next.orgs.join(","));
    const nextProjects = [...next.projects, ...next.noProjectOrgs.map((orgId) => `none:${orgId}`)];
    const defaultProjects = [...defaults.projects, ...defaults.noProjectOrgs.map((orgId) => `none:${orgId}`)];
    if (nextProjects.length === defaultProjects.length && nextProjects.every((id) => defaultProjects.includes(id))) query.delete("project");
    else query.set("project", nextProjects.length === 0 ? "none" : nextProjects.join(","));
    const search = query.toString();
    startTransition(() => router.replace(search === "" ? "/notifications" : `/notifications?${search}`));
  };
  const toggle = (key: keyof ScopeSelection, id: string) =>
    apply({ ...picked, [key]: picked[key].includes(id) ? picked[key].filter((each) => each !== id) : [...picked[key], id] });
  const changed = !sameScope(picked, defaults);
  const multiWorkspace = workspaces.length > 1;

  return (
    <Popover>
      <PopoverTrigger
        aria-label="Workspaces and projects shown"
        className={cn(
          "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md border border-input bg-transparent px-2.5 text-[13px] shadow-xs transition-colors outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50",
          changed && "border-primary bg-sidebar-accent font-medium text-foreground",
          pending && "opacity-70",
        )}
        data-notification-filter="scope"
      >
        <ListFilter className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{scopeDescription(workspaces, picked)}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command loop>
          <CommandList>
            {workspaces.map((org) => (
              <CommandGroup key={org.orgId} heading={multiWorkspace ? org.name : undefined}>
                {(
                  [
                    { key: "orgs", id: org.orgId, label: `Everything in ${org.name}` },
                    { key: "noProjectOrgs", id: org.orgId, label: "No project" },
                    ...org.projects.map((project) => ({ key: "projects" as const, id: project.id, label: project.name })),
                  ] as const
                ).map((item) => {
                  const checked = picked[item.key].includes(item.id);
                  return (
                    <CommandItem key={`${item.key}:${item.id}`} value={`${item.label} ${org.name}`} onSelect={() => toggle(item.key, item.id)} aria-selected={checked} data-picked={checked ? "true" : undefined}>
                      <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-[4px] border", checked ? "border-primary bg-primary text-primary-foreground" : "border-input")} aria-hidden>
                        {checked ? <Check className="size-3" /> : null}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
            <CommandSeparator />
            <CommandGroup>
              <CommandItem value="Select all" onSelect={() => apply({ orgs: workspaces.map((org) => org.orgId), projects: [], noProjectOrgs: [] })}>
                Select all
              </CommandItem>
              <CommandItem value="Back to the defaults" onSelect={() => apply(defaults)}>
                Back to the defaults
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

const TYPE_OPTIONS = Object.entries(NOTIFICATION_GROUP_LABELS).map(([value, label]) => ({ value, label }));

/** "all" is null — no narrowing; [] is a real pick of nothing, written as "none". */
function typeDescription(picked: string[] | null): string {
  if (picked === null) return "All types";
  if (picked.length === 0) return "No types";
  if (picked.length === 1) return TYPE_OPTIONS.find((option) => option.value === picked[0])?.label ?? "1 type";
  return `${picked.length} types`;
}

function TypeFilter({ value }: { value: string[] | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const [picked, setPicked] = useState<string[] | null>(value);
  const [pending, startTransition] = useTransition();
  const allValues = TYPE_OPTIONS.map((option) => option.value);
  const apply = (next: string[] | null) => {
    setPicked(next);
    const query = new URLSearchParams(params.toString());
    if (next === null) query.delete("type");
    else query.set("type", next.length === 0 ? "none" : next.join(","));
    const search = query.toString();
    startTransition(() => router.replace(search === "" ? "/notifications" : `/notifications?${search}`));
  };
  const toggle = (key: string) =>
    apply(picked === null ? allValues.filter((each) => each !== key) : picked.includes(key) ? picked.filter((each) => each !== key) : [...picked, key]);
  const changed = picked !== null;

  return (
    <Popover>
      <PopoverTrigger
        aria-label="Types shown"
        className={cn(
          "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md border border-input bg-transparent px-2.5 text-[13px] shadow-xs transition-colors outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50",
          changed && "border-primary bg-sidebar-accent font-medium text-foreground",
          pending && "opacity-70",
        )}
        data-notification-filter="type"
      >
        <ListFilter className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{typeDescription(picked)}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command loop>
          <CommandList>
            <CommandGroup>
              {TYPE_OPTIONS.map((option) => {
                const checked = picked === null || picked.includes(option.value);
                return (
                  <CommandItem key={option.value} value={option.label} onSelect={() => toggle(option.value)} aria-selected={checked} data-picked={checked ? "true" : undefined}>
                    <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-[4px] border", checked ? "border-primary bg-primary text-primary-foreground" : "border-input")} aria-hidden>
                      {checked ? <Check className="size-3" /> : null}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem value="Select all" onSelect={() => apply(null)}>
                Select all
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function NotificationFilters({
  workspaces,
  scope,
  scopeDefaults,
  type,
}: {
  workspaces: ScopeWorkspace[];
  scope: ScopeSelection;
  scopeDefaults: ScopeSelection;
  type: string[] | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" data-notification-filters>
      <ScopeFilter key={`scope:${JSON.stringify(scope)}`} workspaces={workspaces} value={scope} defaults={scopeDefaults} />
      <TypeFilter key={`type:${JSON.stringify(type)}`} value={type} />
    </div>
  );
}
