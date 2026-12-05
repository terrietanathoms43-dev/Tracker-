import { asc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { goals, projects, workflowPolicyAttachments, workflowPolicies } from "@/db/schema";
import { PolicyLibrary } from "@/components/tasks/policy-library";
import { canManagePlanning, isAdmin } from "@/lib/permissions";
import { requireViewerContext } from "@/lib/viewer";

export const metadata: Metadata = { title: "Policies" };

export default async function PoliciesPage() {
  const { viewer } = await requireViewerContext();
  if (!canManagePlanning(viewer)) redirect("/home");
  const [policies, attachments, projectRows, goalRows] = await Promise.all([
    db.select().from(workflowPolicies).where(eq(workflowPolicies.orgId, viewer.orgId)).orderBy(asc(workflowPolicies.name)),
    db.select().from(workflowPolicyAttachments).where(eq(workflowPolicyAttachments.orgId, viewer.orgId)),
    db.select({ id: projects.id, name: projects.name, status: projects.status }).from(projects).where(eq(projects.orgId, viewer.orgId)).orderBy(asc(projects.name)),
    db.select({ id: goals.id, title: goals.title, projectId: goals.projectId, status: goals.status }).from(goals).where(eq(goals.orgId, viewer.orgId)).orderBy(asc(goals.title)),
  ]);
  const admin = isAdmin(viewer);
  const scopes = [
    { kind: "workspace" as const, id: viewer.orgId, label: "Workspace", manageable: admin },
    ...projectRows.map((p) => ({ kind: "project" as const, id: p.id, label: "Project: " + p.name, manageable: p.status === "active" })),
    ...goalRows.map((g) => ({ kind: "goal" as const, id: g.id, label: "Goal: " + (projectRows.find((p) => p.id === g.projectId)?.name ?? "") + " / " + g.title, manageable: g.status === "active" })),
  ];
  return (
    <div className="mx-auto grid w-full max-w-5xl gap-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Policies</h1>
        <p className="mt-1 text-sm text-muted-foreground">Create reusable sets of required steps and apply them automatically to projects or goals, or manually to individual tasks.</p>
      </header>
      <PolicyLibrary
        scopes={scopes}
        policies={policies.map((p) => ({ id: p.id, name: p.name, ownerKind: p.ownerKind, ownerId: p.ownerId, labels: p.templates.map((t) => t.label), description: p.description, signoff: p.signoff, retired: p.retiredAt !== null, editable: p.ownerKind !== "workspace" || admin }))}
        attachments={attachments.map((a) => ({ policyId: a.policyId, scopeKind: a.scopeKind, scopeId: a.scopeId }))}
      />
    </div>
  );
}
