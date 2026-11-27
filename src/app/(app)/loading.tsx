import { Card } from "@/components/ui/Card";
import { Skeleton, SkeletonRows } from "@/components/ui/Skeleton";

/**
 * Instant navigation shell for every (app) route. Next prefetches this
 * boundary, so clicking a nav item paints immediately while the real page
 * streams into the shared — and still interactive — AppShell.
 */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-live="polite">
      <span className="sr-only">Loading page…</span>

      <div className="flex flex-col gap-3">
        <Skeleton className="h-3.5 w-36" />
        <Skeleton className="h-8 w-72 max-w-full" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Card key={i} bodyClassName="flex flex-col gap-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-9 w-20" />
            <Skeleton className="h-3 w-32 max-w-full" />
          </Card>
        ))}
      </div>

      <Card className="min-h-72" bodyClassName="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-9 w-28" />
        </div>
        <SkeletonRows rows={6} />
      </Card>
    </div>
  );
}
