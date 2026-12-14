import { readableAttachment } from "@/lib/dal/attachments";
import { getViewer } from "@/lib/viewer";

// GET /api/attachments/<id>: an image from a comment, for people who can read its task (2026-12-14). Anything else
// is the same 404, so an id says nothing about whether the image exists. An image never changes once stored, so the
// browser may keep it, privately.

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

export async function GET(_request: Request, ctx: RouteContext<"/api/attachments/[id]">) {
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return notFound();
  const viewer = await getViewer();
  if (viewer === null) return notFound();
  const image = await readableAttachment(viewer, id);
  if (image === null) return notFound();
  return new Response(new Uint8Array(image.data), {
    headers: {
      "Content-Type": image.contentType,
      "Content-Length": String(image.data.length),
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    },
  });
}
