"use client";

import * as React from "react";
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuEmpty,
  TriggerMenuGroup,
  TriggerMenuGroupLabel,
  TriggerMenuHint,
  TriggerMenuInput,
  TriggerMenuItem,
  TriggerMenuItemIcon,
  TriggerMenuList,
  TriggerMenuSeparator,
  TriggerMenuStatus,
  createTriggerMenuController,
  type TriggerDefinition,
  type TriggerMenuDataItem,
  type TriggerMenuProps,
} from "@ui-sdk/react/trigger-menu";

import { cn } from "cn";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type MentionEntry = { value: string; trigger: string };

type MentionContextValue = {
  highlight: boolean;
  entries: Map<string, MentionEntry>;
  setText: (text: string) => void;
};

const MentionContext = React.createContext<MentionContextValue | null>(null);

function useMention() {
  const context = React.useContext(MentionContext);
  if (!context) {
    throw new Error("Mention parts must be used inside <Mention>.");
  }
  return context;
}

function withClass<State>(
  base: string,
  className?: string | ((state: State) => string | undefined),
) {
  if (typeof className === "function") {
    return (state: State) => cn(base, className(state));
  }
  return cn(base, className);
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findMentions(text: string, entries: Map<string, MentionEntry>) {
  const keys = [...entries.keys()].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!keys.length || !text) return [];
  const pattern = new RegExp(
    `(?<=^|[\\s(])(${keys.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}_])`,
    "gu",
  );
  return [...text.matchAll(pattern)].map((match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
    text: match[0],
    ...entries.get(match[0])!,
  }));
}

function collectItems(
  items: TriggerDefinition["items"],
  trigger: string,
  entries: Map<string, MentionEntry>,
) {
  if (!Array.isArray(items)) return;
  for (const entry of items) {
    if (typeof entry === "string") {
      entries.set(`${trigger}${entry}`, { value: entry, trigger });
    } else if ("items" in entry && Array.isArray(entry.items)) {
      collectItems(entry.items as TriggerDefinition["items"], trigger, entries);
    } else if ("value" in entry && "label" in entry) {
      entries.set(`${trigger}${entry.label}`, {
        value: String(entry.value),
        trigger,
      });
    }
  }
}

type MentionProps = Omit<TriggerMenuProps<string>, "triggers"> & {
  triggers?: TriggerDefinition[];
  className?: string;
  highlight?: boolean;
  name?: string;
  onValueChange?: (value: string[]) => void;
};

const defaultTriggers: TriggerDefinition[] = [{ char: "@" }];

function Mention({
  triggers = defaultTriggers,
  className,
  highlight = true,
  name,
  onValueChange,
  onSelect,
  children,
  ...props
}: MentionProps) {
  const [value, setValue] = React.useState<string[]>([]);
  const valueRef = React.useRef<string[]>([]);
  const textRef = React.useRef("");
  const onValueChangeRef = React.useRef(onValueChange);
  React.useEffect(() => {
    onValueChangeRef.current = onValueChange;
  });

  // Every item's `<char><label>` spells its mention; a custom `insert` that writes other text records its own
  // spelling as it happens. Spellings accumulate (the upstream version grew one map for the field's life): an
  // items reload can't un-mention text already typed. The accumulation needs the previous map, so it adjusts
  // during render — React's documented pattern — rather than hiding it in a ref read mid-render.
  const [known, setKnown] = React.useState<{ triggers: TriggerDefinition[]; map: Map<string, MentionEntry> }>(() => {
    const map = new Map<string, MentionEntry>();
    for (const trigger of triggers) {
      collectItems(trigger.items, trigger.char, map);
    }
    return { triggers, map };
  });
  if (known.triggers !== triggers) {
    const map = new Map(known.map);
    for (const trigger of triggers) {
      collectItems(trigger.items, trigger.char, map);
    }
    setKnown({ triggers, map });
  }
  const collected = known.map;
  const [recorded, setRecorded] = React.useState(() => new Map<string, MentionEntry>());
  const entries = React.useMemo(() => {
    const map = new Map(collected);
    for (const [text, entry] of recorded) map.set(text, entry);
    return map;
  }, [collected, recorded]);

  const sync = React.useCallback(
    (text: string) => {
      textRef.current = text;
      const next = [...new Set(findMentions(text, entries).map((m) => m.value))];
      const previous = valueRef.current;
      if (
        previous.length === next.length &&
        previous.every((item, index) => item === next[index])
      ) {
        return;
      }
      valueRef.current = next;
      setValue(next);
      onValueChangeRef.current?.(next);
    },
    [entries],
  );

  const record = React.useCallback(
    (text: string, itemValue: unknown, trigger: string) => {
      const item = String(itemValue);
      if (!text || collected.get(text)?.value === item) return;
      setRecorded((previous) =>
        previous.get(text)?.value === item
          ? previous
          : new Map(previous).set(text, { value: item, trigger }),
      );
    },
    [collected],
  );

  const resolvedTriggers = React.useMemo(() => {
    return triggers.map<TriggerDefinition>((trigger) => {
      const insert = trigger.insert;
      if (!insert) return trigger;
      return {
        ...trigger,
        insert: (item, details) => {
          const inserted = insert(item, details);
          if (typeof inserted === "string") {
            record(inserted.trim(), item.value, trigger.char);
          }
          return inserted;
        },
      };
    });
  }, [triggers, record]);

  const handleSelect: MentionProps["onSelect"] = (selected, details) => {
    const custom = triggers.some(
      (trigger) => trigger.char === details.trigger && trigger.insert,
    );
    if (!custom && !details.item.arguments?.length) {
      record(
        `${details.trigger}${details.item.label}`,
        details.item.value,
        details.trigger,
      );
    }
    return onSelect?.(selected, details);
  };

  const context = React.useMemo<MentionContextValue>(
    () => ({ highlight, entries, setText: sync }),
    [highlight, entries, sync],
  );

  React.useEffect(() => {
    sync(textRef.current);
  }, [sync]);

  return (
    <MentionContext.Provider value={context}>
      <div data-slot="mention" className={cn("w-full", className)}>
        <TriggerMenu
          triggers={resolvedTriggers}
          onSelect={handleSelect}
          {...props}
        >
          {children}
        </TriggerMenu>
        {name
          ? value.map((item) => (
              <input key={item} type="hidden" name={name} value={item} />
            ))
          : null}
      </div>
    </MentionContext.Provider>
  );
}

