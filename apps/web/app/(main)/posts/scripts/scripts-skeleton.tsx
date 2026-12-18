import { SkeletonParagraph, SkeletonTitle } from '@/components/ui/skeleton-blocks';

const SHIMMER = 'skeleton-shimmer';

const ROW_COUNT = 4;

export function ScriptsSkeleton(): React.JSX.Element {
  return (
    <div data-route-loading="posts-scripts" aria-busy="true" aria-live="polite" className="mx-auto max-w-3xl space-y-6 pb-24 md:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <SkeletonTitle />
        <div className={`${SHIMMER} h-10 w-32 rounded-lg`} />
      </div>
      <div className="space-y-3">
        {Array.from({ length: ROW_COUNT }, (_, index) => (
          <div key={`script-${index}`} className="rounded-2xl border border-line bg-card p-4">
            <SkeletonParagraph lines={2} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ScriptsListSkeleton({ label }: { label: string }): React.JSX.Element {
  return (
    <div aria-busy="true" aria-label={label} data-testid="scripts-loading" className="space-y-3">
      <div className="skeleton-shimmer h-48 w-full rounded-2xl" />
      <div className="skeleton-shimmer h-48 w-full rounded-2xl" />
    </div>
  );
}
