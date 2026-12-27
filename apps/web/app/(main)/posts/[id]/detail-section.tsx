import type { ReactNode } from 'react';

import { SectionHeader } from '@/components/ui/section-header';

export function DetailSection({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className={className}>
      <SectionHeader title={label} />
      <div className="mt-2">{children}</div>
    </section>
  );
}
