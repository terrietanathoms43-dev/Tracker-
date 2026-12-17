"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CharacterCounter } from "@/components/character-counter";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { Input } from "@/components/ui/input";
import { LIMITS } from "@/lib/limits";

// The evidence link rows shared by the update, transition and "Add link" forms: several links in one save
// (2026-11-26), each its own task_links row.

export type EvidenceDraft = { url: string; label: string };

export const emptyEvidence: EvidenceDraft = { url: "", label: "" };

/** The drafts worth sending: a link is its url; a label alone is nothing. */
export function evidenceToSend(links: EvidenceDraft[]): EvidenceDraft[] {
  return links.map((link) => ({ url: link.url.trim(), label: link.label })).filter((link) => link.url !== "");
}

/**
 * One row per link (url + optional label + a remove "×" once there is more than one) and an "Add another link"
 * button up to `max` — the workspace's evidenceLinks limit (the server checks the same cap, and every url is http(s)).
 */
/** Two links crossed into a plus: another link (2026-12-15). */
function LinksPlus() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4 shrink-0"
      aria-hidden
    >
      <rect x="2.5" y="8.75" width="19" height="6.5" rx="3.25" />
      <rect x="8.75" y="2.5" width="6.5" height="19" rx="3.25" />
    </svg>
  );
}

export function EvidenceFields({
  links,
  onChange,
  max = LIMITS.evidenceLinks,
  autoFocus = false,
  error,
  onClose,
}: {
  links: EvidenceDraft[];
  onChange: (links: EvidenceDraft[]) => void;
  max?: number;
  autoFocus?: boolean;
  error?: string;
  /** When given, the last row has its × too, and removing it folds the fields away (2026-12-15). */ onClose?: () => void;
}) {
  const set = (index: number, field: keyof EvidenceDraft, value: string) =>
    onChange(links.map((link, i) => (i === index ? { ...link, [field]: value } : link)));
  // The newest row's link takes the cursor without scrolling anything (2026-12-15): inside a panel still sliding open,
  // a plain autofocus scrolls the panel to the field and the slide stutters.
  const rows = useRef<HTMLDivElement | null>(null);
  // Each row keeps an id while it lives (2026-12-15), so removing one squeezes that row shut and the rows below it don't
  // replay their slide-in as they move up. Rows there at first, or after the parent resets the list, don't slide in.
  const [rowIds, setRowIds] = useState(() => links.map((_, i) => i));
  const [nextId, setNextId] = useState(links.length);
  const [appearFrom, setAppearFrom] = useState(links.length);
  const [closing, setClosing] = useState<ReadonlySet<number>>(new Set());
  if (rowIds.length !== links.length) {
    const fresh = links.map((_, i) => nextId + i);
    setRowIds(fresh);
    setNextId(nextId + links.length);
    setAppearFrom(nextId + links.length);
    setClosing(new Set());
  }
  const add = () => {
    setRowIds([...rowIds, nextId]);
    setNextId(nextId + 1);
    onChange([...links, emptyEvidence]);
  };
  const removed = (id: number) => {
    const index = rowIds.indexOf(id);
    if (index < 0) return;
    setRowIds(rowIds.filter((rowId) => rowId !== id));
    setClosing((current) => new Set([...current].filter((rowId) => rowId !== id)));
    onChange(links.filter((_, i) => i !== index));
  };
  const open = links.length - closing.size;
  const seen = useRef(0);
  useEffect(() => {
    const grew = links.length > seen.current;
    seen.current = links.length;
    if (!autoFocus || !grew) return;
    const inputs = rows.current?.querySelectorAll<HTMLInputElement>("input[inputmode=url]");
    inputs?.[inputs.length - 1]?.focus({ preventScroll: true });
  }, [autoFocus, links.length]);
  return (
    // A flex column (2026-12-15): a row added slides in with its gap inside the slide (-mt-3 / pt-3), which a grid would
    // snap in a frame early. Rows there when the fields opened don't slide again.
    <div ref={rows} className="flex flex-col gap-3">
      {links.map((link, index) => {
        const id = rowIds[index] ?? index;
        return (
          <Collapse key={id} open={!closing.has(id)} appear={id >= appearFrom} exit="squeeze" onClosed={() => removed(id)} className="-mt-3">
            <div className="pt-3">
              <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
                <Input
                  aria-label={index === 0 ? "Evidence link" : `Evidence link ${index + 1}`}
                  placeholder="https://…"
                  inputMode="url"
                  value={link.url}
                  onChange={(event) => set(index, "url", event.target.value)}
                  maxLength={LIMITS.url}
                />
                <div className="grid gap-1">
                  <Input
                    aria-label={index === 0 ? "Evidence label" : `Evidence label ${index + 1}`}
                    placeholder="Label (optional)"
                    value={link.label}
                    onChange={(event) => set(index, "label", event.target.value)}
                    maxLength={LIMITS.evidenceLabel}
                  />
                  <div className="flex justify-end">
                    <CharacterCounter value={link.label} max={LIMITS.evidenceLabel} />
                  </div>
                </div>
                {open > 1 || onClose ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-9 px-2 text-muted-foreground"
                    aria-label={open > 1 ? `Remove evidence link ${index + 1}` : "Close evidence link"}
                    onClick={() => (open > 1 ? setClosing(new Set([...closing, id])) : onClose?.())}
                  >
                    <X aria-hidden />
                  </Button>
                ) : null}
              </div>
            </div>
          </Collapse>
        );
      })}
      {links.length < max ? (
        <div>
          {/* The crossed-links mark alone (2026-12-15); hovering or focusing it slides "Add another link" open. */}
          <Button type="button" variant="ghost" size="sm" className="group/more gap-0 px-2 text-muted-foreground" aria-label="Add another link" onClick={add}>
            <LinksPlus />
            <span
              className="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/more:grid-cols-[1fr] group-hover/more:opacity-100 group-focus-visible/more:grid-cols-[1fr] group-focus-visible/more:opacity-100 motion-reduce:transition-none"
              aria-hidden
            >
              <span className="overflow-hidden pl-1.5 whitespace-nowrap">Add another link</span>
            </span>
          </Button>
        </div>
      ) : null}
      {error ? <p className="text-[13px] text-destructive">{error}</p> : null}
    </div>
  );
}
