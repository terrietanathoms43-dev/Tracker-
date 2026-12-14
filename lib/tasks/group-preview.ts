import { groupRows } from "./groups";
import type { ListSectionPage } from "./list-model";
import type { GroupListStatus, TaskGroupRef, TaskListItem } from "./types";

export type GroupChange =
  | { kind: "remove"; members: { taskId: string; groupId: string }[] }
  | { kind: "status"; group: TaskGroupRef; value: GroupListStatus; section: { key: string; label: string } }
  | { kind: "add"; group: TaskGroupRef; sources: TaskGroupRef[]; taskIds: string[] };

// A nested row stays in its parent's page slot even when the parent leaves a group.
const pageSlots = (items: TaskListItem[]) =>
  groupRows(items, true, true).filter((entry) => entry.type === "group" || !entry.row.nested).length;

/** Project only loaded rows. The server still determines permissions, sync and final page order. */
export function previewGroupChange(sections: ListSectionPage[], change: GroupChange): ListSectionPage[] {
  if (change.kind === "remove") {
    const expected = new Map(change.members.map((m) => [m.taskId, m.groupId]));
    return sections.map((section) => {
      const counts = new Map<string, number>();
      for (const { id, group } of section.items) {
        if (group && expected.get(id) === group.id) counts.set(group.id, (counts.get(group.id) ?? 0) + 1);
      }
      if (!counts.size) return section;
      const items = section.items.map((task) => {
        const group = task.group;
        if (!group || !counts.has(group.id)) return task;
        if (expected.get(task.id) === group.id) return { ...task, group: null };
        return { ...task, group: { ...group, size: group.size - counts.get(group.id)! } };
      });
      const delta = pageSlots(items) - pageSlots(section.items);
      return { ...section, items, total: section.total + delta, shown: section.shown + delta };
    });
  }
  const id = change.group.id;
  const home = sections.find((s) => s.items.some((t) => t.group?.id === id));
  if (!home) return sections;
  const moving = new Set<string>();
  const sizes = new Map<string, number>();
  let target = home.key;
  let destination = change.group;
  if (change.kind === "status") {
    destination = { ...destination, listStatus: change.value };
    if (home.key.startsWith("status:") || home.key.startsWith("group:")) target = change.section.key;
    for (const task of home.items) if (task.group?.id === id) moving.add(task.id);
  } else {
    const picked = new Set(change.taskIds);
    const sources = new Set(change.sources.map((g) => g.id));
    let size = destination.size + change.sources.reduce((n, g) => n + g.size, 0);
    for (const section of sections) for (const task of section.items) {
      if (task.group?.id === id || task.parent || task.goalCloser || task.proposal || task.frozen) continue;
      if (task.group && sources.has(task.group.id)) moving.add(task.id);
      else if (picked.has(task.id)) {
        moving.add(task.id);
        size++;
        if (task.group) sizes.set(task.group.id, (sizes.get(task.group.id) ?? task.group.size) - 1);
      }
    }
    destination = { ...destination, size };
  }

  const carried: TaskListItem[] = [];
  const pages = sections.map((section) => {
    const items: TaskListItem[] = [];
    for (const task of section.items) {
      if (moving.has(task.id)) carried.push({ ...task, group: destination });
      else if (task.parent && moving.has(task.parent.id)) carried.push(task);
      else if (task.group?.id === id) items.push({ ...task, group: destination });
      else if (task.group && sizes.has(task.group.id)) items.push({ ...task, group: { ...task.group, size: sizes.get(task.group.id)! } });
      else items.push(task);
    }
    return { section, items };
  });
  if (change.kind === "status" && !pages.some((p) => p.section.key === target)) {
    pages.push({ section: { ...change.section, items: [], total: 0, taskCount: 0, shown: 0, offset: 0, hasMore: false }, items: [] });
  }
  return pages.flatMap(({ section, items }) => {
    if (section.key === target) {
      if (change.kind === "status" && target !== home.key) items.unshift(...carried);
      else if (change.kind === "status") return [{ ...section, items: section.items.map((t) => moving.has(t.id) ? { ...t, group: destination } : t) }];
      else items.push(...carried);
    }
    const count = (rows: TaskListItem[]) => rows.filter((row) => !row.contextOnly).length;
    const delta = pageSlots(items) - pageSlots(section.items);
    const total = section.total + delta;
    return total > 0 ? [{ ...section, items, total, shown: section.shown + delta, taskCount: section.taskCount + count(items) - count(section.items) }] : [];
  });
}
