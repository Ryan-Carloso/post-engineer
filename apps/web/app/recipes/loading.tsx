import { SkeletonParagraph } from '@/components/ui/skeleton-blocks';

const SHIMMER = 'skeleton-shimmer';

export default function RecipesLoading(): React.JSX.Element {
  return (
    <div data-route-loading="recipes" aria-busy="true" aria-live="polite" className="mx-auto flex w-full max-w-375 flex-col gap-8 lg:gap-10">
      <div className="space-y-3">
        <div className={`${SHIMMER} h-9 w-64 max-w-full rounded`} />
        <div className={`${SHIMMER} h-4 w-full max-w-xl rounded`} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {[0, 1].map((item) => (
          <div key={`feature-${item}`} className="rounded-2xl border border-hairline bg-card p-5">
            <div className={`${SHIMMER} h-5 w-40 rounded`} />
            <div className="mt-3">
              <SkeletonParagraph lines={2} />
            </div>
          </div>
        ))}
      </div>
      <div className="space-y-3">
        <div className={`${SHIMMER} h-6 w-48 rounded`} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((item) => (
            <div key={`prompt-${item}`} className={`${SHIMMER} h-32 rounded-2xl`} />
          ))}
        </div>
      </div>
    </div>
  );
}
