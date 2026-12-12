import { BackLink } from "@/components/back-link";
import { safeListReturn } from "@/lib/tasks/list-model";

/** Numbered pages replace history, so Back returns to the original list. */
export function TaskListReturn({ href }: { href: string }) {
  return <BackLink href={safeListReturn(href)} label="Back to previous view" className="mb-4" />;
}