// The highlight overlay must lay text out exactly as the real control does — the caret tracks the textarea's own
// (transparent) text, so any font/padding drift shows up as the cursor sliding away from the rendered characters.
const fieldText = "border border-transparent px-3 text-base";

type MentionInputProps = Omit<
  React.ComponentProps<"textarea">,
  "value" | "defaultValue"
> & {
  value?: string;
  defaultValue?: string;
  multiline?: boolean;
  wrapperClassName?: string;
};

// A mention is stored as its written text, so a bare Backspace would eat it a character at a time. When the
// caret is collapsed and pressed against a whole mention's edge, remove the token in one go (WhatsApp-style):
// Backspace deletes a token ending at the caret, forward-Delete a token starting at it. The native setter +
// dispatched input event keep a controlled field and onValueChange in sync with the mutation.
function removeMention(event: React.KeyboardEvent<HTMLTextAreaElement>, entries: Map<string, MentionEntry>): boolean {
  if (event.key !== "Backspace" && event.key !== "Delete") return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const el = event.currentTarget;
  if (el.selectionStart !== el.selectionEnd) return false;
  const hit = findMentions(el.value, entries).find((mention) =>
    event.key === "Backspace" ? mention.end === el.selectionStart : mention.start === el.selectionStart,
  );
  if (!hit) return false;
  event.preventDefault();
  const setter = Object.getOwnPropertyDescriptor(
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, el.value.slice(0, hit.start) + el.value.slice(hit.end));
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.setSelectionRange(hit.start, hit.start);
  return true;
}

function MentionInput({
  className,
  wrapperClassName,
  multiline = true,
  value,
  defaultValue,
  onChange,
  onScroll,
  onKeyDown,
  ...props
}: MentionInputProps) {
  const { highlight, entries, setText } = useMention();
  const [uncontrolled, setUncontrolled] = React.useState(defaultValue ?? "");
  const text = value ?? uncontrolled;
  const overlayRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    setText(text);
  }, [text, setText]);

  const segments = React.useMemo(() => {
    if (!highlight) return null;
    const parts: React.ReactNode[] = [];
    let cursor = 0;
    for (const mention of findMentions(text, entries)) {
      if (mention.start > cursor) parts.push(text.slice(cursor, mention.start));
      parts.push(
        <span
          key={mention.start}
          data-slot="mention-tag"
          data-trigger={mention.trigger}
          data-value={mention.value}
          className="bg-primary/10 text-primary ring-primary/10 rounded-sm ring-2 [-webkit-box-decoration-break:clone] [box-decoration-break:clone]"
        >
          {mention.text}
        </span>,
      );
      cursor = mention.end;
    }
    parts.push(text.slice(cursor), "\u200b");
    return parts;
  }, [highlight, text, entries]);

  const control = multiline ? (
    <Textarea
      className={cn(
        "max-h-60 min-h-20 resize-none",
        highlight && "caret-foreground text-transparent",
        className,
      )}
    />
  ) : (
    <Input
      className={cn(highlight && "caret-foreground text-transparent", className)}
    />
  );

  return (
    <div
      data-slot="mention-input-wrapper"
      className={cn("relative w-full min-w-0", wrapperClassName)}
    >
      <TriggerMenuInput
        data-slot="mention-input"
        render={control}
        value={value}
        defaultValue={value === undefined ? defaultValue : undefined}
        onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => {
          if (value === undefined) setUncontrolled(event.currentTarget.value);
          onChange?.(event);
        }}
        onScroll={(event: React.UIEvent<HTMLTextAreaElement>) => {
          if (overlayRef.current) {
            overlayRef.current.scrollTop = event.currentTarget.scrollTop;
            overlayRef.current.scrollLeft = event.currentTarget.scrollLeft;
          }
          onScroll?.(event);
        }}
        onKeyDown={(event: React.KeyboardEvent<HTMLTextAreaElement>) => {
          if (!removeMention(event, entries)) onKeyDown?.(event);
        }}
        {...props}
      />
      {highlight ? (
        <div
          ref={overlayRef}
          aria-hidden="true"
          data-slot="mention-highlighter"
          className={cn(
            "text-foreground pointer-events-none absolute inset-0 overflow-hidden",
            fieldText,
            multiline
              ? "py-2 wrap-anywhere whitespace-pre-wrap"
              : "flex items-center py-1 whitespace-pre",
            props.disabled && "opacity-50",
          )}
        >
          {multiline ? segments : <span>{segments}</span>}
        </div>
      ) : null}
    </div>
  );
}

