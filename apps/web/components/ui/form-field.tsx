'use client';

import { SectionLabel } from '@/components/ui/section-label';

export function SectionDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3">
      <SectionLabel as="span">{label}</SectionLabel>
      <span className="h-px flex-1 bg-sunken" />
    </div>
  );
}

export function InlineFieldError({ message }: { message: string }) {
  return (
    <p role="alert" className="mt-2 text-sm font-medium text-destructive">{message}</p>
  );
}
