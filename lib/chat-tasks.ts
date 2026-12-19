import { addDays } from "./time";
import { mentionTargets, type MentionTarget } from "./tasks/quick-add";
import { titleFromText } from "./tasks/title-from";
import type { Person } from "./tasks/types";

export type ChatTags = {
  people: string[];
  projectId: string | null;
  dueDate: string | null;
  dueTime: string | null;
  makeTask: boolean;
  tokens: { start: number; end: number }[];
};

export type ChatTargets = { people: (MentionTarget & Pick<Person, "image">)[]; projects: MentionTarget[] };
export type ChatQuote = { id: number; author: string; body: string; task: { id: string; title: string } | null };

export function chatTargets(people: Person[], projects: { id: string; name: string }[]): ChatTargets {
  const handles = mentionTargets(people);
  const images = new Map(people.map(({ id, image }) => [id, image]));
  const names = projects.map(({ name }) => name.toLowerCase().trim().replace(/[^\p{L}\p{N}_]+/gu, "-").replace(/^-|-$/g, ""));
  return {
    people: handles.map((target) => {
      const keys = target.keys.filter((key) => !["task", "date", "time"].includes(key));
      const handle = keys.find((key) => !handles.some((other) => other.id !== target.id && other.keys.includes(key)));
      return { ...target, image: images.get(target.id) ?? null, keys, handle: handle ?? "user-" + target.id.toLowerCase() };
    }),
    projects: projects.map(({ id, name }, index) => {
      const base = names[index];
      const handle = base && names.indexOf(base) === names.lastIndexOf(base) ? base : (base || "project") + "-" + id.toLowerCase();
      return { id, label: name, handle, keys: [handle] };
    }),
  };
}

function clock(value: string) {
  const match = /^(\d{1,2})(?::([0-5]\d))?(am|pm)?$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  if (match[3] ? hour < 1 || hour > 12 : !match[2] || hour > 23) return null;
  const h = match[3] ? hour % 12 + (match[3] === "pm" ? 12 : 0) : hour;
  return String(h).padStart(2, "0") + ":" + (match[2] ?? "00");
}

// Resolve names and relative dates when the message is sent. Converting it later must not shift the deadline.
export function parseChatTags(body: string, targets: ChatTargets, today: string): ChatTags {
  const tags: ChatTags = { makeTask: false, people: [], projectId: null, dueDate: null, dueTime: null, tokens: [] };
  for (const match of body.matchAll(/(?:^|\s)([@#])([^\s@#]+)/gu)) {
    const raw = match[2].replace(/[,.;:!?)]+$/u, "");
    const word = raw.toLowerCase();
    const start = match.index + match[0].length - match[2].length - 1;
    if (match[1] === "#") {
      const project = targets.projects.find((item) => item.handle === word);
      if (!project) continue;
      tags.projectId = project.id;
    } else if (word === "task") tags.makeTask = true;
    else if (word === "today" || word === "tomorrow") tags.dueDate = word === "today" ? today : addDays(today, 1);
    else if (/^\d{4}-\d\d-\d\d$/.test(word) && Number.isFinite(Date.parse(word)) && new Date(word).toISOString().startsWith(word)) tags.dueDate = word;
    else {
      const time = clock(word);
      if (time) tags.dueTime = time;
      else {
        const candidates = targets.people.filter((person) => person.handle === word || person.keys.includes(word));
        if (candidates.length !== 1) continue;
        if (!tags.people.includes(candidates[0].id)) tags.people.push(candidates[0].id);
      }
    }
    tags.tokens.push({ start, end: start + raw.length + 1 });
  }
  return tags;
}

export function chatTaskText(source: {
  body: string; tags: ChatTags | null; task: ChatQuote["task"]; quote: ChatQuote | null;
}) {
  let text = source.body;
  for (const token of [...(source.tags?.tokens ?? [])].reverse()) {
    text = text.slice(0, token.start) + text.slice(token.end).replace(/^[,.;:!?]+/, "");
  }
  text = text.replace(/[ \t]+/g, " ").trim();
  const parts = [text];
  const { task, quote } = source;
  if (quote?.body) parts.push("From " + quote.author + "\n" + quote.body.split("\n").map((line) => "> " + line).join("\n"));
  const refs = new Map([task, quote?.task].filter((ref) => !!ref).map((ref) => [ref.id, ref.title]));
  for (const [id, title] of refs) parts.push("Related task [" + title.replace(/[\[\]\n]/g, " ") + "](/tasks/" + id + ")");
  const title = titleFromText(text || quote?.body || (refs.size ? "Follow up on " + [...refs.values()][0] : ""));
  return { title, description: parts.filter(Boolean).join("\n\n") };
}