function MentionContent({
  className,
  sideOffset = 6,
  align = "start",
  ...props
}: React.ComponentProps<typeof TriggerMenuContent>) {
  return (
    <TriggerMenuContent
      data-slot="mention-content"
      sideOffset={sideOffset}
      align={align}
      className={withClass(
        "bg-popover text-popover-foreground ring-foreground/10 z-50 flex max-h-[min(18rem,var(--available-height))] w-64 origin-(--transform-origin) flex-col overflow-hidden rounded-lg p-1 shadow-md ring-1 outline-hidden transition-[opacity,scale] duration-100 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

function MentionList({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuList>) {
  return (
    <TriggerMenuList
      data-slot="mention-list"
      className={withClass(
        "scroll-py-1 overflow-x-hidden overflow-y-auto transition-opacity [scrollbar-width:thin] aria-busy:opacity-60",
        className,
      )}
      {...props}
    />
  );
}

function MentionItem<T = string>({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuItem<T>>) {
  return (
    <TriggerMenuItem<T>
      data-slot="mention-item"
      className={withClass(
        "data-highlighted:bg-muted data-highlighted:text-foreground relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-disabled:cursor-not-allowed data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    />
  );
}

function MentionItemIcon({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuItemIcon>) {
  return (
    <TriggerMenuItemIcon
      data-slot="mention-item-icon"
      className={withClass(
        "text-muted-foreground flex shrink-0 items-center data-mirror:rtl:-scale-x-100",
        className,
      )}
      {...props}
    />
  );
}

function MentionGroup(props: React.ComponentProps<typeof TriggerMenuGroup>) {
  return <TriggerMenuGroup data-slot="mention-group" {...props} />;
}

function MentionGroupLabel({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuGroupLabel>) {
  return (
    <TriggerMenuGroupLabel
      data-slot="mention-group-label"
      className={withClass(
        "text-muted-foreground px-2 py-1.5 text-xs font-medium",
        className,
      )}
      {...props}
    />
  );
}

function MentionSeparator({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuSeparator>) {
  return (
    <TriggerMenuSeparator
      data-slot="mention-separator"
      className={withClass(
        "bg-border -mx-1 my-1 h-px",
        className,
      )}
      {...props}
    />
  );
}

function MentionEmpty({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuEmpty>) {
  return (
    <TriggerMenuEmpty
      data-slot="mention-empty"
      className={withClass(
        "text-muted-foreground py-4 text-center text-sm not-data-empty:hidden",
        className,
      )}
      {...props}
    />
  );
}

function MentionStatus({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuStatus>) {
  return (
    <TriggerMenuStatus
      data-slot="mention-status"
      className={withClass(
        "sr-only",
        className,
      )}
      {...props}
    />
  );
}

function MentionHint({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuHint>) {
  return (
    <TriggerMenuHint
      data-slot="mention-hint"
      className={withClass(
        "text-muted-foreground pointer-events-none z-10 text-base md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export {
  Mention,
  MentionInput,
  MentionContent,
  MentionList,
  MentionItem,
  MentionItemIcon,
  MentionGroup,
  MentionGroupLabel,
  MentionSeparator,
  MentionEmpty,
  MentionStatus,
  MentionHint,
  createTriggerMenuController as createMentionController,
};
export type {
  MentionProps,
  MentionInputProps,
  TriggerDefinition as MentionTrigger,
  TriggerMenuDataItem as MentionDataItem,
};
