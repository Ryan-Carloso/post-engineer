import type { ComponentType, ReactNode } from 'react';

import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';

export type EmptyStateTone = 'default' | 'error';
export type EmptyStateTitleElement = 'p' | 'h1' | 'h2';

const TONE_CLASSES: Record<EmptyStateTone, { icon: string; role?: 'alert' }> = {
  default: { icon: 'bg-sunken text-muted-text' },
  error: { icon: 'bg-destructive-soft text-destructive', role: 'alert' },
};

const TITLE_CLASSES: Record<EmptyStateTitleElement, string> = {
  p: 'text-sm font-semibold text-primary',
  h2: 'text-sm font-semibold text-primary',
  h1: 'text-xl font-semibold text-ink',
};

export function EmptyState({
  icon: Icon,
  title,
  titleAs: Title = 'p',
  description,
  tone = 'default',
  action,
  compact = false,
  className,
  testId,
  ...dataAttributes
}: {
  icon?: ComponentType;
  title?: string;
  titleAs?: EmptyStateTitleElement;
  description?: string;
  tone?: EmptyStateTone;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
  testId?: string;
} & Record<`data-${string}`, string | boolean | undefined>) {
  const toneClasses = TONE_CLASSES[tone];
  return (
    <Card
      padding="none"
      {...dataAttributes}
      data-empty-state
      data-testid={testId}
      role={toneClasses.role}
      className={cn(
        'flex flex-col items-center rounded-xl border-dashed text-center',
        compact ? 'gap-1.5 px-4 py-6' : 'gap-2 px-6 py-10',
        className,
      )}
    >
      {Icon !== undefined && (
        <span
          aria-hidden
          className={cn(
            'flex size-10 items-center justify-center rounded-full [&>svg]:size-5',
            toneClasses.icon,
          )}
        >
          <Icon />
        </span>
      )}
      {title !== undefined && <Title className={TITLE_CLASSES[Title]}>{title}</Title>}
      {description !== undefined && (
        <p className="max-w-md text-sm text-muted-foreground">{description}</p>
      )}
      {action !== undefined && <div className="mt-2 w-full min-w-0">{action}</div>}
    </Card>
  );
}
