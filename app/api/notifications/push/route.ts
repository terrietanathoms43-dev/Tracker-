import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { z } from "zod";
import { db } from "@/db";
import { notificationPushSubscriptions } from "@/db/schema";
import { auth } from "@/lib/auth";
import { appOrigin } from "@/lib/app-url";
import { log } from "@/lib/log";
import { pushConfig, sendDevicePush } from "@/lib/push/delivery";
import { validSubscription } from "@/lib/push/protocol";
import { rateLimitHit } from "@/lib/rate-limit";

const response = (data: object, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "private, no-store" },
});
const encoded = z.string().regex(/^[A-Za-z0-9_-]+$/);
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("subscribe"), endpoint: z.string().max(2048), p256dh: encoded.length(87), auth: encoded.length(22) }),
  z.object({ action: z.literal("unsubscribe") }),
  z.object({ action: z.literal("test") }),
]);
const current = async () => auth.api.getSession({ headers: await headers(), query: { disableRefresh: true, disableCookieCache: true } });

export async function GET() {
  const session = await current();
  if (!session) return response({ error: "Sign in required" }, 401);
  const config = pushConfig();
  if (!config) return response({ publicKey: null, enabled: false });
  try {
    const [row] = await db.select({ endpoint: notificationPushSubscriptions.endpoint })
      .from(notificationPushSubscriptions).where(eq(notificationPushSubscriptions.sessionId, session.session.id)).limit(1);
    return response({ publicKey: config.publicKey, enabled: Boolean(row) });
  } catch {
    log.warn("push.settings_unavailable");
    return response({ publicKey: null, enabled: false });
  }
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== appOrigin()) return response({ error: "Invalid origin" }, 403);
  const session = await current();
  if (!session) return response({ error: "Sign in required" }, 401);
  if (rateLimitHit("push:" + session.user.id, 20, 60_000)) return response({ error: "Try again shortly" }, 429);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return response({ error: "Invalid subscription" }, 400);
  const data = parsed.data;
  const sessionId = session.session.id;
  try {
    if (data.action === "unsubscribe") {
      await db.delete(notificationPushSubscriptions).where(eq(notificationPushSubscriptions.sessionId, sessionId));
      return response({ ok: true });
    }
    const config = pushConfig();
    if (!config) return response({ error: "Push is not configured" }, 503);
    if (data.action === "test") {
      if (rateLimitHit("push-test:" + sessionId, 3, 60_000)) return response({ error: "Try again shortly" }, 429);
      const [target] = await db.select().from(notificationPushSubscriptions)
        .where(eq(notificationPushSubscriptions.sessionId, sessionId)).limit(1);
      if (!target) return response({ error: "Enable device notifications first" }, 409);
      return await sendDevicePush(config, target, "test-" + crypto.randomUUID())
        ? response({ ok: true }) : response({ error: "Push service did not accept the test" }, 502);
    }
    const { endpoint, p256dh, auth: secret } = data;
    if (!validSubscription({ endpoint, p256dh, auth: secret })) return response({ error: "Unsupported subscription" }, 400);
    await db.transaction(async (tx) => {
      // One subscription per signed-in browser session, with endpoint ownership transferred on a new login.
      await tx.delete(notificationPushSubscriptions).where(eq(notificationPushSubscriptions.sessionId, sessionId));
      await tx.insert(notificationPushSubscriptions).values({ endpoint, p256dh, auth: secret, sessionId })
        .onConflictDoUpdate({ target: notificationPushSubscriptions.endpoint, set: { p256dh, auth: secret, sessionId } });
    });
    return response({ ok: true });
  } catch {
    log.warn("push.settings_failed");
    return response({ error: "Device notifications are temporarily unavailable" }, 503);
  }
}
