import { SkeletonParagraph, SkeletonTitle } from '@/components/ui/skeleton-blocks';

const SHIMMER = 'skeleton-shimmer';

export function ReviewSkeleton(): React.JSX.Element {
  return (
    <div data-route-loading="posts-review" aria-busy="true" aria-live="polite" className="mx-auto max-w-6xl space-y-6 pb-24 md:pb-0">
      <SkeletonTitle />
      <div className="rounded-2xl border border-line bg-card p-5">
        <div className={`${SHIMMER} aspect-video w-full rounded-xl`} />
        <div className="mt-5 space-y-4">
          <div className={`${SHIMMER} h-6 w-2/3 max-w-sm rounded`} />
          <SkeletonParagraph lines={2} />
          <div className="flex flex-wrap gap-3">
            <div className={`${SHIMMER} h-11 w-36 rounded-xl`} />
            <div className={`${SHIMMER} h-11 w-36 rounded-xl`} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function GateSkeleton(): React.JSX.Element {
  return (
    <div aria-busy="true" data-testid="gate-loading" className="space-y-2">
      <div className="skeleton-shimmer h-28 w-full rounded-2xl" />
      <div className="skeleton-shimmer h-28 w-full rounded-2xl" />
    </div>
  );
}

export function ReviewDeckSkeleton(): React.JSX.Element {
  return (
    <div aria-busy="true" data-testid="review-loading" className="mx-auto w-full max-w-lg space-y-3">
      <div className="skeleton-shimmer h-4 w-24 rounded" />
      <div className="skeleton-shimmer aspect-4/5 w-full rounded-2xl" />
      <div className="skeleton-shimmer h-10 w-full rounded-xl" />
    </div>
  );
}
