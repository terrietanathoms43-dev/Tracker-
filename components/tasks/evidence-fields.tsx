"use client";

import { Link2, X } from "lucide-react";
import { CharacterCounter } from "@/components/character-counter";
import { Button } from "@/components/ui/button";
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
export function EvidenceFields({ links, onChange, max = LIMITS.evidenceLinks, autoFocus = false, error }: { links: EvidenceDraft[]; onChange: (links: EvidenceDraft[]) => void; max?: number; autoFocus?: boolean; error?: string }) {
  const set = (index: number, field: keyof EvidenceDraft, value: string) => onChange(links.map((link, i) => (i === index ? { ...link, [field]: value } : link)));
  return (
    <div className="grid gap-3">
      {links.map((link, index) => (
        <div key={index} className="grid items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
          <Input
            aria-label={index === 0 ? "Evidence link" : `Evidence link ${index + 1}`}
            placeholder="https://…"
            inputMode="url"
            value={link.url}
            onChange={(event) => set(index, "url", event.target.value)}
            maxLength={LIMITS.url}
            autoFocus={autoFocus && index === links.length - 1}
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
          {links.length > 1 ? (
            <Button type="button" variant="ghost" size="sm" className="h-9 px-2 text-muted-foreground" aria-label={`Remove evidence link ${index + 1}`} onClick={() => onChange(links.filter((_, i) => i !== index))}>
              <X aria-hidden />
            </Button>
          ) : null}
        </div>
      ))}
      {links.length < max ? (
        <div>
          <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => onChange([...links, emptyEvidence])}>
            <Link2 aria-hidden />
            Add another link
          </Button>
        </div>
      ) : null}
      {error ? <p className="text-[13px] text-destructive">{error}</p> : null}
    </div>
  );
}
