import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import { SectionLabel } from '@/components/ui/section-label';
import { cn } from '@/lib/utils';

export function DetailPageHeader({
  backHref,
  backLabel,
  leading,
  title,
  titleTestId,
  meta,
  actions,
}: {
  backHref: string;
  backLabel: string;
  leading?: ReactNode;
  title: string;
  titleTestId?: string;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header>
      <Link
        href={backHref}
        className="-ml-2 inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-sm text-muted-text transition-colors hover:bg-sunken hover:text-ink"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {backLabel}
      </Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          {leading}
          <div className="min-w-0">
            <h1 className="text-2xl leading-tight font-semibold tracking-tight text-balance wrap-break-word text-ink" data-testid={titleTestId}>
              {title}
            </h1>
            {meta === undefined ? null : (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-text">{meta}</div>
            )}
          </div>
        </div>
        {actions === undefined ? null : <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

export function DetailColumns({
  main,
  rail,
  mainTestId,
  railTestId,
}: {
  main: ReactNode;
  rail: ReactNode;
  mainTestId?: string;
  railTestId?: string;
}) {
  return (
    <div className="mt-8 grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="min-w-0" data-testid={mainTestId}>{main}</div>
      <aside
        className="min-w-0 divide-y divide-line border-t border-line pt-6 *:py-5 lg:sticky lg:top-24 lg:border-t-0 lg:pt-0 [&>*:first-child]:pt-0"
        data-testid={railTestId}
      >
        {rail}
      </aside>
    </div>
  );
}

export function RailSection({
  label,
  actions,
  testId,
  children,
}: {
  label: string;
  actions?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} data-testid={testId}>
      <div className="flex min-h-6 items-center justify-between gap-3">
        <SectionLabel as="h2">{label}</SectionLabel>
        {actions}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  );
}

export function PropertyRow({
  label,
  groupLabel = label,
  className,
  children,
}: {
  label: string;
  groupLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="group" aria-label={groupLabel} className={cn('flex items-baseline gap-2 py-1.5 text-sm', className)}>
      <span className="w-26 shrink-0 text-muted-text">{label}</span>
      <div className="min-w-0 flex-1 wrap-break-word text-ink">{children}</div>
    </div>
  );
}
