import type { HTMLAttributes, ReactNode } from 'react';

import { cn } from '@/lib/utils';

export type SectionHeaderSize = 'sm' | 'card' | 'lg';
export type SectionHeaderTitleElement = 'h2' | 'h3' | 'label';

const SM_TITLE_CLASS = 'text-sm font-semibold text-ink';
const SM_DESCRIPTION_CLASS = 'mt-1 text-xs leading-5 text-muted-text';
const CARD_TITLE_CLASS = 'text-base font-semibold tracking-[-0.02em] text-ink';
const CARD_DESCRIPTION_CLASS = 'mt-1 text-xs text-muted-text';
const LG_TITLE_CLASS = 'text-lg font-bold tracking-tight text-ink';
const LG_DESCRIPTION_CLASS = 'mt-1 text-sm leading-relaxed text-ink-soft';

const SIZE_CLASSES: Record<SectionHeaderSize, { title: string; description: string }> = {
  sm: { title: SM_TITLE_CLASS, description: SM_DESCRIPTION_CLASS },
  card: { title: CARD_TITLE_CLASS, description: CARD_DESCRIPTION_CLASS },
  lg: { title: LG_TITLE_CLASS, description: LG_DESCRIPTION_CLASS },
};

export function SectionHeader({
  size = 'sm',
  title,
  description,
  actions,
  className,
  titleAs: Title = 'h2',
  titleId,
  htmlFor,
  children,
}: {
  size?: SectionHeaderSize;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  titleAs?: SectionHeaderTitleElement;
  titleId?: string;
  htmlFor?: string;
  children?: ReactNode;
}) {
  const classes = SIZE_CLASSES[size];
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-2', className)}>
      <div className="min-w-0">
        <Title id={titleId} htmlFor={htmlFor} className={classes.title}>
          {title}
        </Title>
        {description !== undefined ? <p className={classes.description}>{description}</p> : null}
        {children}
      </div>
      {actions}
    </div>
  );
}

export function SectionCaption({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p {...props} className={cn('mt-1 text-xs text-muted-text', className)} />;
}
