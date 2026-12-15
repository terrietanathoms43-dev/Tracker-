"use client";

import { cn } from "cn";
import { ArrowRight, Check, ChevronDown, ChevronsUpDown, UserRoundPen } from "lucide-react";
import { useState } from "react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { UserAvatar } from "@/components/user-avatar";
import { LIMITS } from "@/lib/limits";
import { nameOf } from "@/lib/tasks/people";
import type { Person } from "@/lib/tasks/types";
import { AssigneesInline, AssigneeStack } from "./assignee-stack";

// One picker for everyone a task is assigned to: any number of people.

/** Who can be picked. `viewerId` marks "(me)"; null options means they are still loading. */
export type PickerOptions = { people: Person[]; viewerId: string | null };

/** The trigger's text: "Jordan Dev, Sam Dev", "You" before the options arrive, or the placeholder. */
function summary(value: string[], options: PickerOptions | null, placeholder: string, assumeMe: boolean): string {
  if (options === null) return assumeMe ? "You" : value.length > 0 ? "Loading…" : placeholder;
  const names = value
    .map((id) => options.people.find((person) => person.id === id))
    .filter((person): person is Person => person !== undefined)
    .map((person) => (person.id === options.viewerId ? "You" : nameOf(person)));
  return names.length === 0 ? placeholder : names.join(", ");
}

/** The hand-over trigger's faces: who has it now, and who will have it after the update when someone was picked. */
function HandOverFaces({ from, to, people }: { from: string[]; to: string[]; people: Person[] }) {
  const pick = (ids: string[]) => ids.map((id) => people.find((person) => person.id === id)).filter((person): person is Person => person !== undefined);
  const now = pick(from);
  const after = pick(to);
  return (
    <>
      <AssigneeStack assignees={now} className={cn(after.length > 0 && "opacity-45")} />
      {after.length > 0 ? (
        <>
          <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <AssigneeStack assignees={after} />
        </>
      ) : (
        <span title="Hand over to someone else" className="inline-flex">
          <UserRoundPen className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </span>
      )}
    </>
  );
}

/**
 * A button that says who is on it and opens a searchable list with check marks (apex-ux §4: one control, no
 * second dialog). Picking toggles. `onClose` fires when the list closes, so a page editor can save once instead
 * of on every tick.
 */
export function AssigneePicker({
  id,
  label,
  value,
  onChange,
  options,
  placeholder = "Unassigned",
  assumeMe = false,
  disabled = false,
  invalid = false,
  onClose,
  handOverFrom,
  faces = false,
  className,
}: {
  id?: string;
  /** The accessible name of the button (a <Field> label points at `id` instead). */
  label?: string;
  value: string[];
  onChange: (next: string[]) => void;
  options: PickerOptions | null;
  placeholder?: string;
  /** Before the options load, the value is "you" (the New task form's default). */
  assumeMe?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  onClose?: () => void;
  /**
   * The hand-over look (2026-12-15, Update progress): faces instead of names. Unchanged it shows the people on the
   * task now with a small reassign mark; once someone is picked it reads "now → after", the old faces faded.
   */
  handOverFrom?: string[];
  /**
   * Faces first (2026-12-15, the task page's Assigned to): the people's avatars on a borderless pill; hovering,
   * focusing or opening it slides their names open, like the Update progress form's status icon.
   */
  faces?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const text = summary(value, options, placeholder, assumeMe);
  const empty = options !== null && value.length === 0;
  const toggle = (personId: string) => onChange(value.includes(personId) ? value.filter((each) => each !== personId) : [...value, personId]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onClose?.();
      }}
    >
      <PopoverTrigger
        id={id}
        aria-label={label}
        disabled={disabled || options === null}
        aria-invalid={invalid ? true : undefined}
        className={cn(
          "flex h-9 w-full min-w-0 items-center gap-2 rounded-md border border-input bg-transparent px-3 text-left text-base shadow-xs transition-colors outline-none hover:bg-accent/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-destructive",
          // The task page's key controls (2026-12-15): the people written out on a neutral pill the shape and height of
          // the status badge beside it, with a chevron like its own, so the two read as a pair of controls. Neutral, not
          // the status colour: a faint fill and border over whatever the strip's wash is, a step darker on hover.
          faces &&
            "group/faces h-9 w-fit max-w-full gap-2 border-black/10 bg-black/[0.04] px-2.5 text-[14px] shadow-none hover:border-black/15 hover:bg-black/[0.08] data-[state=open]:border-black/15 data-[state=open]:bg-black/[0.08] dark:border-white/12 dark:bg-white/[0.06] dark:hover:border-white/20 dark:hover:bg-white/[0.11] dark:data-[state=open]:border-white/20 dark:data-[state=open]:bg-white/[0.11]",
          className,
        )}
      >
        {faces && options !== null ? (
          <>
            <AssigneesInline assignees={value.map((personId) => options.people.find((person) => person.id === personId)).filter((person): person is Person => person !== undefined)} />
            <ChevronDown className="size-4 shrink-0 opacity-70" aria-hidden />
          </>
        ) : handOverFrom !== undefined && options !== null ? (
          <HandOverFaces from={handOverFrom} to={value} people={options.people} />
        ) : (
          <>
            <span className={cn("min-w-0 flex-1 truncate", (empty || options === null) && !assumeMe && "text-muted-foreground")}>{text}</span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <Command loop>
          <CommandInput placeholder="Search people…" maxLength={LIMITS.search} />
          <CommandList>
            <CommandEmpty>Nobody matches.</CommandEmpty>
            {options !== null ? (
              <CommandGroup heading="People">
                {options.people.map((person) => {
                  const on = value.includes(person.id);
                  const me = person.id === options.viewerId;
                  return (
                    <CommandItem key={person.id} value={`person ${nameOf(person)} ${person.email ?? ""} ${me ? "me" : ""}`} onSelect={() => toggle(person.id)} aria-selected={on} data-picked={on ? "true" : undefined}>
                      <UserAvatar name={person.name} email={person.email} image={person.image} size="sm" />
                      <span className="min-w-0 flex-1 truncate">
                        {nameOf(person)}
                        {me ? <span className="text-muted-foreground"> (me)</span> : null}
                      </span>
                      <Check className={cn("size-4", on ? "opacity-100" : "opacity-0")} aria-hidden />
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
