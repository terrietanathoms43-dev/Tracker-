import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("../../public/trackwise-alerts-sw.js", import.meta.url), "utf8");

async function push(payload: unknown, preview?: { title: string; body: string; href: string }) {
  const listeners: Record<string, (event: { data: { json: () => unknown }; waitUntil: (promise: Promise<void>) => void }) => void> = {};
  const showNotification = vi.fn(async () => {});
  const fetchPreview = vi.fn(async () => ({
    ok: Boolean(preview), json: async () => preview,
  }));
  const client = { postMessage: vi.fn() };
  runInNewContext(source, {
    self: {
      addEventListener: (type: string, listener: (event: { data: { json: () => unknown }; waitUntil: (promise: Promise<void>) => void }) => void) => { listeners[type] = listener; },
      location: { origin: "https://trackwise.example" },
      registration: { showNotification },
      clients: { matchAll: async () => [client] },
    },
    fetch: fetchPreview, URL, AbortSignal, encodeURIComponent,
  });
  let work: Promise<void> | undefined;
  listeners.push({ data: { json: () => payload }, waitUntil: (promise: Promise<void>) => { work = promise; } });
  await work;
  return { showNotification, fetchPreview, client };
}

describe("device notification previews", () => {
  it("shows authenticated notification details and the relevant link", async () => {
    const result = await push({ tag: "notice-1" }, { title: "New comment on Review UI", body: "Please check the layout.", href: "/tasks/123" });
    expect(result.fetchPreview).toHaveBeenCalledWith("/api/notifications/preview?id=notice-1", expect.objectContaining({ credentials: "same-origin", cache: "no-store" }));
    expect(result.showNotification).toHaveBeenCalledWith("TrackWise · New comment on Review UI", expect.objectContaining({
      body: "Please check the layout.", tag: "trackwise-notice-1", data: { href: "/tasks/123" },
    }));
    expect(result.client.postMessage).toHaveBeenCalledWith({ type: "trackwise-push" });
  });

  it("falls back to the inbox when no authorized preview is returned", async () => {
    const result = await push({ tag: "notice-2" });
    expect(result.showNotification).toHaveBeenCalledWith("TrackWise", expect.objectContaining({
      data: { href: "/notifications" },
    }));
  });

  it("does not open a cross-origin link", async () => {
    const result = await push({ tag: "notice-3" }, { title: "New activity", body: "", href: "https://other.example/task" });
    expect(result.showNotification).toHaveBeenCalledWith("TrackWise · New activity", expect.objectContaining({
      body: "Tap to view details.", data: { href: "/notifications" },
    }));
  });

  it("labels test notifications without requesting a private preview", async () => {
    const result = await push({ tag: "test-123" });
    expect(result.fetchPreview).not.toHaveBeenCalled();
    expect(result.showNotification).toHaveBeenCalledWith("TrackWise · Test notification", expect.objectContaining({
      data: { href: "/notifications" },
    }));
  });
});
