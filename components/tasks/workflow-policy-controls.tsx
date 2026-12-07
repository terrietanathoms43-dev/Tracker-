"use client";

import { useState, useTransition, useId } from "react";
import { ChevronDown, ClipboardList, Plus, RefreshCw } from "lucide-react";
import { createWorkflowPolicy, attachWorkflowPolicy, applyWorkflowPolicies, detachWorkflowPolicy } from "@/actions/workflow-policies";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { PolicySignoff } from "@/lib/tasks/workflow-policies";
import { toastResult } from "@/lib/toast-result";

type Option = { id: string; name: string };
type Scope = { kind: "workspace" | "project" | "goal"; id: string };

export function WorkflowPolicyControls({ scope, policies, attached }: { scope: Scope; policies: Option[]; attached: string[] }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [labels, setLabels] = useState("");
  const [description, setDescription] = useState("");
  const [signoff, setSignoff] = useState<PolicySignoff>("signed");
  const [automatic, setAutomatic] = useState(true);
  const [selected, setSelected] = useState("");
  const [pending, startTransition] = useTransition();
  const [detachId, setDetachId] = useState<string | null>(null);
  const automaticId = useId();
  const active = policies.filter((p) => attached.includes(p.id));
  const available = policies.filter((p) => !attached.includes(p.id));
  const selectedAvailable = available.some((p) => p.id === selected);
  return (
    <section data-policy-scope-controls className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b pb-3">
      <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        <ClipboardList className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="font-medium">Policies</span>
        <Badge variant="secondary" className="tabular-nums">{active.length} automatic</Badge>
      </div>
      <Dialog open={open} onOpenChange={(next) => { if (!pending) { setOpen(next); setDetachId(null); } }}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" size="sm" data-policy-manage>Manage policies</Button>
        </DialogTrigger>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Manage {scope.kind} policies</DialogTitle>
            <DialogDescription>Automatic policies apply to open and future tasks. Completed task history remains unchanged.</DialogDescription>
          </DialogHeader>
          <div className="grid min-w-0 gap-4">
            <div className="grid gap-2">
              <p className="text-sm font-medium">Automatic policies</p>
              {active.length === 0 ? <p className="rounded-md border border-dashed px-3 py-3 text-sm text-muted-foreground">No automatic policies attached.</p> : null}
              {active.map((p) => (
                <div key={p.id} className="grid gap-2 rounded-md border px-3 py-2">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words text-sm font-medium">{p.name}</span>
                    <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setDetachId(p.id)}>Detach</Button>
                  </div>
                  {detachId === p.id ? <div className="grid gap-2">
                    <p className="text-xs text-muted-foreground">Stop automatic application? Existing task requirements stay in place.</p>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setDetachId(null)}>Cancel</Button>
                      <Button type="button" variant="destructive" size="sm" disabled={pending} onClick={() => startTransition(async () => { const result = await detachWorkflowPolicy({ scope, policyId: p.id }); toastResult(result); if (result.ok) setDetachId(null); })}>Confirm detach</Button>
                    </div>
                  </div> : null}
                </div>
              ))}
            </div>
            <div className="grid gap-2 border-t pt-4">
              <p className="text-sm font-medium">Attach an existing policy</p>
              {available.length ? <div className="flex flex-col gap-2 sm:flex-row">
                <Select value={selectedAvailable ? selected : ""} onValueChange={setSelected} disabled={pending}>
                  <SelectTrigger aria-label="Select existing policy" className="w-full min-w-0 sm:flex-1"><SelectValue placeholder="Select policy" /></SelectTrigger>
                  <SelectContent position="popper">{available.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
                <Button type="button" disabled={pending || !selectedAvailable} onClick={() => startTransition(async () => { const result = await attachWorkflowPolicy({ scope, policyId: selected }); toastResult(result); if (result.ok) setSelected(""); })}>Attach automatically</Button>
              </div> : <p className="text-sm text-muted-foreground">No additional policies available. Create a reusable policy below.</p>}
            </div>
            <details data-policy-create className="group border-t pt-3">
              <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded-md py-1 text-sm font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"><Plus className="size-4" aria-hidden />Create reusable policy<ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden /></summary>
              <div className="mt-3 grid gap-3">
                <label className="grid gap-1.5 text-sm font-medium">Policy name<Input data-policy-name value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></label>
                <label className="grid gap-1.5 text-sm font-medium">Description (optional)<Textarea data-policy-description value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={1000} /></label>
                <PolicySignoffField value={signoff} onChange={setSignoff} />
                <label className="grid gap-1.5 text-sm font-medium">Required steps (one per line)<Textarea data-policy-steps value={labels} onChange={(e) => setLabels(e.target.value)} rows={4} maxLength={4000} /></label>
                <div className="flex items-center gap-2"><Checkbox id={automaticId} data-policy-automatic checked={automatic} onCheckedChange={(checked) => setAutomatic(checked === true)} /><Label htmlFor={automaticId}>Automatically attach here</Label></div>
                <div className="flex justify-end"><Button type="button" disabled={pending || !name.trim() || !labels.trim()} onClick={() => startTransition(async () => {
                  const result = await createWorkflowPolicy({ scope, name, description, signoff, labels: labels.split(/\r?\n/).map((s) => s.trim()).filter(Boolean), automatic });
                  toastResult(result); if (result.ok) { setName(""); setLabels(""); setDescription(""); setSignoff("signed"); setAutomatic(true); setOpen(false); }
                })}>{pending ? "Saving…" : "Create policy"}</Button></div>
              </div>
            </details>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
export function TaskPolicyControls({ taskId, policies, applied }: { taskId: string; policies: Option[]; applied: string[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();
  const available = policies.filter((p) => !applied.includes(p.id));
  const id = useId();
  return <section data-task-policy-controls className="grid min-w-0 gap-3">
    <p className="text-xs text-muted-foreground">Add required steps from reusable policies. Existing requirements stay in place.</p>
    {!available.length ? <p className="text-sm text-muted-foreground">{policies.length ? "All available policies are already applied." : "No reusable policies available."}</p> : null}
    {available.length ? <div className="grid gap-1.5">{available.map((p) => <div key={p.id} className="flex min-w-0 items-center gap-2 rounded-md border px-3 py-2"><Checkbox id={id + p.id} data-policy-choice={p.id} checked={selected.includes(p.id)} disabled={pending} onCheckedChange={(checked) => setSelected((old) => checked === true ? [...old, p.id] : old.filter((value) => value !== p.id))} /><Label className="min-w-0 break-words" htmlFor={id + p.id}>{p.name}</Label></div>)}</div> : null}
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => startTransition(async () => { toastResult(await applyWorkflowPolicies({ taskId, policyIds: [] })); })}><RefreshCw aria-hidden />Synchronize inherited policies</Button>
      {available.length ? <Button type="button" size="sm" disabled={pending || !selected.some((value) => available.some((p) => p.id === value))} onClick={() => startTransition(async () => { const result = await applyWorkflowPolicies({ taskId, policyIds: selected.filter((value) => available.some((p) => p.id === value)) }); toastResult(result); if (result.ok) setSelected([]); })}>Apply selected policies</Button> : null}
    </div>
  </section>;
}

export function PolicySignoffField({ value, onChange }: { value: PolicySignoff; onChange: (value: PolicySignoff) => void }) {
  const id = useId();
  return <div className="grid gap-1.5">
    <Label htmlFor={id}>Required verification</Label>
    <Select value={value} onValueChange={(next) => onChange(next as PolicySignoff)}>
      <SelectTrigger id={id} data-policy-signoff className="w-full min-w-0"><SelectValue /></SelectTrigger>
      <SelectContent position="popper"><SelectItem value="checked">Check only</SelectItem><SelectItem value="signed">Check and sign</SelectItem><SelectItem value="independent">Independent teammate sign-off</SelectItem></SelectContent>
    </Select>
    <p className="text-xs text-muted-foreground">Independent sign-off requires a different authorized teammate. This controls policy steps, not task approval.</p>
  </div>;
}
