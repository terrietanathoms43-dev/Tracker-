"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { alertEnabled, getDeviceStatus, playAlertSound, setAlertEnabled, unlockAlertSound } from "@/lib/notification-alerts";

type Item = { id: string; title: string; body: string | null; href: string; readAt: string | null };
type Snapshot = { userId: string; orgId: string; unread: number; items: Item[] };
const INTERVAL = 15_000;

export function LiveNotificationAlerts() {
  const router = useRouter();

  useEffect(() => {
    let stopped = false;
    let busy = false;
    let snapshot: Snapshot | null = null;
    let controller: AbortController | undefined;
    let pendingSound = false;

    // A minimized/background tab may still play audio if the browser keeps it active.
    // With Web Push enabled, leave hidden-window alerts to the OS to avoid two sounds.
    const canChime = (userId: string) => document.visibilityState === "visible" ||
      (alertEnabled(userId, "sound") && !alertEnabled(userId, "device"));

    const trySound = () => {
      if (stopped || !snapshot || !canChime(snapshot.userId)) return;
      if (!alertEnabled(snapshot.userId, "sound")) { pendingSound = false; return; }
      if (pendingSound && playAlertSound()) pendingSound = false;
    };

    const unlock = () => {
      if (snapshot && alertEnabled(snapshot.userId, "sound")) {
        void unlockAlertSound().then((ready) => { if (ready) trySound(); });
      }
    };

    async function announce(next: Snapshot, arrivals: Item[]) {
      if (!canChime(next.userId)) return;
      const key = "trackwise.alert-seen." + JSON.stringify([next.userId, next.orgId]);
      const deliver = async () => {
        if (stopped || !canChime(next.userId)) return;
        let seen: string[] = [];
        try {
          const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
          if (Array.isArray(saved)) seen = saved.filter((item): item is string => typeof item === "string");
        } catch { /* per-tab fallback */ }
        const fresh = arrivals.filter((item) => !seen.includes(item.id));
        try { localStorage.setItem(key, JSON.stringify([...new Set([...next.items.map((item) => item.id), ...seen])].slice(0, 200))); } catch { /* private mode */ }
        if (!fresh.length) return;
        if (alertEnabled(next.userId, "sound")) {
          pendingSound = true;
          trySound();
        }
        const latest = fresh[0];
        if (document.visibilityState === "visible") {
          toast(fresh.length === 1 ? latest.title : fresh.length + " new notifications", {
            description: fresh.length === 1 ? latest.body?.replace(/\s+/g, " ").trim().slice(0, 180) || undefined : fresh.slice(0, 3).map((item) => item.title).join(" · "),
            action: { label: "View", onClick: () => router.push(fresh.length === 1 ? latest.href : "/notifications") },
          });
        }
      };
      if ("locks" in navigator) await navigator.locks.request(key, deliver);
      else await deliver();
    }

    async function poll() {
      if (stopped || busy || (document.visibilityState !== "visible" && (!snapshot || !canChime(snapshot.userId)))) return;
      trySound();
      busy = true;
      controller = new AbortController();
      try {
        const response = await fetch("/api/notifications/live", { cache: "no-store", signal: controller.signal });
        if (stopped) return;
        if (response.status === 401) { snapshot = null; pendingSound = false; return; }
        if (!response.ok) return;
        const next: Snapshot = await response.json();
        if (stopped || !canChime(next.userId)) return;
        const previous = snapshot;
        snapshot = next;
        if (!previous || previous.userId !== next.userId) {
          // The old browser-local switch may survive sign-out, but server subscriptions do not.
          void getDeviceStatus().then((status) => {
            if (!stopped && snapshot?.userId === next.userId) setAlertEnabled(next.userId, "device", status.enabled);
          }).catch(() => {});
        }
        if (!previous || previous.userId !== next.userId || previous.orgId !== next.orgId) {
          pendingSound = false;
          return;
        }
        const known = new Set(previous.items.map((item) => item.id));
        const arrivals = next.items.filter((item) => !item.readAt && !known.has(item.id));
        if (arrivals.length) await announce(next, arrivals);
        if (!stopped && (previous.unread !== next.unread || arrivals.length)) router.refresh();
      } catch { /* a temporary network failure must not interrupt work */ }
      finally { busy = false; }
    }

    const visible = () => {
      if (document.visibilityState === "visible") { trySound(); void poll(); }
    };
    const pushed = (event: MessageEvent) => { if (event.data?.type === "trackwise-push") void poll(); };
    if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", pushed);
    void poll();
    const timer = window.setInterval(() => void poll(), INTERVAL);
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    window.addEventListener("online", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      stopped = true;
      controller?.abort();
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener("online", visible);
      document.removeEventListener("visibilitychange", visible);
      if ("serviceWorker" in navigator) navigator.serviceWorker.removeEventListener("message", pushed);
    };
  }, [router]);

  return null;
}
