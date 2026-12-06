import "server-only";
import { and, eq, gt, inArray } from "drizzle-orm";
import { db } from "@/db";
import { notificationPushSubscriptions, organizationMembers, sessions } from "@/db/schema";
import { log } from "@/lib/log";
import { allowedPushEndpoint, encryptPush, validPushKeys, vapidAuthorization, type BrowserSubscription, type PushKeys } from "./protocol";

export function pushConfig(): PushKeys | null {
  const keys = { publicKey: process.env.WEB_PUSH_PUBLIC_KEY ?? "", privateKey: process.env.WEB_PUSH_PRIVATE_KEY ?? "", subject: process.env.WEB_PUSH_SUBJECT ?? "" };
  return validPushKeys(keys) ? keys : null;
}

type Target = BrowserSubscription & { sessionId: string };
type Notice = { id: string; userId: string; orgId: string };

/** Generic encrypted lock-screen text; the actual task details stay behind the signed-in inbox. */
export async function sendDevicePush(keys: PushKeys, target: Target, tag: string): Promise<boolean> {
  if (!allowedPushEndpoint(target.endpoint)) return false;
  try {
    const encrypted = encryptPush(target, JSON.stringify({ tag }));
    const response = await fetch(target.endpoint, {
      method: "POST", redirect: "error", cache: "no-store",
      headers: {
        Authorization: vapidAuthorization(keys, target.endpoint),
        "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
        TTL: "3600", Urgency: "normal",
      },
      body: new Uint8Array(encrypted), signal: AbortSignal.timeout(8000),
    });
    if (response.status === 404 || response.status === 410) {
      await db.delete(notificationPushSubscriptions).where(and(
        eq(notificationPushSubscriptions.endpoint, target.endpoint),
        eq(notificationPushSubscriptions.sessionId, target.sessionId),
      ));
    }
    if (!response.ok) log.warn("push.rejected", { status: response.status });
    return response.ok;
  } catch {
    // Never log capability URLs or subscription credentials.
    log.warn("push.delivery_failed");
    return false;
  }
}

/** Called after notice insertion; revoked/expired sessions and former workspace members are excluded. */
export async function dispatchDevicePush(notices: Notice[]) {
  const keys = pushConfig();
  if (!keys || !notices.length) return;
  try {
    const targets = await db.select({
      endpoint: notificationPushSubscriptions.endpoint, p256dh: notificationPushSubscriptions.p256dh,
      auth: notificationPushSubscriptions.auth, sessionId: notificationPushSubscriptions.sessionId,
      userId: sessions.userId, orgId: organizationMembers.orgId,
    }).from(notificationPushSubscriptions)
      .innerJoin(sessions, eq(sessions.id, notificationPushSubscriptions.sessionId))
      .innerJoin(organizationMembers, eq(organizationMembers.userId, sessions.userId))
      .where(and(gt(sessions.expiresAt, new Date()),
        inArray(sessions.userId, [...new Set(notices.map((notice) => notice.userId))]),
        inArray(organizationMembers.orgId, [...new Set(notices.map((notice) => notice.orgId))])));
    const jobs = notices.flatMap((notice) => targets
      .filter((target) => target.userId === notice.userId && target.orgId === notice.orgId)
      .map((target) => ({ target, tag: notice.id })));
    for (let offset = 0; offset < jobs.length; offset += 10) {
      await Promise.all(jobs.slice(offset, offset + 10).map(({ target, tag }) => sendDevicePush(keys, target, tag)));
    }
  } catch { log.warn("push.dispatch_failed"); }
}
