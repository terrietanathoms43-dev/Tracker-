import type { PolicySource, PolicySignoff } from "./workflow-policies";

export type TaskPolicyItem = {
  id: string;
  label: string;
  checkedAt: string | null;
  checkedBy: string | null;
  /** Present on reusable-policy snapshots; older task-specific checks remain compatible. */
  policyId?: string;
  policyName?: string;
  policyTemplateId?: string;
  policySources?: PolicySource[];
  policySignoff?: PolicySignoff;
  generatedSubtaskId?: string;
  signedAt?: string | null;
  signedBy?: string | null;
};

export const MAX_POLICY_ITEMS = 20;
export const MAX_POLICY_LABEL = 200;

export function createPolicyChecklist(labels: string[]): TaskPolicyItem[] {
  return labels.map((label) => ({ id: crypto.randomUUID(), label, checkedAt: null, checkedBy: null }));
}

export function requiresPolicySignature(item: TaskPolicyItem): boolean {
  return Boolean(item.policyId) && item.policySignoff !== "checked";
}

export function policyItemComplete(item: TaskPolicyItem): boolean {
  if (!item.checkedAt || !item.checkedBy) return false;
  if (!requiresPolicySignature(item)) return true;
  if (!item.signedAt || !item.signedBy) return false;
  return item.policySignoff !== "independent" || item.signedBy !== item.checkedBy;
}

export function incompletePolicyCount(items: readonly TaskPolicyItem[] = []): number {
  return items.filter((item) => !policyItemComplete(item)).length;
}

export function policiesAreComplete(items: readonly TaskPolicyItem[] = []): boolean {
  return incompletePolicyCount(items) === 0;
}

export function incompletePoliciesMessage(count: number): string {
  return `Complete the ${count} remaining policy ${count === 1 ? "check" : "checks"} before sending this task for approval.`;
}

export function resetPolicyChecklist(items: readonly TaskPolicyItem[] = []): TaskPolicyItem[] {
  return items.map((item) => ({ ...item, checkedAt: null, checkedBy: null, ...(item.policyId !== undefined ? { signedAt: null, signedBy: null } : {}) }));
}
