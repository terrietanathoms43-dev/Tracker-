"use client";

import { Settings } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { projectSettings, type ProjectSettings } from "@/actions/config";
import { setProjectRequireStarted } from "@/actions/projects";
import { ApprovalSettingsDialog } from "@/components/approvals/approval-settings-dialog";
import { StatusesCard } from "@/components/settings/admin-statuses";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toastResult } from "@/lib/toast-result";

// The project's own settings (docs/PLAN.md, status catalogs per project): the gear sits on the sidebar's
// project picker and on the project page. The modal holds everything scoped to the project — its task
// statuses and its sign-off chain. Chosen "All projects", the same gear edits the workspace default
// catalog every project-less task — and every project without its own rows — follows. Admins and leaders
// edit; everyone else reads the same screens.

type Loaded = ProjectSettings | null;

/** The project's Task rules (2026-12-11): the one switch that turns the legacy must-be-in-progress guard back on. */
function RequireStartedSwitch({ projectId, initial, readOnly }: { projectId: string; initial: boolean; readOnly: boolean }) {
  const [on, setOn] = useState(initial);
  const [saving, startTransition] = useTransition();
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3 sm:px-5">
      <div className="min-w-0">
        <Label htmlFor="require-started" className="text-sm font-medium">
          Require In progress before completing
        </Label>
        <p id="require-started-hint" className="mt-0.5 text-[13px] text-muted-foreground">
          When on, a task must be moved to In progress before it can be completed or sent for approval. When off, either move is allowed straight from Not started.
        </p>
      </div>
      <Switch
        id="require-started"
        className="mt-0.5"
        checked={on}
        disabled={readOnly || saving}
        aria-describedby="require-started-hint"
        onCheckedChange={(checked) => {
          setOn(checked);
          startTransition(async () => {
            const result = await setProjectRequireStarted({ projectId, requireStarted: checked });
            if (!toastResult(result)) setOn(!checked);
          });
        }}
      />
    </div>
  );
}

function useLoaded(projectId: string, open: boolean): { data: Loaded; loading: boolean; reload: () => void } {
  const [data, setData] = useState<Loaded>(null);
  const [loading, startTransition] = useTransition();
  const load = useCallback(
    (reset: boolean) =>
      startTransition(async () => {
        if (reset) setData(null);
        const result = await projectSettings({ projectId });
        if (result.ok) setData(result.data);
        else toastResult(result);
      }),
    [projectId],
  );
  // The first open for a project — and a project change while open — fetches in an effect: a transition may
  // not start during render (2026-12-10). A ref guards it: which project the dialog last fetched is bookkeeping,
  // not something to render.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open || loadedFor.current === projectId) return;
    loadedFor.current = projectId;
    load(true);
  }, [open, projectId, load]);
  return { data, loading: loading && data === null, reload: () => load(false) };
}

export function ProjectSettingsDialog({
  projectId,
  projectName,
  /** Seed the modal when the page already has the data (the project page does); the gear refetches after it changes anything. */
  initial,
}: {
  projectId: string;
  projectName: string;
  initial?: ProjectSettings;
}) {
  const [open, setOpen] = useState(false);
  const { data, loading, reload } = useLoaded(projectId, open && initial === undefined);
  const shown = initial ?? data;
  const scope = projectId === "" ? "Workspace" : projectName;
  return (
    <>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={`${scope} settings`} title={`${scope} settings`} data-project-settings onClick={() => setOpen(true)}>
        <Settings aria-hidden />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl" >
          <DialogHeader>
            <DialogTitle>{scope} settings</DialogTitle>
            <DialogDescription>
              {projectId === "" ? "The statuses every project-less task — and every project without its own — follows." : `Statuses and sign-off for ${projectName}.`}
            </DialogDescription>
          </DialogHeader>
          {shown === null ? (
            <p className="px-1 py-6 text-center text-sm text-muted-foreground">{loading || initial === undefined ? "Loading…" : "Nothing to show."}</p>
          ) : (
            <div className="grid gap-6">
              <StatusesCard statuses={shown.statuses} usage={shown.usage} projectId={projectId} readOnly={!shown.canEdit} afterSave={reload} />
              {projectId !== "" && shown.requireStarted !== null ? (
                <section aria-label="Task rules" className="rounded-lg border bg-card">
                  <div className="px-4 pt-3.5 sm:px-5">
                    <h2 className="text-base font-semibold">Task rules</h2>
                  </div>
                  <RequireStartedSwitch projectId={projectId} initial={shown.requireStarted} readOnly={!shown.canEdit} />
                </section>
              ) : null}
              {projectId !== "" && shown.approval !== null ? (
                <section aria-label="Sign-off" className="rounded-lg border bg-card">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold">Require sign-off</h2>
                      <p className="text-sm text-muted-foreground">
                        {shown.approval.requiresApproval
                          ? `New tasks in ${projectName} wait for sign-off${shown.approval.steps.length > 0 ? ` — ${shown.approval.steps.length} ${shown.approval.steps.length === 1 ? "step" : "steps"}` : ""}.`
                          : "New tasks in this project go live at once."}
                      </p>
                    </div>
                    {shown.canEdit ? <ApprovalSettingsDialog scope={{ projectId }} settings={shown.approval} people={shown.people} what="this project" /> : null}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
