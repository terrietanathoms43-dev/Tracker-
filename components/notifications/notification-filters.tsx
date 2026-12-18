"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NOTIFICATION_GROUP_LABELS } from "@/lib/constants";

// The global inbox's narrowing (2026-12-18): workspace, project and event type, all carried in the URL
// (/notifications?workspace=…&project=…&type=…) so a filtered view is a linkable place. Every option list
// is derived from the rows themselves — a workspace only appears because the viewer belongs to it, and a
// project only appears because a notice points into it.

export type FilterOption = { value: string; label: string };

const TYPE_OPTIONS: FilterOption[] = Object.entries(NOTIFICATION_GROUP_LABELS).map(([value, label]) => ({ value, label }));

const ALL = "all";

function FilterSelect({ label, value, options, onChange }: { label: string; value: string; options: FilterOption[]; onChange: (value: string) => void }) {
  return (
    <Select value={value === "" ? ALL : value} onValueChange={(next) => onChange(next === ALL ? "" : next)}>
      <SelectTrigger size="sm" className="h-8 w-auto min-w-0 max-w-44 gap-1.5 text-[13px]" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All {label.toLowerCase()}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} className="max-w-72">
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function NotificationFilters({ workspaces, projects }: { workspaces: FilterOption[]; projects: FilterOption[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const [, startTransition] = useTransition();

  function setParam(key: "workspace" | "project" | "type", value: string) {
    const next = new URLSearchParams(params.toString());
    if (value === "") next.delete(key);
    else next.set(key, value);
    startTransition(() => router.replace(`/notifications${next.size > 0 ? `?${next}` : ""}`));
  }

  return (
    <div className="flex flex-wrap items-center gap-2" data-notification-filters>
      {workspaces.length > 1 ? (
        <FilterSelect label="Workspaces" value={params.get("workspace") ?? ""} options={workspaces} onChange={(v) => setParam("workspace", v)} />
      ) : null}
      <FilterSelect label="Projects" value={params.get("project") ?? ""} options={[{ value: "none", label: "No project" }, ...projects]} onChange={(v) => setParam("project", v)} />
      <FilterSelect label="Types" value={params.get("type") ?? ""} options={TYPE_OPTIONS} onChange={(v) => setParam("type", v)} />
    </div>
  );
}
