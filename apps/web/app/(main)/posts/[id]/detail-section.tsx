import type { ReactNode } from 'react';

import { SectionLabel, type SectionLabelElement } from '@/components/ui/section-label';
import { cn } from '@/lib/utils';

export function DetailSection({
  label,
  labelAs = 'p',
  actions,
  className,
  children,
}: {
  label: string;
  labelAs?: SectionLabelElement;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className={cn('mt-6', className)}>
      <div className="flex items-center gap-2">
        <SectionLabel as={labelAs}>{label}</SectionLabel>
        {actions}
      </div>
      {children}
    </section>
  );
}
