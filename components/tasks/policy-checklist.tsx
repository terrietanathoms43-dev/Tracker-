"use client";

import { Circle } from "lucide-react";
import { useOptimistic, useState, useTransition } from "react";
import { setPolicyChecklistItem } from "@/actions/tasks";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { incompletePolicyCount, requiresPolicySignature, type TaskPolicyItem } from "@/lib/tasks/policy-checklist";
import { toastResult } from "@/lib/toast-result";

/**
 * A tick in a green ring (2026-12-15). `draw`: the ring fills and the tick draws itself in (policy-check-draw in
 * globals.css), for an item just checked on this page; items already met when the page loads show it still.
 */
function DrawnCheck({ draw }: { draw: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-status-green-dot" aria-hidden>
      <circle cx="12" cy="12" r="9.25" fill="currentColor" fillOpacity={0.15} stroke="currentColor" strokeWidth={1.5} className={draw ? "origin-center animate-[policy-check-ring_260ms_ease-out_both] motion-reduce:animate-none" : undefined} />
      <path
        d="M7.75 12.25 10.75 15.25 16.25 9.25"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={14}
        className={draw ? "animate-[policy-check-draw_360ms_cubic-bezier(0.65,0,0.35,1)_120ms_both] motion-reduce:animate-none" : undefined}
      />
    </svg>
  );
}

export function PolicyChecklist({ taskId, items, editable }: { taskId: string; items: TaskPolicyItem[]; editable: boolean }) {
  // What a click asked for, shown at once (the tick draws on the click, not after the save). It is held until the
  // refreshed page has arrived, so the item never shows its old state in between; a refusal puts it back as it was.
  const [optimistic, setOptimistic] = useOptimistic<{ id: string; checked: boolean } | null>(null);
  // Items checked on this page: their tick draws in. Ones already met when the page loaded don't animate.
  const [drawn, setDrawn] = useState<ReadonlySet<string>>(() => new Set());
  const [, startTransition] = useTransition();
  if (items.length === 0) return null;
  const isChecked = (item: TaskPolicyItem) => (optimistic?.id === item.id ? optimistic.checked : item.checkedAt !== null);
  // The count reads the click at once too: the items as they will be once the save lands.
  const shown = items.map((item) =>
    optimistic?.id === item.id
      ? { ...item, checkedAt: optimistic.checked ? (item.checkedAt ?? "pending") : null, checkedBy: optimistic.checked ? (item.checkedBy ?? "pending") : null }
      : item,
  );
  const remaining = incompletePolicyCount(shown);

  function toggle(item: TaskPolicyItem, sign = false) {
    const checked = sign || item.checkedAt === null;
    if (checked) setDrawn((ids) => new Set(ids).add(item.id));
    startTransition(async () => {
      setOptimistic({ id: item.id, checked });
      toastResult(await setPolicyChecklistItem({ taskId, itemId: item.id, checked, sign }));
    });
  }

  return (
    <section aria-label="Task policy checklist" className="rounded-lg border bg-muted/20 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold">Required policy checks</h3>
        <span className={remaining === 0 ? "text-[12px] font-medium text-status-green-fg" : "text-[12px] text-muted-foreground"}>
          {remaining === 0 ? "All checks met" : `${items.length - remaining} of ${items.length} met`}
        </span>
      </div>
      <ul className="grid gap-1.5">
        {items.map((item) => {
          const checked = isChecked(item);
          const disabled = !editable || optimistic !== null;
          return (
            <li key={item.id} data-policy-item={item.id}>
              <Button
                type="button"
                variant="ghost"
                className="h-auto w-full justify-start gap-2 whitespace-normal px-2 py-2 text-left"
                disabled={disabled}
                data-policy-check
                aria-pressed={checked}
                onClick={() => toggle(item)}
              >
                {checked ? <DrawnCheck draw={drawn.has(item.id)} /> : <Circle className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                <span className={cn("min-w-0 flex-1 transition-colors duration-300", checked && "text-muted-foreground line-through")}>{item.label}{item.policyName ? <span className="block text-xs text-muted-foreground">{item.policyName} · {item.policySources?.map((source) => source.kind).join(", ")}</span> : null}</span>
                {checked ? <span className="shrink-0 text-[11px] text-muted-foreground">Met</span> : null}
              </Button>
              {requiresPolicySignature(item) && checked ? <div className="ml-8 flex flex-wrap items-center gap-2">{item.signedAt && item.signedBy ? <span className="text-xs text-muted-foreground">Signed {new Date(item.signedAt).toLocaleString()}</span> : <Button type="button" variant="outline" size="sm" data-policy-sign disabled={disabled} onClick={() => toggle(item, true)}>{item.policySignoff === "independent" ? "Independent sign-off" : "Sign requirement"}</Button>}</div> : null}
            </li>
          );
        })}
      </ul>
      {editable ? <p className="mt-2 text-[12px] text-muted-foreground">Complete each required check and any configured sign-off before sending this task for approval.</p> : null}
      {!editable && remaining > 0 ? <p className="mt-2 text-[12px] text-status-awaiting-fg">Approval is held until every policy check is met.</p> : null}
    </section>
  );
}
