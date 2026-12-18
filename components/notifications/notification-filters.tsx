"use client";

import { cn } from "cn";
import { Check, ChevronsUpDown, ListFilter, Minus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Command, CommandGroup, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NOTIFICATION_GROUP_LABELS } from "@/lib/constants";

// The global inbox's narrowing (2026-12-18): one scope picker — each workspace heading is a tri-state checkbox
// ("everything in it" when ticked, a dash when only some of its leaves are), the children under it a checkbox list
// ("No project" first). Ticking stays local while the dropdown is open and the URL is written when it closes, so
// the popover never closes itself. Every ticked leaf adds rows (a project pick already implies its workspace, so
// no dead combinations); unticking a leaf under a ticked workspace excludes just it. Params: ?workspace=…
// &project=…&type=…, comma-joined, "none" an empty pick, "none:<orgId>" a workspace's no-project notices. No
// params means the pre-feature behaviour: the current workspace, or just the sidebar picker's project.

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

/** Leaves that together cover a workspace fold into the workspace pick — same coverage, one entry. */
function normalize(selection: ScopeSelection, workspaces: ScopeWorkspace[]): ScopeSelection {
  const orgs = [...selection.orgs];
  let projects = [...selection.projects];
  let noProjectOrgs = [...selection.noProjectOrgs];
  for (const org of workspaces) {
    if (orgs.includes(org.orgId)) continue;
    if (org.projects.every((project) => projects.includes(project.id)) && noProjectOrgs.includes(org.orgId)) {
      orgs.push(org.orgId);
      projects = projects.filter((id) => !org.projects.some((project) => project.id === id));
      noProjectOrgs = noProjectOrgs.filter((id) => id !== org.orgId);
    }
  }
  return { orgs, projects, noProjectOrgs };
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

/** A leading checkbox: the tick gets a soft primary wash behind it, not a solid fill. */
function PickBox({ on }: { on: boolean }) {
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
        on ? "border-primary bg-primary/15 text-primary" : "border-input",
      )}
      aria-hidden
    >
      {on ? <Check className="size-3" /> : null}
    </span>
  );
}

/** The workspace heading's tri-state box: tick = whole workspace, dash = some of its leaves, empty = none. */
function OrgBox({ state }: { state: "checked" | "partial" | "empty" }) {
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
        state === "empty" ? "border-input" : "border-primary bg-primary/15 text-primary",
      )}
      aria-hidden
    >
      {state === "checked" ? <Check className="size-3" /> : state === "partial" ? <Minus className="size-3" /> : null}
    </span>
  );
}

