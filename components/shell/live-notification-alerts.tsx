"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { alertEnabled, playAlertSound, showDeviceAlert, unlockAlertSound } from "@/lib/notification-alerts";

type Item = { id: string; title: string; href: string; readAt: string | null };
type Snapshot = { userId: string; orgId: string; unread: number; items: Item[] };
const INTERVAL = 15_000;

export function LiveNotificationAlerts() {
  const router = useRouter();

  useEffect(() => {
    let stopped = false;
    let busy = false;
    let snapshot: Snapshot | null = null;
    let timer: number | undefined;
    let controller: AbortController | undefined;

    const unlock = () => {
      if (snapshot && alertEnabled(snapshot.userId, "sound")) void unlockAlertSound();
    };

    async function announce(next: Snapshot, arrivals: Item[]) {
      const key = "trackwise.alert-seen." + JSON.stringify([next.userId, next.orgId]);
      const deliver = async () => {
        if (stopped) return;
        let seen: string[] = [];
        try {
          const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
          if (Array.isArray(saved)) seen = saved.filter((item): item is string => typeof item === "string");
        } catch { /* per-tab fallback */ }
        const fresh = arrivals.filter((item) => !seen.includes(item.id));
        try { localStorage.setItem(key, JSON.stringify([...new Set([...next.items.map((item) => item.id), ...seen])].slice(0, 200))); } catch { /* private mode */ }
        if (!fresh.length) return;
        if (alertEnabled(next.userId, "sound")) playAlertSound();
        const latest = fresh[0];
        if (document.visibilityState === "visible") {
          toast(fresh.length === 1 ? latest.title : fresh.length + " new notifications", {
            action: { label: "View", onClick: () => router.push(fresh.length === 1 ? latest.href : "/notifications") },
          });
        } else if (alertEnabled(next.userId, "device")) {
          await showDeviceAlert(latest.id, fresh.length === 1 ? latest.href : "/notifications").catch(() => {});
        }
      };
      if ("locks" in navigator) await navigator.locks.request(key, deliver);
      else await deliver();
    }

    async function poll() {
      if (stopped || busy) return;
      busy = true;
      controller = new AbortController();
      try {
        const response = await fetch("/api/notifications/live", { cache: "no-store", signal: controller.signal });
        if (stopped) return;
        if (response.status === 401) { snapshot = null; return; }
        if (!response.ok) return;
        const next: Snapshot = await response.json();
        if (stopped) return;
        const previous = snapshot;
        snapshot = next;
        if (!previous || previous.userId !== next.userId || previous.orgId !== next.orgId) return;
        const known = new Set(previous.items.map((item) => item.id));
        const arrivals = next.items.filter((item) => !item.readAt && !known.has(item.id));
        if (previous.unread !== next.unread || arrivals.length) router.refresh();
        if (arrivals.length) await announce(next, arrivals);
      } catch { /* a temporary network failure must not interrupt work */ }
      finally { busy = false; }
    }

    const visible = () => { if (document.visibilityState === "visible") void poll(); };
    void poll();
    timer = window.setInterval(() => void poll(), INTERVAL);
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
    };
  }, [router]);

  return null;
}
