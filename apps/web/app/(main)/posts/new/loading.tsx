import { SkeletonField, SkeletonTitle } from '@/components/ui/skeleton-blocks';

const SHIMMER = 'skeleton-shimmer';

const FIELD_COUNT = 4;

export default function NewPostLoading(): React.JSX.Element {
  return (
    <div data-route-loading="new-post" aria-busy="true" aria-live="polite" className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <div className="space-y-3">
        <div className={`${SHIMMER} h-8 w-24 rounded-lg`} />
        <SkeletonTitle />
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-5">
          <div className={`${SHIMMER} aspect-video w-full rounded-2xl`} />
          {Array.from({ length: FIELD_COUNT }, (_, index) => (
            <div key={`field-${index}`} className="space-y-2">
              <div className={`${SHIMMER} h-3.5 w-28 rounded`} />
              <SkeletonField wide />
            </div>
          ))}
        </div>
        <aside className="rounded-2xl border border-line bg-card p-5">
          <div className={`${SHIMMER} h-5 w-32 rounded`} />
          <div className="mt-4 space-y-3">
            {Array.from({ length: 3 }, (_, index) => (
              <div key={`summary-${index}`} className={`${SHIMMER} h-12 rounded-xl`} />
            ))}
          </div>
          <div className={`${SHIMMER} mt-5 h-11 w-full rounded-xl`} />
        </aside>
      </div>
    </div>
  );
}
