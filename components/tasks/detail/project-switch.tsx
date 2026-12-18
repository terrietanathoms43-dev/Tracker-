"use client";

import { FolderKanban } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { projectScopeCookie } from "@/lib/project-scope";

// Heading into another project (2026-12-14, the owner's ticket and Erinski's ask on "Test notification"): a task
// opened from a notification or a link while the navigation's picker names a different project says so first, and
// offers to switch the picker to the task's project, so the rest of the app matches what the person is looking at.
// Staying leaves a slim strip with the same Switch. The page renders this only when the picker names a project
// (never on "All projects") and it is not the task's; switching writes the picker's own cookie and refreshes, after
// which the page no longer renders it. The page keys it by task, so each task asks once per visit.

type Project = { id: string; name: string };

export function ProjectSwitchPrompt({ from, to }: { from: Project; to: Project | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [switched, setSwitched] = useState(false);
  const [pending, startTransition] = useTransition();
  const target = to?.name ?? "All projects";
  const switchProject = () => {
    document.cookie = projectScopeCookie(to?.id ?? "");
    setSwitched(true);
    setOpen(false);
    startTransition(() => router.refresh());
    toast.success(to ? `Switched to ${to.name}.` : "Switched to All projects.");
  };
  const where = to ? (
    <>
      This task is in <strong className="font-medium text-foreground">{to.name}</strong>, but you have{" "}
      <strong className="font-medium text-foreground">{from.name}</strong> picked. Switch to {to.name} so you can see its other tasks too?
    </>
  ) : (
    <>
      This task isn&apos;t in any project, but you have <strong className="font-medium text-foreground">{from.name}</strong> picked. Switch to
      All projects?
    </>
  );
  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md" data-project-switch-dialog>
          <DialogHeader>
            <DialogTitle className="wrap-break-word">{to ? `You're heading into ${to.name}` : "This task is outside any project"}</DialogTitle>
            <DialogDescription>{where}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-wrap">
            <Button variant="outline" onClick={() => setOpen(false)} data-project-switch-stay className="h-auto min-w-0 flex-1 whitespace-normal py-2">
              Stay in {from.name}
            </Button>
            <Button onClick={switchProject} disabled={pending} data-project-switch-go className="h-auto min-w-0 flex-1 whitespace-normal py-2">
              Switch to {target}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {open || switched ? null : (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-dashed bg-muted/50 px-3 py-2 text-[13px] text-muted-foreground" data-project-switch-strip>
          <FolderKanban className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 basis-56">{to ? <>This task is in <span className="font-medium text-foreground">{to.name}</span>; you&apos;re viewing {from.name}.</> : <>This task isn&apos;t in a project; you&apos;re viewing {from.name}.</>}</span>
          <Button variant="outline" size="sm" onClick={switchProject} disabled={pending} className="h-auto min-w-0 max-w-full shrink whitespace-normal py-1.5 text-left">
            Switch to {target}
          </Button>
        </div>
      )}
    </>
  );
}
