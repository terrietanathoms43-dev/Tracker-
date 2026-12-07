"use client";

import { useState, useTransition, useId } from "react";
import { ClipboardList, Plus, Search, RefreshCw } from "lucide-react";
import { attachWorkflowPolicy, applyWorkflowPolicies, detachWorkflowPolicy } from "@/actions/workflow-policies";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toastResult } from "@/lib/toast-result";

type Option = { id: string; name: string; stepCount?: number };
type Scope = { kind: "workspace" | "project" | "goal"; id: string };

export function WorkflowPolicyControls({ scope, policies, attached }: { scope: Scope; policies: Option[]; attached: string[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [detachId, setDetachId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const id = useId();
  const active = policies.filter((p) => attached.includes(p.id));
  const available = policies.filter((p) => !attached.includes(p.id));
  const filtered = available.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()));
  const chosen = selected.filter((value) => available.some((p) => p.id === value));
  return (
    <section data-policy-scope-controls className="mb-3 grid min-w-0 gap-2 border-b pb-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm"><ClipboardList className="size-4 text-muted-foreground" aria-hidden /><span className="font-medium">Policies</span><Badge variant="secondary">{active.length}</Badge></div>
        <Dialog open={open} onOpenChange={(next) => { if (!pending) { setOpen(next); if (!next) { setSelected([]); setQuery(""); } } }}>
          <DialogTrigger asChild><Button type="button" variant="outline" size="sm" data-policy-manage><Plus aria-hidden />Attach policy</Button></DialogTrigger>
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader><DialogTitle>Attach policies</DialogTitle><DialogDescription>Selected policies automatically apply to existing open and future tasks in this {scope.kind}.</DialogDescription></DialogHeader>
            <div className="relative"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" aria-hidden /><Input className="pl-9" aria-label="Search policies" placeholder="Search policies..." value={query} onChange={(e) => setQuery(e.target.value)} /></div>
            <div className="grid gap-2">
              {filtered.map((p) => <div key={p.id} className="flex min-w-0 items-center gap-3 rounded-md border px-3 py-2.5"><Checkbox id={id + p.id} data-policy-choice={p.id} checked={selected.includes(p.id)} disabled={pending} onCheckedChange={(checked) => setSelected((old) => checked === true ? [...old, p.id] : old.filter((value) => value !== p.id))} /><Label htmlFor={id + p.id} className="min-w-0 flex-1 cursor-pointer"><span className="grid gap-1"><span className="break-words">{p.name}</span>{p.stepCount !== undefined ? <span className="text-xs font-normal text-muted-foreground">{p.stepCount} required steps</span> : null}</span></Label></div>)}
              {!filtered.length ? <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">{available.length ? "No matching policies." : "No additional policies available. Create reusable policies in the Policies library."}</p> : null}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2"><span className="mr-auto text-xs text-muted-foreground">{chosen.length} selected</span><Button type="button" variant="ghost" disabled={pending} onClick={() => { setOpen(false); setSelected([]); setQuery(""); }}>Cancel</Button><Button type="button" disabled={pending || !chosen.length} onClick={() => startTransition(async () => { const failed: string[] = []; for (const policyId of chosen) { const result = await attachWorkflowPolicy({ scope, policyId }); toastResult(result); if (!result.ok) failed.push(policyId); } setSelected(failed); if (!failed.length) { setOpen(false); setQuery(""); } })}>{pending ? "Attaching…" : chosen.length > 1 ? "Attach policies" : "Attach policy"}</Button></div>
          </DialogContent>
        </Dialog>
      </div>
      {active.map((p) => <div key={p.id} className="grid gap-1 rounded-md border px-3 py-1.5"><div className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words text-sm">{p.name}</span><Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setDetachId(p.id)}>Detach</Button></div>{detachId === p.id ? <div className="grid gap-2"><p className="text-xs text-muted-foreground">Stop automatic application? Existing task requirements remain.</p><div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="ghost" size="sm" onClick={() => setDetachId(null)} disabled={pending}>Cancel</Button><Button type="button" variant="destructive" size="sm" disabled={pending} onClick={() => startTransition(async () => { const result = await detachWorkflowPolicy({ scope, policyId: p.id }); toastResult(result); if (result.ok) setDetachId(null); })}>Confirm detach</Button></div></div> : null}</div>)}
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

