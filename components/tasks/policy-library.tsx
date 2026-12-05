"use client";

import { useState, useTransition } from "react";
import { updateWorkflowPolicy } from "@/actions/workflow-policies";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toastResult } from "@/lib/toast-result";
import { WorkflowPolicyControls } from "./workflow-policy-controls";

type Scope = { kind: "workspace" | "project" | "goal"; id: string; label: string; manageable: boolean };
type Policy = { id: string; name: string; ownerKind: Scope["kind"]; ownerId: string; labels: string[]; editable: boolean };
type Attachment = { policyId: string; scopeKind: Scope["kind"] | "task"; scopeId: string };
const scopeKey = (scope: Pick<Scope, "kind" | "id">) => scope.kind + ":" + scope.id;

function PolicyEditor({ policy }: { policy: Policy }) {
  const [name, setName] = useState(policy.name);
  const [labels, setLabels] = useState(policy.labels.join("\n"));
  const [pending, startTransition] = useTransition();
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-sm font-medium">Edit reusable definition</summary>
      <div className="mt-3 grid gap-3">
        <label className="grid gap-1 text-sm">Policy name<Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></label>
        <label className="grid gap-1 text-sm">Required steps (one per line)<Textarea rows={5} value={labels} onChange={(e) => setLabels(e.target.value)} maxLength={4000} /></label>
        <p className="text-xs text-muted-foreground">Changes apply the next time this policy is applied. Existing task checklists and signatures stay unchanged.</p>
        <Button type="button" disabled={pending || !name.trim() || !labels.trim()} onClick={() => startTransition(async () => {
          toastResult(await updateWorkflowPolicy({ policyId: policy.id, name, labels: labels.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) }));
        })}>Save definition</Button>
      </div>
    </details>
  );
}

export function PolicyLibrary({ scopes, policies, attachments }: { scopes: Scope[]; policies: Policy[]; attachments: Attachment[] }) {
  const available = scopes.filter((s) => s.manageable);
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const scope = available.find((s) => scopeKey(s) === selected) ?? available[0];
  const filtered = policies.filter((p) => (p.name + " " + p.labels.join(" ")).toLowerCase().includes(query.trim().toLowerCase()));
  const labelOf = (kind: string, id: string) => scopes.find((s) => s.kind === kind && s.id === id)?.label ?? kind;
  return (
    <div className="grid min-w-0 gap-6">
      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">Create or attach a policy</h2>
        {scope ? <>
          <label className="grid gap-1 text-sm">Project, goal or workspace<select className="min-w-0 rounded-md border bg-background p-2" value={scopeKey(scope)} onChange={(e) => setSelected(e.target.value)}>
            {available.map((s) => <option key={scopeKey(s)} value={scopeKey(s)}>{s.label}</option>)}
          </select></label>
          <WorkflowPolicyControls key={scopeKey(scope)} scope={{ kind: scope.kind, id: scope.id }} policies={policies} attached={attachments.filter((a) => a.scopeKind === scope.kind && a.scopeId === scope.id).map((a) => a.policyId)} />
        </> : <p className="text-sm text-muted-foreground">Create an active project or goal before configuring a policy.</p>}
      </section>
      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">Policy library ({policies.length})</h2>
        <Input aria-label="Search policies" placeholder="Search policies or required steps" value={query} onChange={(e) => setQuery(e.target.value)} />
        {filtered.length === 0 ? <p className="rounded-lg border p-4 text-sm text-muted-foreground">{policies.length ? "No matching policies." : "No reusable policies yet. Create your first policy above."}</p> : null}
        {filtered.map((policy) => {
          const automatic = attachments.filter((a) => a.policyId === policy.id && a.scopeKind !== "task");
          const manualCount = attachments.filter((a) => a.policyId === policy.id && a.scopeKind === "task").length;
          return <article key={policy.id} className="grid min-w-0 gap-3 rounded-lg border bg-card p-4">
            <div>
              <h3 className="break-words font-semibold">{policy.name}</h3>
              <p className="text-xs text-muted-foreground">Owned by {labelOf(policy.ownerKind, policy.ownerId)}</p>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-sm">{policy.labels.map((label, i) => <li key={i} className="break-words">{label}</li>)}</ol>
            <div className="grid gap-1 text-sm">
              <p className="font-medium">Automatic application</p>
              {automatic.length ? automatic.map((a) => <p key={a.scopeKind + ":" + a.scopeId} className="text-muted-foreground">{labelOf(a.scopeKind, a.scopeId)}</p>) : <p className="text-muted-foreground">Not attached automatically.</p>}
              <p className="text-muted-foreground">{manualCount} direct task {manualCount === 1 ? "attachment" : "attachments"} · Available for manual application</p>
            </div>
            {policy.editable ? <PolicyEditor key={JSON.stringify([policy.name, policy.labels])} policy={policy} /> : null}
          </article>;
        })}
      </section>
    </div>
  );
}
