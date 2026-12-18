import { SpinnerIcon } from '@/lib/ui';
import { cn } from '@/lib/utils';

export function LoadingCenter({ label, className }: { label?: string; className?: string }) {
  return (
    <div
      role={label === undefined ? undefined : 'status'}
      aria-label={label}
      className={cn('flex items-center justify-center gap-2 py-20 text-muted-text', className)}
    >
      <SpinnerIcon />
      {label !== undefined && <span className="text-sm">{label}</span>}
    </div>
  );
}
