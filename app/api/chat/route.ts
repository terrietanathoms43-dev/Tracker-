import { z } from "zod";
import { GuardError } from "@/lib/action-result";
import { roomPattern } from "@/lib/chat";
import { chatSummaries, chatThread, resolveRoom, trayTasks } from "@/lib/dal/chat";
import { canChat } from "@/lib/permissions";
import { getViewer } from "@/lib/viewer";

const query = z.object({
  org: z.string(), user: z.string(),
  room: z.string().regex(roomPattern).optional(),
  tray: z.enum(["mine", "all"]).optional(),
  search: z.string().max(200).default(""),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  activity: z.enum(["0", "1"]).default("1"),
  before: z.iso.datetime().optional(),
  messageId: z.coerce.number().int().positive().max(2147483647).optional(),
  activityId: z.string().min(1).max(100).optional(),
}).refine(({ before, messageId, activityId }) =>
  before ? Boolean(messageId) !== Boolean(activityId) : !messageId && !activityId);
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return new Response(null, { status: 400, headers });
  const data = parsed.data;
  const viewer = await getViewer();
  if (!viewer || !canChat(viewer) || viewer.orgId !== data.org || viewer.userId !== data.user) {
    return new Response(null, { status: 403, headers });
  }
  try {
    const room = data.room ? await resolveRoom(viewer, data.room) : null;
    if (room && data.tray) return Response.json(await trayTasks(viewer, room, data.tray === "mine", data.search, data.offset), { headers });
    const activity = data.activity === "1";
    const cursor = data.messageId ?? data.activityId;
    if (room && data.before && cursor) {
      return Response.json(await chatThread(viewer, room, activity, { at: data.before, id: cursor }), { headers });
    }
    const [summaries, thread] = await Promise.all([chatSummaries(viewer), room ? chatThread(viewer, room, activity) : null]);
    return Response.json({ orgId: viewer.orgId, userId: viewer.userId, summaries, active: data.room ?? null, thread }, { headers });
  } catch (error) {
    if (error instanceof GuardError) return new Response(null, { status: 404, headers });
    throw error;
  }
}
