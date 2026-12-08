import { SkeletonParagraph, SkeletonTitle } from '@/components/ui/skeleton-blocks';

const SHIMMER = 'skeleton-shimmer';

const ROW_COUNT = 3;

export default function AccountLoading(): React.JSX.Element {
  return (
    <div data-route-loading="account" aria-busy="true" aria-live="polite" className="mx-auto w-full max-w-2xl">
      <div className="mb-6">
        <SkeletonTitle />
      </div>
      <div className="rounded-2xl border border-line bg-card p-5">
        <div className="flex items-center gap-3">
          <div className={`${SHIMMER} size-12 shrink-0 rounded-full`} />
          <div className={`${SHIMMER} h-4 w-40 rounded`} />
        </div>
        <div className="mt-6 space-y-4">
          {Array.from({ length: ROW_COUNT }, (_, index) => (
            <div key={`account-row-${index}`} className="rounded-xl border border-hairline p-3">
              <SkeletonParagraph lines={2} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
