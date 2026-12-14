// Browser only: shrinks a pasted or picked image to fit LIMITS.attachmentBytes before it is uploaded (2026-12-14,
// Raheem's rule: every image 400 KB or less, whatever was pasted). Screen text stays readable: the long side is
// kept up to LIMITS.attachmentEdge and the quality steps down before the size does.

import { LIMITS } from "@/lib/limits";

const KEEP_AS_IS = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

let webpSupport: Promise<boolean> | null = null;

/** WebP where the browser can write it (Safari can't, and hands back a PNG), JPEG otherwise. */
async function outputType(): Promise<string> {
  webpSupport ??= (async () => {
    const probe = document.createElement("canvas");
    probe.width = probe.height = 1;
    return (await encode(probe, "image/webp", 0.8))?.type === "image/webp";
  })();
  return (await webpSupport) ? "image/webp" : "image/jpeg";
}

/** The image to upload, or an Error saying why it can't be attached. */
export async function compressImage(file: File, maxBytes = LIMITS.attachmentBytes, maxEdge = LIMITS.attachmentEdge): Promise<Blob | Error> {
  if (!file.type.startsWith("image/")) return new Error(`${file.name || "That file"} is not an image.`);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return new Error(`${file.name || "That image"} could not be read.`);
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    if (file.size <= maxBytes && longest <= maxEdge && KEEP_AS_IS.has(file.type)) return file;

    // Each try shrinks the sides by how far the last one missed (bytes grow roughly with the area), so even a huge
    // noisy image needs two or three encodes, not a sweep of every quality and size.
    let scale = Math.min(1, maxEdge / longest);
    let quality = 0.85;
    const type = await outputType();
    for (let round = 0; round < 5; round += 1) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) return new Error("This browser can't prepare images.");
      // JPEG has no transparency: a white page behind it, as a screenshot would have.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await encode(canvas, type, quality);
      if (!blob) return new Error("This browser can't prepare images.");
      if (blob.size <= maxBytes) return blob;
      quality = Math.max(0.6, quality - 0.1);
      scale *= Math.min(0.9, Math.sqrt(maxBytes / blob.size) * 0.95);
    }
    return new Error(`${file.name || "That image"} is too large to attach.`);
  } finally {
    bitmap.close();
  }
}
