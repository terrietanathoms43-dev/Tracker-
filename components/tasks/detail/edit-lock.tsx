"use client";

import { Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { claimTaskEdit, releaseTaskEdit } from "@/actions/edit-locks";

// The task page's edit access (2026-12-05; lib/dal/edit-locks.ts). A person who may change the task claims it on
// arrival and renews it every HEARTBEAT_MS while the tab is in view; leaving the page lets it go, and a tab left in
// the background lets it lapse after a minute. While someone else holds it, the banner at the top names them (only the
// holder, never everyone looking), the page's fields are read-only and comments stay open; the page asks again on the
// same beat and opens up as soon as the task is free. When what the server drew no longer matches who holds it (the
// other person left, or someone claimed it first), the page is drawn again.

/** Matches HEARTBEAT_MS in lib/dal/edit-locks.ts (that module is server-only). */
const HEARTBEAT_MS = 20_000;

type Holder = { id: string; name: string } | null;

export function EditLock({ taskId, viewerId, canClaim, initialHolder }: { taskId: string; viewerId: string; canClaim: boolean; initialHolder: Holder }) {
  const router = useRouter();
  const [holder, setHolder] = useState<Holder>(initialHolder);
  // A new drawing from the server says who holds it now: take its word (state from props, without an effect).
  const [drawn, setDrawn] = useState<Holder>(initialHolder);
  if ((drawn?.id ?? null) !== (initialHolder?.id ?? null)) {
    setDrawn(initialHolder);
    setHolder(initialHolder);
  }
  // Whether the page as drawn is locked for this viewer: the server's answer when it drew it.
  const drawnLocked = initialHolder !== null && initialHolder.id !== viewerId;
  const drawnRef = useRef(drawnLocked);
  const refreshing = useRef(false);
  useEffect(() => {
    drawnRef.current = drawnLocked;
    refreshing.current = false;
  }, [drawnLocked]);

  useEffect(() => {
    if (!canClaim) return;
    let stopped = false;
    let timer: number | undefined;
    const claim = async () => {
      if (document.visibilityState !== "visible") return;
      const result = await claimTaskEdit({ taskId });
      if (stopped || !result.ok) return;
      const next = result.data.holder;
      setHolder(next);
      const lockedNow = next !== null && next.id !== viewerId;
      if (lockedNow !== drawnRef.current && !refreshing.current) {
        refreshing.current = true;
        router.refresh();
      }
    };
    const start = () => {
      window.clearInterval(timer);
      void claim();
      timer = window.setInterval(claim, HEARTBEAT_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") start();
      else window.clearInterval(timer);
    };
    const release = () => void releaseTaskEdit({ taskId });
    start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", release);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", release);
      release();
    };
  }, [canClaim, taskId, viewerId, router]);

  if (holder === null || holder.id === viewerId) return null;
  return (
    <div role="status" className="mb-4 flex items-start gap-2.5 rounded-lg border border-status-amber-dot/40 bg-status-amber-bg px-4 py-2.5 text-[13px] text-status-amber-fg" data-edit-lock-banner>
      <Lock className="mt-px size-4 shrink-0" aria-hidden />
      <p className="min-w-0">
        <span className="font-semibold">{holder.name}</span> is editing this task.{" "}
        {canClaim ? "Everything except comments is locked until they leave it; this page opens up by itself then." : "Changes wait until they leave it; comments are open."}
      </p>
    </div>
  );
}
