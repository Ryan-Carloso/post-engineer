import { SkeletonChips, SkeletonParagraph } from '@/components/ui/skeleton-blocks';

const SHIMMER = 'skeleton-shimmer';

export default function PostDetailLoading(): React.JSX.Element {
  return (
    <div data-route-loading="post-detail" aria-busy="true" aria-live="polite" className="mx-auto w-full max-w-4xl space-y-6">
      <div className={`${SHIMMER} h-9 w-28 rounded-lg`} />
      <div className="space-y-3">
        <div className={`${SHIMMER} h-8 w-2/3 max-w-md rounded`} />
        <SkeletonChips count={3} />
      </div>
      <div className="overflow-hidden rounded-2xl border border-line bg-card">
        <div className={`${SHIMMER} aspect-video w-full`} />
        <div className="space-y-4 p-5">
          <div className={`${SHIMMER} h-5 w-40 rounded`} />
          <SkeletonParagraph lines={3} />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className={`${SHIMMER} h-40 rounded-2xl`} />
        <div className={`${SHIMMER} h-40 rounded-2xl`} />
      </div>
    </div>
  );
}
