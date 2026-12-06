"use client";

import { ChevronRight } from "lucide-react";
import { useState, useTransition } from "react";
import { setWorkspaceLimit } from "@/actions/config";
import { Section } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LIMIT_BOUNDS, LIMITS, limitOf, type ConfigurableLimit } from "@/lib/limits";
import { toastResult } from "@/lib/toast-result";

// The workspace's tunable limits (org_config.limits). One row per configurable key: label, hint, a number
// input bounded to that key's LIMIT_BOUNDS, and the default alongside so an override is always visible.
// Rows sit inside a collapsed disclosure so adding more keys never stretches the page — the summary line
// says how many are overridden.

const LIMIT_FIELDS: { key: ConfigurableLimit; label: string; hint: string }[] = [
  {
    key: "evidenceLinks",
    label: "Evidence links per save",
    hint: "How many links one progress update, completion or \"Add link\" may attach at once.",
  },
];

function LimitRow({ field, overrides }: { field: (typeof LIMIT_FIELDS)[number]; overrides: Partial<Record<ConfigurableLimit, number>> }) {
  const effective = limitOf(overrides, field.key);
  const overridden = overrides[field.key] !== undefined;
  const bounds = LIMIT_BOUNDS[field.key];
  const [value, setValue] = useState(String(effective));
  const [pending, startTransition] = useTransition();
  const parsed = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(parsed);
  const dirty = valid && parsed !== effective;

  function save(next: number) {
    startTransition(async () => {
      if (toastResult(await setWorkspaceLimit({ key: field.key, value: next }))) setValue(String(next));
    });
  }

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
      <div className="min-w-0 flex-1 basis-52">
        <p className="text-sm font-medium">{field.label}</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{field.hint}</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          Default {LIMITS[field.key]} · {bounds.min}–{bounds.max}
          {overridden ? " · overridden for this workspace" : ""}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Input
          aria-label={field.label}
          type="number"
          inputMode="numeric"
          min={bounds.min}
          max={bounds.max}
          step={1}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          disabled={pending}
          className="w-20"
        />
        {dirty ? (
          <Button size="sm" disabled={pending} onClick={() => save(parsed)}>
            Save
          </Button>
        ) : overridden ? (
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => save(LIMITS[field.key])}>
            Reset
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function LimitsCard({ limits }: { limits: Partial<Record<ConfigurableLimit, number>> }) {
  const overridden = LIMIT_FIELDS.filter((field) => limits[field.key] !== undefined).length;
  return (
    <Section id="limits" title="Limits" description="Caps the app applies per workspace, tuned here. Anything not overridden uses the default shown.">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium marker:hidden sm:px-5 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
          {LIMIT_FIELDS.length} {LIMIT_FIELDS.length === 1 ? "limit" : "limits"}
          <span className="text-muted-foreground">· {overridden === 0 ? "all at defaults" : `${overridden} overridden`}</span>
        </summary>
        <ul className="divide-y border-t">{LIMIT_FIELDS.map((field) => <LimitRow key={field.key} field={field} overrides={limits} />)}</ul>
      </details>
    </Section>
  );
}
