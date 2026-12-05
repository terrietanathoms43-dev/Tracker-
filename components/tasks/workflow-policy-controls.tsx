"use client";

import { useState, useTransition } from "react";
import { createWorkflowPolicy, attachWorkflowPolicy, applyWorkflowPolicies, detachWorkflowPolicy } from "@/actions/workflow-policies";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { PolicySignoff } from "@/lib/tasks/workflow-policies";
import { toastResult } from "@/lib/toast-result";

type Option = { id: string; name: string };
type Scope = { kind: "workspace" | "project" | "goal"; id: string };

export function WorkflowPolicyControls({ scope, policies, attached }: { scope: Scope; policies: Option[]; attached: string[] }) {
  const [name, setName] = useState("");
  const [labels, setLabels] = useState("");
  const [description, setDescription] = useState("");
  const [signoff, setSignoff] = useState<PolicySignoff>("signed");
  const [automatic, setAutomatic] = useState(true);
  const [selected, setSelected] = useState("");
  const [pending, startTransition] = useTransition();
  return <section data-policy-scope-controls className="grid min-w-0 gap-3 rounded-lg border bg-card p-4">
    <h3 className="font-semibold">Workflow policies</h3>
    <p className="text-sm text-muted-foreground">Automatic attachments apply to current open and future tasks here. Completed task history stays unchanged.</p>
    {policies.filter((p) => attached.includes(p.id)).map((p) => <div key={p.id} className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm">{p.name} · automatic</span><Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => startTransition(async () => { if (window.confirm("Stop automatic application here? Existing task requirements will stay.")) toastResult(await detachWorkflowPolicy({ scope, policyId: p.id })); })}>Detach</Button></div>)}
    <details data-policy-create><summary className="cursor-pointer text-sm font-medium">Create reusable policy</summary>
      <div className="mt-3 grid gap-2">
        <label className="text-sm">Policy name<Input data-policy-name value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></label>
        <label className="text-sm">Description (optional)<Textarea data-policy-description value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={1000} /></label>
        <PolicySignoffField value={signoff} onChange={setSignoff} />
        <label className="text-sm">Required steps (one per line)<Textarea data-policy-steps value={labels} onChange={(e) => setLabels(e.target.value)} rows={4} maxLength={4000} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={automatic} onChange={(e) => setAutomatic(e.target.checked)} />Automatically attach here</label>
        <Button type="button" disabled={pending || !name.trim() || !labels.trim()} onClick={() => startTransition(async () => {
          const result = await createWorkflowPolicy({ scope, name, description, signoff, labels: labels.split(/\r?\n/).map((s) => s.trim()).filter(Boolean), automatic });
          toastResult(result); if (result.ok) { setName(""); setLabels(""); setDescription(""); setSignoff("signed"); }
        })}>Create policy</Button>
      </div>
    </details>
    <label className="grid gap-1 text-sm">Attach existing policy<select className="min-w-0 rounded-md border bg-background p-2" value={selected} onChange={(e) => setSelected(e.target.value)}>
      <option value="">Select policy</option>{policies.filter((p) => !attached.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    <Button type="button" variant="outline" disabled={pending || !selected} onClick={() => startTransition(async () => { const result = await attachWorkflowPolicy({ scope, policyId: selected }); toastResult(result); if (result.ok) setSelected(""); })}>Attach automatically</Button>
  </section>;
}
export function TaskPolicyControls({ taskId, policies, applied }: { taskId: string; policies: Option[]; applied: string[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();
  const available = policies.filter((p) => !applied.includes(p.id));
  return <section data-task-policy-controls className="grid min-w-0 gap-2">
    <p className="text-xs text-muted-foreground">Select reusable policies to add their required steps. Existing requirements remain in place.</p>
    {!available.length ? <p className="text-sm text-muted-foreground">All available policies are already applied.</p> : null}
    {available.map((p) => <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" data-policy-choice={p.id} checked={selected.includes(p.id)} onChange={(e) => setSelected((old) => e.target.checked ? [...old, p.id] : old.filter((id) => id !== p.id))} />{p.name}</label>)}
    {available.length ? <Button type="button" variant="outline" disabled={pending || !selected.some((id) => available.some((p) => p.id === id))} onClick={() => startTransition(async () => { const result = await applyWorkflowPolicies({ taskId, policyIds: selected.filter((id) => available.some((p) => p.id === id)) }); toastResult(result); if (result.ok) setSelected([]); })}>Apply selected policies</Button> : null}
    <Button type="button" variant="outline" disabled={pending} onClick={() => startTransition(async () => { toastResult(await applyWorkflowPolicies({ taskId, policyIds: [] })); })}>Synchronize inherited policies</Button>
  </section>;
}

export function PolicySignoffField({ value, onChange }: { value: PolicySignoff; onChange: (value: PolicySignoff) => void }) {
  return <label className="grid gap-1 text-sm">Required verification<select data-policy-signoff className="min-w-0 rounded-md border bg-background p-2" value={value} onChange={(e) => onChange(e.target.value as PolicySignoff)}>
    <option value="checked">Check only</option><option value="signed">Check and sign</option><option value="independent">Check and sign by a different authorized teammate</option>
  </select><span className="text-xs text-muted-foreground">This controls policy steps, not the existing task approval workflow.</span></label>;
}
