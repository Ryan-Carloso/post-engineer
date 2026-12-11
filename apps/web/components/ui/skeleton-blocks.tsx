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

export function SkeletonChips({ count }: { count: number }): React.JSX.Element {
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: count }, (_, index) => (
        <div key={`skeleton-chip-${index}`} className={`${SHIMMER} h-6 w-20 rounded-full`} />
      ))}
    </div>
  );
}
