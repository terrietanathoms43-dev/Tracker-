"use client";

import { useEffect } from "react";

// Brings the element the address's #fragment names into view once it is on the page (2026-12-05: Home's Mentions tab
// links to /my-work#mention-<id>). The page streams in behind Suspense, so the row may not exist when the browser
// tries the fragment itself: look for it a few times, then stop. Only fragments starting with `prefix` are handled.

const TRIES = 20;
const EVERY_MS = 150;

export function ScrollToHash({ prefix }: { prefix: string }) {
  useEffect(() => {
    const hash = decodeURIComponent(window.location.hash.slice(1));
    if (!hash.startsWith(prefix)) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      const target = document.getElementById(hash);
      tries += 1;
      if (target) {
        // :target only follows full page loads, not the app's own navigation, so mark the row for its highlight.
        document.querySelectorAll("[data-hash-target]").forEach((el) => el.removeAttribute("data-hash-target"));
        target.setAttribute("data-hash-target", "");
        target.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        window.clearInterval(timer);
      } else if (tries >= TRIES) window.clearInterval(timer);
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, [prefix]);
  return null;
}