function ScopeFilter({ workspaces, value, defaults }: { workspaces: ScopeWorkspace[]; value: ScopeSelection; defaults: ScopeSelection }) {
  const router = useRouter();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  // Remounted by the caller's key when the URL selection moves (back/forward), so this never goes stale.
  const [picked, setPickedRaw] = useState<ScopeSelection>(value);
  const setPicked = (next: ScopeSelection) => setPickedRaw(normalize(next, workspaces));
  const [pending, startTransition] = useTransition();

  // Ticks are local until the dropdown closes, then the URL is written once — the popover never closes itself.
  const commit = (next: ScopeSelection) => {
    if (sameScope(next, value)) return;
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

  /** Ticking a workspace covers its leaves, so their own picks are cleared; unticking leaves nothing behind. */
  const toggleOrg = (org: ScopeWorkspace) =>
    setPicked(
      picked.orgs.includes(org.orgId)
        ? { ...picked, orgs: picked.orgs.filter((id) => id !== org.orgId) }
        : {
            orgs: [...picked.orgs, org.orgId],
            projects: picked.projects.filter((id) => !org.projects.some((project) => project.id === id)),
            noProjectOrgs: picked.noProjectOrgs.filter((id) => id !== org.orgId),
          },
    );

  /** Unticking a covered leaf drops the workspace to just its other leaves — everything stays live. */
  const toggleLeaf = (org: ScopeWorkspace, kind: "projects" | "noProjectOrgs", id: string) => {
    if (picked.orgs.includes(org.orgId)) {
      setPicked({
        orgs: picked.orgs.filter((each) => each !== org.orgId),
        projects: kind === "projects" ? org.projects.map((project) => project.id).filter((each) => each !== id) : org.projects.map((project) => project.id),
        noProjectOrgs: kind === "noProjectOrgs" ? [] : [org.orgId],
      });
      return;
    }
    setPicked({ ...picked, [kind]: picked[kind].includes(id) ? picked[kind].filter((each) => each !== id) : [...picked[kind], id] });
  };

  const changed = !sameScope(picked, defaults);
  const multiWorkspace = workspaces.length > 1;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) commit(picked);
      }}
    >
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
            {workspaces.map((org) => {
              const orgOn = picked.orgs.includes(org.orgId);
              const someOn = !orgOn && (org.projects.some((project) => picked.projects.includes(project.id)) || picked.noProjectOrgs.includes(org.orgId));
              return (
                <CommandGroup
                  key={org.orgId}
                  heading={
                    multiWorkspace ? (
                      <button type="button" onClick={() => toggleOrg(org)} className="flex w-full cursor-pointer items-center gap-2 rounded-sm py-0.5 text-left text-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" aria-pressed={orgOn}>
                        <OrgBox state={orgOn ? "checked" : someOn ? "partial" : "empty"} />
                        <span className="min-w-0 flex-1 truncate">{org.name}</span>
                      </button>
                    ) : undefined
                  }
                >
                  {multiWorkspace ? null : (
                    <CommandItem value={`Everything in ${org.name}`} onSelect={() => toggleOrg(org)} aria-selected={orgOn} data-picked={orgOn ? "true" : undefined}>
                      <PickBox on={orgOn} />
                      <span className="min-w-0 flex-1 truncate font-medium">Everything in {org.name}</span>
                    </CommandItem>
                  )}
                  <CommandItem value={`No project ${org.name}`} onSelect={() => toggleLeaf(org, "noProjectOrgs", org.orgId)} aria-selected={orgOn || picked.noProjectOrgs.includes(org.orgId)} data-picked={orgOn || picked.noProjectOrgs.includes(org.orgId) ? "true" : undefined}>
                    <PickBox on={orgOn || picked.noProjectOrgs.includes(org.orgId)} />
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">No project</span>
                  </CommandItem>
                  {org.projects.map((project) => {
                    const on = orgOn || picked.projects.includes(project.id);
                    return (
                      <CommandItem key={project.id} value={`${project.name} ${org.name}`} onSelect={() => toggleLeaf(org, "projects", project.id)} aria-selected={on} data-picked={on ? "true" : undefined}>
                        <PickBox on={on} />
                        <span className="min-w-0 flex-1 truncate">{project.name}</span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              );
            })}
            <CommandSeparator />
            <CommandGroup>
              <CommandItem value="Select all" onSelect={() => setPicked({ orgs: workspaces.map((org) => org.orgId), projects: [], noProjectOrgs: [] })}>
                Select all
              </CommandItem>
              <CommandItem value="Back to the defaults" onSelect={() => setPicked(defaults)}>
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
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[] | null>(value);
  const [pending, startTransition] = useTransition();
  const allValues = TYPE_OPTIONS.map((option) => option.value);

  // Ticks are local until the dropdown closes, then the URL is written once — the popover never closes itself.
  const commit = (next: string[] | null) => {
    if (next === value || (next !== null && value !== null && next.length === value.length && next.every((each) => value.includes(each)))) return;
    const query = new URLSearchParams(params.toString());
    if (next === null) query.delete("type");
    else query.set("type", next.length === 0 ? "none" : next.join(","));
    const search = query.toString();
    startTransition(() => router.replace(search === "" ? "/notifications" : `/notifications?${search}`));
  };
  const toggle = (key: string) =>
    setPicked(picked === null ? allValues.filter((each) => each !== key) : picked.includes(key) ? picked.filter((each) => each !== key) : [...picked, key]);
  const changed = picked !== null;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) commit(picked);
      }}
    >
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
                    <PickBox on={checked} />
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem value="Select all" onSelect={() => setPicked(null)}>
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
