"use client";

import { useState, useTransition } from "react";
import { updatePreferences } from "@/actions/profile";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { preferenceKey, type PreferenceGroup, type Preferences } from "@/lib/constants";
import { toastResult } from "@/lib/toast-result";
import { Section } from "./section";

// The event × channel matrix: each event group has an In app switch (the bell, and with it device push and
// the chime) and an Email switch. Each switch saves the moment it is flipped (optimistically, put back if
// the save fails), so there is no Save button to forget.

const OPTIONS: { group: PreferenceGroup; label: string; hint: string }[] = [
  { group: "assignment", label: "A task is assigned to me", hint: "When someone creates a task for you or assigns one to you." },
  { group: "handover", label: "Work is handed over to me", hint: "When a teammate passes a task to you with their notes." },
  { group: "approval", label: "Approvals", hint: "When you're asked to approve a task, and when yours is approved or sent back." },
  { group: "blocked", label: "A task is blocked", hint: "Leaders and admins: when a task in the workspace is marked blocked." },
  { group: "proposal", label: "Proposals", hint: "When a proposed task waits for your sign-off, and when one you proposed is approved or declined." },
  { group: "comment", label: "Comments on my tasks", hint: "When someone comments on or resolves a comment on a task you're assigned to or created, or tags you." },
  { group: "status", label: "Status changes", hint: "When a task you're assigned to or created moves to another status — started, blocked, completed, closed or reopened." },
  { group: "progress", label: "Progress posts", hint: "When someone posts an update on a task you're assigned to or created without changing its status." },
];

const CHANNELS = [
  { channel: "inApp" as const, heading: "In app" },
  { channel: "email" as const, heading: "Email" },
];

export function NotificationPreferences({ initial, email }: { initial: Preferences; email: string }) {
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState<keyof Preferences | null>(null);
  const [, startTransition] = useTransition();

  function toggle(key: keyof Preferences, checked: boolean) {
    setValues((current) => ({ ...current, [key]: checked }));
    setSaving(key);
    startTransition(async () => {
      const result = await updatePreferences({ [key]: checked });
      if (!toastResult(result)) setValues((current) => ({ ...current, [key]: !checked }));
      setSaving(null);
    });
  }

  return (
    <Section
      id="notifications"
      title="Notifications"
      description={`What reaches you, and where. In app is the bell under Notifications — and device alerts where they're on. Email goes to ${email}.`}
    >
      <ul className="divide-y">
        <li className="grid grid-cols-[minmax(0,1fr)_4rem_4rem] items-end gap-4 px-4 pb-1.5 pt-3 sm:px-5" aria-hidden="true">
          <span />
          {CHANNELS.map(({ heading }) => (
            <span key={heading} className="text-center text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {heading}
            </span>
          ))}
        </li>
        {OPTIONS.map(({ group, label, hint }) => (
          <li key={group} className="grid grid-cols-[minmax(0,1fr)_4rem_4rem] items-center gap-4 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <Label id={`pref-${group}-label`} className="text-sm font-medium">
                {label}
              </Label>
              <p id={`pref-${group}-hint`} className="mt-0.5 text-[13px] text-muted-foreground">
                {hint}
              </p>
            </div>
            {CHANNELS.map(({ channel }) => {
              const key = preferenceKey(group, channel);
              return (
                <div key={channel} className="flex justify-center">
                  <Switch
                    checked={values[key]}
                    disabled={saving === key}
                    aria-labelledby={`pref-${group}-label`}
                    aria-describedby={`pref-${group}-hint`}
                    onCheckedChange={(checked) => toggle(key, checked)}
                  />
                </div>
              );
            })}
          </li>
        ))}
      </ul>
    </Section>
  );
}
