import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return <div className="flex h-dvh gap-4 p-4" aria-label="Loading chat" aria-busy>
    <Skeleton className="w-full md:w-80" /><Skeleton className="hidden flex-1 md:block" />
  </div>;
}
