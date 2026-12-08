import { SkeletonParagraph, SkeletonTitle } from '@/components/ui/skeleton-blocks';

const SHIMMER = 'skeleton-shimmer';

export default function ReviewLoading(): React.JSX.Element {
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
