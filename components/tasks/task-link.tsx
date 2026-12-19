"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, use, type ComponentProps } from "react";
import { chatTaskHref } from "@/lib/chat";

// Embedded task links follow the surrounding view, even inside a sheet or a comment.
// Outside a panel, keep Next's usual task-page navigation and fragment handling.
export const TaskPanelHref = createContext<((id: string) => string) | null>(null);

// The palette and creation toast live above the page. Resolve their destination at click time,
// since the person may already have switched rooms or returned to Task View.
export function useOpenTask() {
  const router = useRouter();
  return (id: string) => {
    if (location.pathname !== "/chat") return router.push("/tasks/" + id);
    const room = new URLSearchParams(location.search).get("room") || "workspace";
    router.replace(chatTaskHref(room, id), { scroll: false });
  };
}

export function TaskLink({ href, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const panel = use(TaskPanelHref);
  const task = panel && /^\/tasks\/([a-zA-Z0-9_-]+)(#.*)?$/.exec(href);
  if (!panel || !task) return <Link href={href} {...props} />;
  return <Link {...props} href={panel(task[1]) + (task[2] ?? "")} replace scroll={false} prefetch={false} />;
}
