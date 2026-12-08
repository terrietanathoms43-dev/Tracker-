import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { Readable } from "node:stream";
import { connection } from "next/server";

const types: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
};

// All workers serve the same immutable assets, including assets from the previous build.
// Next's own static directory is indexed when the worker starts, before new assets are published.
export async function GET(_request: Request, { params }: { params: Promise<{ asset: string[] }> }) {
  await connection();
  const { asset: [next, staticPart, ...parts] } = await params;
  const directory = process.env.TRACKWISE_STATIC_DIR;
  const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!directory || next !== "_next" || staticPart !== "static" || !parts.length ||
      parts.some((part) => !part || part === "." || part === ".." || /[/\\\u0000]/.test(part))) return missing();

  try {
    const root = await realpath(directory);
    const file = await realpath(join(root, ...parts));
    if (!file.startsWith(root + sep)) return missing();
    const info = await stat(file);
    if (!info.isFile()) return missing();
    const stream = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>;
    return new Response(stream, { headers: {
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Length": String(info.size),
      "Content-Type": types[extname(file).toLowerCase()] ?? "application/octet-stream",
    } });
  } catch {
    return missing();
  }
}
