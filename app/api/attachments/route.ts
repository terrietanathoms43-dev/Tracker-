import { appOrigin } from "@/lib/app-url";
import { GuardError, guardMessage } from "@/lib/action-result";
import { sniffImage } from "@/lib/attachments/image";
import { storeAttachment, storeDraftAttachment } from "@/lib/dal/attachments";
import { LIMITS } from "@/lib/limits";
import { log } from "@/lib/log";
import { rateLimitHit } from "@/lib/rate-limit";
import { getViewer } from "@/lib/viewer";

// POST /api/attachments: one image for a task's comment box (2026-12-14). The browser has already compressed it to
// LIMITS.attachmentBytes; this checks who is asking, the real bytes (not the declared type) and the size, then keeps
// it unposted until the comment claims it (lib/dal/attachments.ts). A route handler, not a server action, because
// a server action's request body is capped below an image's size.

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const ID = /^[A-Za-z0-9-]{1,64}$/;

export async function POST(request: Request) {
  if (request.headers.get("origin") !== appOrigin()) return reply({ error: "Invalid origin." }, 403);
  const viewer = await getViewer();
  if (viewer === null) return reply({ error: "Sign in again to attach images." }, 401);
  if (rateLimitHit(`attachments:${viewer.userId}`, 30, 60_000)) return reply({ error: "Too many images at once. Try again in a minute." }, 429);

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const taskId = form?.get("taskId");
  const draft = form?.get("for") === "task";
  if (!(file instanceof File) || (!draft && (typeof taskId !== "string" || !ID.test(taskId)))) return reply({ error: "Attach one image to a task." }, 400);
  if (file.size > LIMITS.attachmentBytes) return reply({ error: `Images can be ${Math.round(LIMITS.attachmentBytes / 1024)} KB at most after compressing.` }, 413);

  const bytes = Buffer.from(await file.arrayBuffer());
  const image = sniffImage(bytes);
  if (image === null) return reply({ error: "Only PNG, JPEG, WebP and GIF images can be attached." }, 415);

  try {
    // `for=task` is a description image pasted before the task exists: a draft the create/edit save claims.
    const stored = draft ? await storeDraftAttachment(viewer, image, bytes) : await storeAttachment(viewer, taskId as string, image, bytes);
    log.info("tasks.attachment_uploaded", { orgId: viewer.orgId, taskId: typeof taskId === "string" ? taskId : null, draft, bytes: bytes.length, by: viewer.userId });
    return reply(stored, 201);
  } catch (error) {
    if (error instanceof GuardError) return reply({ error: guardMessage(error) }, error.code === "not_found" ? 404 : 403);
    log.error("tasks.attachment_failed", { orgId: viewer.orgId, taskId, error: String(error) });
    return reply({ error: "The image could not be saved. Try again." }, 500);
  }
}
