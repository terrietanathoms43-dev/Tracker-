"use client";

import { useState, useTransition } from "react";
import { updateWorkflowPolicy, setWorkflowPolicyRetired } from "@/actions/workflow-policies";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toastResult } from "@/lib/toast-result";
import type { PolicySignoff } from "@/lib/tasks/workflow-policies";
import { WorkflowPolicyControls, PolicySignoffField } from "./workflow-policy-controls";

type Scope = { kind: "workspace" | "project" | "goal"; id: string; label: string; manageable: boolean };
type Policy = { id: string; name: string; ownerKind: Scope["kind"]; ownerId: string; labels: string[]; description: string; signoff: PolicySignoff; retired: boolean; editable: boolean };
type Attachment = { policyId: string; scopeKind: Scope["kind"] | "task"; scopeId: string };
const scopeKey = (scope: Pick<Scope, "kind" | "id">) => scope.kind + ":" + scope.id;

function PolicyEditor({ policy }: { policy: Policy }) {
  const [name, setName] = useState(policy.name);
  const [labels, setLabels] = useState(policy.labels.join("\n"));
  const [description, setDescription] = useState(policy.description);
  const [signoff, setSignoff] = useState(policy.signoff);
  const [pending, startTransition] = useTransition();
  return (
    <details data-policy-edit className="mt-2">
      <summary className="cursor-pointer text-sm font-medium">Edit reusable definition</summary>
      <div className="mt-3 grid gap-3">
        <label className="grid gap-1 text-sm">Policy name<Input data-policy-name value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></label>
        <label className="grid gap-1 text-sm">Description<Textarea data-policy-description value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} rows={2} /></label>
        <PolicySignoffField value={signoff} onChange={setSignoff} />
        <label className="grid gap-1 text-sm">Required steps (one per line)<Textarea data-policy-steps rows={5} value={labels} onChange={(e) => setLabels(e.target.value)} maxLength={4000} /></label>
        <p className="text-xs text-muted-foreground">Changes apply the next time this policy is applied. Existing task checklists and signatures stay unchanged.</p>
        <Button type="button" disabled={pending || !name.trim() || !labels.trim()} onClick={() => startTransition(async () => {
          toastResult(await updateWorkflowPolicy({ policyId: policy.id, name, description, signoff, labels: labels.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) }));
        })}>Save definition</Button>
      </div>
    </details>
  );
}

export function PolicyLibrary({ scopes, policies, attachments }: { scopes: Scope[]; policies: Policy[]; attachments: Attachment[] }) {
  const available = scopes.filter((s) => s.manageable);
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [showRetired, setShowRetired] = useState(false);
  const [pending, startTransition] = useTransition();
  const scope = available.find((s) => scopeKey(s) === selected) ?? available[0];
  const filtered = policies.filter((p) => (showRetired || !p.retired) && (p.name + " " + p.description + " " + p.labels.join(" ")).toLowerCase().includes(query.trim().toLowerCase()));
  const labelOf = (kind: string, id: string) => scopes.find((s) => s.kind === kind && s.id === id)?.label ?? kind;
  return (
    <div className="grid min-w-0 gap-6">
      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">Create or attach a policy</h2>
        {scope ? <>
          <label className="grid gap-1 text-sm">Project, goal or workspace<select className="min-w-0 rounded-md border bg-background p-2" value={scopeKey(scope)} onChange={(e) => setSelected(e.target.value)}>
            {available.map((s) => <option key={scopeKey(s)} value={scopeKey(s)}>{s.label}</option>)}
          </select></label>
          <WorkflowPolicyControls key={scopeKey(scope)} scope={{ kind: scope.kind, id: scope.id }} policies={policies.filter((p) => !p.retired)} attached={attachments.filter((a) => a.scopeKind === scope.kind && a.scopeId === scope.id).map((a) => a.policyId)} />
        </> : <p className="text-sm text-muted-foreground">Create an active project or goal before configuring a policy.</p>}
      </section>
      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">Policy library ({policies.length})</h2>
        <Input aria-label="Search policies" placeholder="Search policies or required steps" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input data-show-retired type="checkbox" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} />Show retired policies</label>
        {filtered.length === 0 ? <p className="rounded-lg border p-4 text-sm text-muted-foreground">{policies.length ? "No matching policies." : "No reusable policies yet. Create your first policy above."}</p> : null}
        {filtered.map((policy) => {
          const automatic = attachments.filter((a) => a.policyId === policy.id && a.scopeKind !== "task");
          const manualCount = attachments.filter((a) => a.policyId === policy.id && a.scopeKind === "task").length;
          return <article data-policy-definition={policy.id} key={policy.id} className="grid min-w-0 gap-3 rounded-lg border bg-card p-4">
            <div>
              <h3 className="break-words font-semibold">{policy.name}{policy.retired ? " (Retired)" : ""}</h3>
              {policy.description ? <p className="mt-1 whitespace-pre-wrap break-words text-sm">{policy.description}</p> : null}
              <p className="text-xs text-muted-foreground">Verification: {policy.signoff === "checked" ? "Check only" : policy.signoff === "independent" ? "Independent sign-off" : "Check and sign"}</p>
              <p className="text-xs text-muted-foreground">Owned by {labelOf(policy.ownerKind, policy.ownerId)}</p>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-sm">{policy.labels.map((label, i) => <li key={i} className="break-words">{label}</li>)}</ol>
            <div className="grid gap-1 text-sm">
              <p className="font-medium">Automatic application</p>
              {automatic.length ? automatic.map((a) => <p key={a.scopeKind + ":" + a.scopeId} className="text-muted-foreground">{labelOf(a.scopeKind, a.scopeId)}</p>) : <p className="text-muted-foreground">Not attached automatically.</p>}
              <p className="text-muted-foreground">{manualCount} direct task {manualCount === 1 ? "attachment" : "attachments"} · {policy.retired ? "Unavailable for new applications" : "Available for manual application"}</p>
            </div>
            {policy.editable && !policy.retired ? <PolicyEditor key={JSON.stringify([policy.name, policy.labels, policy.description, policy.signoff])} policy={policy} /> : null}
            {policy.editable ? <Button type="button" variant="outline" disabled={pending} onClick={() => { if (!policy.retired && !window.confirm("Retire this policy? Automatic attachments will be removed; existing task requirements remain.")) return; startTransition(async () => { toastResult(await setWorkflowPolicyRetired({ policyId: policy.id, retired: !policy.retired })); }); }}>{policy.retired ? "Restore policy" : "Retire policy"}</Button> : null}
          </article>;
        })}
      </section>
    </div>
  );
}
