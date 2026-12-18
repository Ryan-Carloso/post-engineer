'use client';

import type { ReactNode } from 'react';

import { SectionLabel } from '@/components/ui/section-label';
import { cn } from '@/lib/utils';

export function SectionDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3">
      <SectionLabel as="span">{label}</SectionLabel>
      <span className="h-px flex-1 bg-sunken" />
    </div>
  );
}

export function FieldLabel({
  htmlFor,
  className,
  children,
}: {
  htmlFor?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label htmlFor={htmlFor} className={cn('block text-xs font-medium text-ink-soft', className)}>
      {children}
    </label>
  );
}

export function FieldHint({
  id,
  className,
  children,
}: {
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <p id={id} className={cn('mt-1 text-[11px] text-muted-text', className)}>
      {children}
    </p>
  );
}

export function InlineFieldError({
  message,
  className,
  id,
  'data-testid': dataTestId,
}: {
  message: string;
  className?: string;
  id?: string;
  'data-testid'?: string;
}) {
  return (
    <p role="alert" id={id} data-testid={dataTestId} className={cn('mt-2 text-sm font-medium text-destructive', className)}>
      {message}
    </p>
  );
}
