"use server";
import { z } from "zod";
import { ok, runAction } from "@/lib/action-result";
import { taskListSection } from "@/lib/dal/task-list";
import { taskListQuerySchema, type TaskListQuery } from "@/lib/tasks/list-model";
import { requireViewer } from "@/lib/viewer";
const schema = z.object({ query: taskListQuerySchema, key: z.string().min(1).max(300), offset: z.number().int().min(0).max(100_000_000) });
/** Pages bind the request; every batch authenticates and checks scope again. */
export async function loadTaskListSection(query: TaskListQuery, key: string, offset: number) {
  return runAction("tasks.list_section", schema, { query, key, offset }, async (data) => {
    return ok(await taskListSection(await requireViewer(), data.query, data.key, data.offset));
  });
}
