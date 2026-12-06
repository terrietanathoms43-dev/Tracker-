"use server";

import { z } from "zod";
import { GuardError, ok, runAction, type ActionResult } from "@/lib/action-result";
import { readActivityTypes } from "@/lib/activity/server";
import { activityPage, type ActivityCursor } from "@/lib/dal/dashboard";
import type { FeedEntry } from "@/lib/dal/dashboard";
import { isStakeholder } from "@/lib/permissions";
import { projectScopeFor } from "@/lib/project-scope-server";
import { requireViewer } from "@/lib/viewer";

// Recent Activity's full history, opened in place on the Overview (2026-12-06): the first page (no cursor) or the next
// one after the last entry shown, with the person's saved activity filter and the navigation's project read here, so
// a page never mixes two selections.

const pageSchema = z.object({ at: z.string().min(1).max(40), id: z.string().min(1).max(64) }).partial();

export async function loadActivityPage(input: z.input<typeof pageSchema>): Promise<ActionResult<{ items: FeedEntry[]; next: ActivityCursor | null }>> {
  return runAction("activity.more", pageSchema, input, async (cursor) => {
    const viewer = await requireViewer();
    if (isStakeholder(viewer)) throw new GuardError("forbidden");
    const [project, types] = await Promise.all([projectScopeFor(viewer), readActivityTypes()]);
    return ok(await activityPage(viewer, project, types, cursor.at && cursor.id ? { at: cursor.at, id: cursor.id } : undefined));
  });
}
