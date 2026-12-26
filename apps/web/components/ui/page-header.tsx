import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-3', className)}>
      <div className="min-w-0">
        <h1 className="text-3xl leading-tight font-semibold tracking-tight text-balance text-ink sm:text-5xl sm:leading-tight">{title}</h1>
        {description === undefined ? null : (
          <p className="mt-2 max-w-2xl text-base leading-snug text-muted-text">{description}</p>
        )}
      </div>
      {actions === undefined ? null : <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
