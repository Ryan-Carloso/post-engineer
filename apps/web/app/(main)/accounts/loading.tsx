import { SkeletonParagraph } from '@/components/ui/skeleton-blocks';

const SHIMMER = 'skeleton-shimmer';

const SECTION_COUNT = 3;
const ROW_COUNT = 2;

export default function AccountsLoading(): React.JSX.Element {
  return (
    <div
      data-route-loading="accounts"
      aria-busy="true"
      aria-live="polite"
      className="mx-auto flex w-full max-w-375 flex-col gap-5 lg:gap-6"
    >
      <div className="flex flex-wrap items-center gap-4 py-1 lg:py-2">
        <div className={`${SHIMMER} size-12 shrink-0 rounded-2xl`} />
        <div className="min-w-0 flex-1 space-y-2">
          <div className={`${SHIMMER} h-7 w-40 rounded`} />
          <div className={`${SHIMMER} h-4 w-72 max-w-full rounded`} />
        </div>
        <div className={`${SHIMMER} h-9 w-40 rounded-lg`} />
      </div>
      <div className={`${SHIMMER} h-16 rounded-2xl`} />
      <div className="flex flex-col gap-5 lg:gap-6">
        {Array.from({ length: SECTION_COUNT }, (_, section) => (
          <section key={`section-${section}`} className="rounded-2xl border border-line bg-card p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className={`${SHIMMER} size-10 shrink-0 rounded-xl`} />
                <div className="space-y-2">
                  <div className={`${SHIMMER} h-5 w-32 rounded`} />
                  <div className={`${SHIMMER} h-3.5 w-48 max-w-full rounded`} />
                </div>
              </div>
              <div className={`${SHIMMER} h-9 w-28 rounded-lg`} />
            </div>
            <div className="mt-4 space-y-3">
              {Array.from({ length: ROW_COUNT }, (_, row) => (
                <div key={`row-${row}`} className="flex items-center gap-3 rounded-xl border border-hairline p-3">
                  <div className={`${SHIMMER} size-11 shrink-0 rounded-full`} />
                  <div className="min-w-0 flex-1">
                    <SkeletonParagraph lines={2} />
                  </div>
                  <div className={`${SHIMMER} h-8 w-20 rounded-lg`} />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
