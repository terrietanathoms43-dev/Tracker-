// An attachment's address in text (2026-12-15): `/api/attachments/<id>` is the only image URL the markdown
// renderer draws (a private, signed-in route — anything else would phone home), and the same token is what
// createTask/editTask read to claim or carry an image pasted into a task's description.

export const attachmentSrc = (id: string) => `/api/attachments/${id}`;

/** The markdown ref a description form inserts for one uploaded image. */
export const imageRef = (id: string) => `![](${attachmentSrc(id)})`;

const REF = new RegExp(`${attachmentSrc("([A-Za-z0-9-]{1,64})")}`, "gu");

/** Every attachment id `text` references, first mention order, no repeats. */
export function attachmentRefsIn(text: string): string[] {
  return [...new Set([...text.matchAll(REF)].map((match) => match[1]!))];
}

/** `text` with every `/api/attachments/<id>` rewritten through `rename` (only ids it maps change). */
export function rewriteAttachmentRefs(text: string, rename: (id: string) => string): string {
  return text.replace(REF, (whole, id: string) => whole.replace(id, rename(id)));
}
