const SHIMMER = 'skeleton-shimmer';

export function SkeletonTitle({ icon = false }: { icon?: boolean }): React.JSX.Element {
  return (
    <div className="flex items-center gap-3">
      {icon ? <div className={`${SHIMMER} size-10 shrink-0 rounded-xl`} /> : null}
      <div className="space-y-2">
        <div className={`${SHIMMER} h-6 w-48 rounded`} />
        <div className={`${SHIMMER} h-3.5 w-64 max-w-full rounded`} />
      </div>
    </div>
  );
}

export function SkeletonParagraph({ lines = 2 }: { lines?: number }): React.JSX.Element {
  return (
    <div className="space-y-2">
      {Array.from({ length: lines }, (_, index) => (
        <div
          key={`skeleton-line-${index}`}
          className={`${SHIMMER} h-3.5 rounded ${index === lines - 1 ? 'w-3/5' : 'w-full'}`}
        />
      ))}
    </div>
  );
}

export function SkeletonField({ wide = false }: { wide?: boolean }): React.JSX.Element {
  return <div className={`${SHIMMER} h-10 rounded-lg ${wide ? 'w-full' : 'w-32'}`} />;
}

export function PersonaAvatarImageSkeleton(): React.JSX.Element {
  return <span data-testid="persona-avatar-skeleton" className="skeleton-shimmer absolute inset-0" />;
}

export function SocialAccountsSkeleton(): React.JSX.Element {
  return (
    <div aria-busy="true" aria-live="polite" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {[0, 1, 2, 3].map((item) => <div key={item} className="rounded-xl border border-line bg-card p-4"><div className="skeleton-shimmer h-12 rounded-full" /></div>)}
    </div>
  );
}

export function SkeletonChips({ count }: { count: number }): React.JSX.Element {
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: count }, (_, index) => (
        <div key={`skeleton-chip-${index}`} className={`${SHIMMER} h-6 w-20 rounded-full`} />
      ))}
    </div>
  );
}

export function SkeletonStack({
  count,
  blockClassName,
  className = 'space-y-3',
  testId,
  label,
}: {
  count: number;
  blockClassName: string;
  className?: string;
  testId?: string;
  label?: string;
}): React.JSX.Element {
  return (
    <div aria-busy="true" aria-label={label} data-testid={testId} className={className}>
      {Array.from({ length: count }, (_, index) => (
        <div key={`skeleton-block-${index}`} className={blockClassName} />
      ))}
    </div>
  );
}
