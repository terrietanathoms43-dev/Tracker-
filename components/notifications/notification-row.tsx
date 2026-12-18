"use client";

import { cn } from "cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { markNotificationRead } from "@/actions/notifications";
import { switchOrganizationQuiet } from "@/actions/org";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { projectScopeCookie } from "@/lib/project-scope";
import { toast } from "sonner";

// One notification: a real link to what it is about. Opening an unread one marks it read first, from here,
// because that is the one place that knows a notification was opened (the page it leads to belongs to
// another feature). The action refresh()es, so the shell's unread count is already right when the next page
// shows. Opening it in a new tab still marks it read, without waiting.
//
// The inbox is global (2026-12-18): a row from another workspace asks before crossing — the same shape as
// the task page's project prompt — then switches the workspace cookie, aims the project picker at the
// notice's own project, and lands on the link. New-tab clicks can never carry the switch, so they just
// mark the row read (the linked page can 404 in the wrong workspace — nothing breaks).

export type NotificationRowData = {
  id: string;
  title: string;
  body: string | null;
  href: string;
  unread: boolean;
  orgId: string;
  orgName: string;
  projectId: string | null;
  /** Rendered under the body when the inbox is showing more than one workspace or a project matters. */
  context?: string | null;
};

export function NotificationRow({ item, time, activeOrgId }: { item: NotificationRowData; time: ReactNode; activeOrgId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [askSwitch, setAskSwitch] = useState(false);
  const foreign = item.orgId !== activeOrgId;

  const openHere = (event: React.MouseEvent) => {
    const newTab = event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0;
    if (newTab) {
      if (item.unread) void markNotificationRead({ id: item.id });
      return;
    }
    event.preventDefault();
    if (foreign) {
      setAskSwitch(true);
      return;
    }
    startTransition(async () => {
      if (item.unread) await markNotificationRead({ id: item.id });
      router.push(item.href);
    });
  };

  const switchAndOpen = () => {
    startTransition(async () => {
      const result = await switchOrganizationQuiet({ orgId: item.orgId });
      if (!result.ok) {
        toast.error("Could not switch workspace.");
        return;
      }
      document.cookie = projectScopeCookie(item.projectId ?? "");
      if (item.unread) await markNotificationRead({ id: item.id });
      router.push(item.href);
    });
  };

  return (
    <li>
      <Link
        href={item.href}
        aria-busy={pending || undefined}
        onClick={openHere}
        className="flex items-start gap-3 px-3 py-2.5 transition-colors outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-4"
      >
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", item.unread ? "bg-highlight" : "bg-transparent")}>
          {item.unread ? <span className="sr-only">Unread: </span> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block text-sm", item.unread ? "font-semibold" : "font-medium text-muted-foreground")}>{item.title}</span>
          {item.body ? <span className="mt-0.5 line-clamp-2 block text-[13px] text-muted-foreground">{item.body}</span> : null}
          {item.context ? <span className="mt-0.5 block text-[11px] font-medium tracking-wide text-muted-foreground/80 uppercase">{item.context}</span> : null}
        </span>
        <span className="shrink-0 text-[13px] text-muted-foreground">{time}</span>
      </Link>
      <Dialog open={askSwitch} onOpenChange={setAskSwitch}>
        <DialogContent className="sm:max-w-md" data-notification-org-dialog>
          <DialogHeader>
            <DialogTitle>You&apos;re heading into {item.orgName}</DialogTitle>
            <DialogDescription>
              This notification is from <strong className="font-medium text-foreground">{item.orgName}</strong>, a different workspace. Switch to it
              to see this?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAskSwitch(false)} data-notification-org-stay>
              Stay here
            </Button>
            <Button onClick={switchAndOpen} disabled={pending} data-notification-org-go>
              {pending ? "Switching…" : `Switch to ${item.orgName}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}
