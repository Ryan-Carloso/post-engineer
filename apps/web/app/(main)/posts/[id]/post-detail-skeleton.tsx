const SHIMMER = 'skeleton-shimmer';

export function PostDetailSkeleton(): React.JSX.Element {
  return (
    <div data-route-loading="post-detail" data-testid="detail-skeleton" aria-busy="true" aria-live="polite" className="mx-auto max-w-6xl">
      <div className="flex items-center gap-3">
        <div className={`${SHIMMER} size-12 rounded-full`} />
        <div>
          <div className={`${SHIMMER} h-6 w-48 rounded-lg`} />
          <div className={`${SHIMMER} mt-2 h-5 w-24 rounded-full`} />
        </div>
      </div>
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div>
          <div className={`${SHIMMER} aspect-video w-full rounded-2xl`} />
          <div className={`${SHIMMER} mt-6 h-8 w-3/4 rounded`} />
          <div className={`${SHIMMER} mt-4 h-4 w-full rounded`} />
          <div className={`${SHIMMER} mt-3 h-4 w-1/2 rounded`} />
          <div className={`${SHIMMER} mt-6 h-24 w-full rounded-2xl`} />
        </div>
        <div className="space-y-4">
          <div className={`${SHIMMER} h-32 rounded-2xl`} />
          <div className={`${SHIMMER} h-64 rounded-2xl`} />
          <div className={`${SHIMMER} h-40 rounded-2xl`} />
        </div>
      </div>
    </div>
  );
}
