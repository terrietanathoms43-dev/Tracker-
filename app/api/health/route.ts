import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  await connection();
  const release = process.env.TRACKWISE_RELEASE_ID ?? null;
  try {
    await db.execute(sql`select 1`);
  } catch {
    return Response.json({ ready: false, database: false, release }, { status: 503, headers });
  }
  // The deploy process checks these alongside the PM2 worker list. PIDs stay on the VPS.
  const healthDir = process.env.TRACKWISE_HEALTH_DIR;
  if (healthDir && release) {
    try {
      await writeFile(join(healthDir, String(process.pid)), release, { mode: 0o600 });
    } catch {
      return Response.json({ ready: false, database: true, release }, { status: 503, headers });
    }
  }
  return Response.json({ ready: true, database: true, release }, { headers });
}
