import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { goals, projects, tasks } from "@/db/schema";
import { closerLabel } from "@/lib/tasks/closer";

// What a shared task link shows in a chat app or social post (2026-12-14, the owner's call): the task's title and its
// project, nothing more. Link-preview bots are never signed in, so this is read without a viewer and anyone holding
// the link can see it; the description, people and history stay behind sign-in. A proposal or a local task is not yet
// work anyone else may read, so its link names nothing.

export type TaskPreview = { title: string; project: string | null } | null;

export async function taskPreview(id: string): Promise<TaskPreview> {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return null;
  const [row] = await db
    .select({ title: tasks.title, goalCloser: tasks.goalCloser, goalTitle: goals.title, project: projects.name, proposalStatus: tasks.proposalStatus })
    .from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(goals, eq(goals.id, tasks.goalId))
    .where(eq(tasks.id, id));
  if (!row || (row.proposalStatus !== null && row.proposalStatus !== "approved")) return null;
  return { title: row.goalCloser ? closerLabel(row.title, row.goalTitle) : row.title, project: row.project };
}
