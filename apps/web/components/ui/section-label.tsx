import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export type SectionLabelElement = 'p' | 'h2' | 'h3' | 'span' | 'legend' | 'summary';

export function SectionLabel({
  as: Tag = 'p',
  className,
  children,
}: {
  as?: SectionLabelElement;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag className={cn('text-xs font-semibold tracking-wide text-muted-foreground uppercase', className)}>
      {children}
    </Tag>
  );
}
