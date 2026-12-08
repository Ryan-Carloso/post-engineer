import { SkeletonTitle } from '@/components/ui/skeleton-blocks';

const SHIMMER = 'skeleton-shimmer';

export function PersonasPageSkeleton(): React.JSX.Element {
  return (
    <div data-route-loading="personas" aria-busy="true" aria-live="polite" className="space-y-8">
      <SkeletonTitle icon />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((item) => (
          <div key={item} className="flex min-h-30 items-center gap-4 rounded-2xl border border-line bg-card p-4 shadow-sm">
            <div className={`${SHIMMER} size-14 shrink-0 rounded-full`} />
            <div className="min-w-0 flex-1 space-y-3">
              <div className={`${SHIMMER} h-4 w-32 rounded`} />
              <div className={`${SHIMMER} h-6 w-24 rounded-full`} />
              <div className={`${SHIMMER} h-5 w-36 rounded-full`} />
            </div>
          </div>
        ))}
        <div className="flex min-h-30 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line bg-card/60">
          <div className={`${SHIMMER} size-10 rounded-full`} />
          <div className={`${SHIMMER} h-4 w-32 rounded`} />
        </div>
      </div>
    </div>
  );
}
