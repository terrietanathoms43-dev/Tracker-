"use client";

import { useState, useTransition } from "react";
import { ArrowDown, ChevronDown, ClipboardList, Plus, Search, X } from "lucide-react";
import { createWorkflowPolicy, updateWorkflowPolicy, setWorkflowPolicyRetired } from "@/actions/workflow-policies";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { toastResult } from "@/lib/toast-result";

type Scope = { kind: "workspace" | "project" | "goal"; id: string; label: string; manageable: boolean };
type Policy = { id: string; name: string; ownerKind: Scope["kind"]; ownerId: string; labels: string[]; description: string; retired: boolean; editable: boolean };
type Attachment = { policyId: string; scopeKind: Scope["kind"] | "task"; scopeId: string };

function PolicyForm({ policy, close }: { policy?: Policy; close: () => void }) {
  const [name, setName] = useState(policy?.name ?? "");
  const [description, setDescription] = useState(policy?.description ?? "");
  const [steps, setSteps] = useState(() => (policy?.labels.length ? policy.labels : [""]).map((label, id) => ({ id, label })));
  const [nextId, setNextId] = useState(steps.length);
  const [pending, startTransition] = useTransition();
  const valid = name.trim() && steps.every((step) => step.label.trim());
  return <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); if (!valid || pending) return; startTransition(async () => { const definition = { name, description, labels: steps.map((step) => step.label.trim()) }; const result = policy ? await updateWorkflowPolicy({ policyId: policy.id, ...definition }) : await createWorkflowPolicy(definition); toastResult(result); if (result.ok) close(); }); }}>
    <label className="grid gap-1.5 text-sm font-medium">Policy name<Input data-policy-name value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required placeholder="e.g. Deployment Policy" disabled={pending} /></label>
    <label className="grid gap-1.5 text-sm font-medium">Description (optional)<Textarea data-policy-description value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} rows={2} placeholder="Describe the purpose of this policy" disabled={pending} /></label>
    <div className="grid gap-2 border-t pt-4"><div className="flex items-center justify-between"><p className="text-sm font-semibold">Required steps</p><Button type="button" variant="outline" size="icon-sm" aria-label="Add step" title="Add step" disabled={pending || steps.length >= 20} onClick={() => { setSteps((old) => [...old, { id: nextId, label: "" }]); setNextId((n) => n + 1); }}><Plus aria-hidden /></Button></div>
      {steps.map((step, index) => <div key={step.id} className="flex items-center gap-2"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold">{index + 1}</span><Input className="min-w-0 flex-1" data-policy-steps aria-label={"Requirement " + (index + 1)} value={step.label} maxLength={200} required placeholder="Enter requirement" disabled={pending} onChange={(e) => setSteps((old) => old.map((s) => s.id === step.id ? { ...s, label: e.target.value } : s))} /><Button type="button" variant="ghost" size="icon-sm" aria-label={"Remove step " + (index + 1)} disabled={pending || steps.length === 1} onClick={() => setSteps((old) => old.filter((s) => s.id !== step.id))}><X aria-hidden /></Button></div>)}
      <p className="text-xs text-muted-foreground">Every required step must be checked and signed. {policy ? "Existing task snapshots are preserved." : "Attach this policy from a workspace, project or goal after creating it."}</p>
    </div>
    <div className="flex justify-end gap-2 border-t pt-3"><Button type="button" variant="ghost" disabled={pending} onClick={close}>Cancel</Button><Button type="submit" disabled={pending || !valid}>{pending ? "Saving…" : policy ? "Save definition" : "Create policy"}</Button></div>
  </form>;
}
export function PolicyLibrary({ scopes, policies, attachments }: { scopes: Scope[]; policies: Policy[]; attachments: Attachment[] }) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [showRetired, setShowRetired] = useState(false);
  const [retireId, setRetireId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const filtered = policies.filter((p) => (showRetired || !p.retired) && (p.name + " " + p.description + " " + p.labels.join(" ")).toLowerCase().includes(query.trim().toLowerCase()));
  const labelOf = (kind: string, id: string) => scopes.find((s) => s.kind === kind && s.id === id)?.label ?? kind;
  return <section className="min-w-0 rounded-lg border bg-card p-3 sm:p-4">
    <Tabs defaultValue="library" className="min-w-0 gap-4">
      <TabsList variant="line" aria-label="Policy views" className="w-full justify-start border-b"><TabsTrigger value="library" className="flex-none text-sm">Library</TabsTrigger><TabsTrigger value="inheritance" className="flex-none text-sm">Inheritance</TabsTrigger></TabsList>
      <TabsContent value="library" className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex min-w-0 items-center gap-2"><h2 className="text-base font-semibold sm:text-lg">Policy library</h2><Badge variant="secondary" className="min-w-6 tabular-nums" aria-label={`${filtered.length} matching policies`}>{filtered.length}</Badge></div>
      <Dialog open={createOpen} onOpenChange={setCreateOpen}><DialogTrigger asChild><Button size="sm" data-policy-create-trigger><Plus aria-hidden />Create policy</Button></DialogTrigger><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"><DialogHeader><DialogTitle>Create policy</DialogTitle><DialogDescription>Define reusable required steps. Attach the policy from the appropriate scope later.</DialogDescription></DialogHeader><div data-policy-create><PolicyForm close={() => setCreateOpen(false)} /></div></DialogContent></Dialog>
    </div>
    <div className="grid gap-2 sm:flex sm:items-center sm:gap-3"><div className="relative w-full min-w-0 sm:flex-1"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" aria-hidden /><Input className="pl-9" aria-label="Search policies" placeholder="Search policies..." value={query} onChange={(e) => setQuery(e.target.value)} /></div><div className="flex shrink-0 items-center gap-2"><Checkbox id="show-retired-policies" data-show-retired checked={showRetired} onCheckedChange={(checked) => setShowRetired(checked === true)} /><Label htmlFor="show-retired-policies">Show retired policies</Label></div></div>
    {!filtered.length ? <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{policies.length ? "No matching policies." : "No reusable policies yet. Create your first policy."}</p> : null}
    {filtered.length ? <div className="grid min-w-0 gap-3 lg:grid-cols-3 lg:items-start">
    {filtered.map((policy) => {
      const automatic = attachments.filter((a) => a.policyId === policy.id && a.scopeKind !== "task");
      return <article data-policy-definition={policy.id} key={policy.id} className="grid min-w-0 gap-2 rounded-lg border bg-card p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2"><ClipboardList className="size-4 shrink-0 text-muted-foreground" aria-hidden /><h3 className="min-w-0 break-words font-semibold">{policy.name}</h3><Badge variant="secondary">{policy.retired ? "Retired" : "Active"}</Badge></div>
        {policy.description ? <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{policy.description}</p> : null}
        <details className="group"><summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">{policy.labels.length} required {policy.labels.length === 1 ? "step" : "steps"}<ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" aria-hidden /></summary><ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">{policy.labels.map((label, i) => <li key={i} className="break-words">{label}</li>)}</ol></details>
        <div className="text-xs text-muted-foreground lg:break-words">{automatic.length ? "Attached to: " + automatic.map((a) => labelOf(a.scopeKind, a.scopeId)).join(", ") : "Not attached to a scope"}</div>
        {policy.editable ? <div className="flex flex-wrap justify-end gap-2">
          {!policy.retired ? <Dialog open={editing === policy.id} onOpenChange={(open) => setEditing(open ? policy.id : null)}><DialogTrigger asChild><Button variant="outline" size="sm" data-policy-edit-trigger aria-label="Edit policy">Edit</Button></DialogTrigger><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"><DialogHeader><DialogTitle>Edit policy</DialogTitle><DialogDescription>Changes affect future applications, not historical task snapshots.</DialogDescription></DialogHeader><div data-policy-edit><PolicyForm policy={policy} close={() => setEditing(null)} /></div></DialogContent></Dialog> : null}
          <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => { if (!policy.retired) { setRetireId(policy.id); return; } startTransition(async () => { toastResult(await setWorkflowPolicyRetired({ policyId: policy.id, retired: false })); }); }} aria-label={policy.retired ? "Restore policy" : "Retire policy"}>{policy.retired ? "Restore" : "Retire"}</Button>
        </div> : null}
        {!policy.retired && policy.editable && retireId === policy.id ? <div className="grid gap-2 rounded-md border p-3"><p className="text-sm text-muted-foreground">Retiring removes automatic attachments. Existing task requirements remain.</p><div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setRetireId(null)}>Cancel</Button><Button type="button" variant="destructive" size="sm" disabled={pending} onClick={() => startTransition(async () => { const result = await setWorkflowPolicyRetired({ policyId: policy.id, retired: true }); toastResult(result); if (result.ok) setRetireId(null); })}>Confirm retirement</Button></div></div> : null}
      </article>;
    })}
    </div> : null}
      </TabsContent>
      <TabsContent value="inheritance" className="grid min-w-0 gap-3">
        <h2 className="text-base font-semibold">Policy inheritance</h2>
        <p className="text-sm text-muted-foreground">Policies attached to a workspace, project or goal apply to relevant existing open and future tasks. A task can inherit from multiple levels; the same policy is applied only once.</p>
        <div className="mx-auto grid w-full max-w-sm gap-2" aria-label="Illustration of policy inheritance">
          {["Workspace", "Project (if assigned)", "Goal (if assigned)", "Task checklist"].map((level, index) => <div key={level} className="grid justify-items-center gap-2">{index > 0 ? <ArrowDown className="size-4 text-muted-foreground" aria-hidden /> : null}<div className="w-full rounded-md bg-muted/50 px-3 py-2 text-center text-sm font-medium">{level}</div></div>)}
        </div>
        <p className="text-xs text-muted-foreground">This diagram explains inheritance; it is not navigation. Manage attachments from the relevant workspace, project or goal. Existing task snapshots are preserved when a policy is edited or retired.</p>
      </TabsContent>
    </Tabs>
  </section>;
}
