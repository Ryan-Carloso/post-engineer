import type { ReactNode } from 'react';
import { X, type LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

export type NoteTone = 'warning' | 'info';
export type NoteSize = 'default' | 'compact';

const TONE_CLASSES: Record<NoteTone, { shell: string; title: string; compactShell: string }> = {
  warning: {
    shell: 'bg-warning-soft',
    title: 'text-warning',
    compactShell: 'border-warning/30 bg-warning-soft text-warning',
  },
  info: {
    shell: 'bg-info-soft',
    title: 'text-info',
    compactShell: 'border-info/30 bg-info-soft text-info',
  },
};

export function Note({
  title,
  message,
  tone = 'warning',
  size = 'default',
  icon: Icon,
  className,
  onDismiss,
  dismissLabel,
  testId,
}: {
  title?: string;
  message: ReactNode;
  tone?: NoteTone;
  size?: NoteSize;
  icon?: LucideIcon;
  className?: string;
  testId?: string;
} & (
  | { onDismiss: () => void; dismissLabel: string }
  | { onDismiss?: undefined; dismissLabel?: undefined }
)) {
  const toneClasses = TONE_CLASSES[tone];
  const compact = size === 'compact';
  const iconLayoutClass = Icon ? 'flex items-start gap-2' : undefined;
  const compactShellClass = cn('relative rounded-xl border p-3 text-xs leading-5', toneClasses.compactShell, iconLayoutClass, className);
  const defaultShellClass = cn('relative rounded-2xl px-4 py-3 ring-1 ring-hairline', toneClasses.shell, iconLayoutClass, className);
  const shellClass = compact ? compactShellClass : defaultShellClass;
  const dismissPaddingClass = onDismiss ? 'pr-8' : undefined;
  const compactContentClass = compact && Icon ? 'min-w-0' : undefined;
  const contentClass = cn(dismissPaddingClass, compactContentClass);
  const titleClass = cn('text-sm font-semibold', toneClasses.title);
  const titleMarginClass = title ? 'mt-1' : undefined;
  const defaultMessageClass = cn('text-sm text-ink-soft', titleMarginClass);
  const messageClass = compact ? undefined : defaultMessageClass;
  const heading = title ? <p className={titleClass}>{title}</p> : null;
  const icon = Icon ? <Icon className="mt-0.5 size-4 shrink-0" aria-hidden /> : null;
  const dismissButton = onDismiss ? (
    <Button variant="ghost"
      type="button"
      aria-label={dismissLabel}
      onClick={onDismiss}
      className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-sunken hover:text-ink"
    >
      <X className="size-4" aria-hidden />
    </Button>
  ) : null;
  return (
    <div data-testid={testId} role="status" className={shellClass}>
      {icon}
      <div className={contentClass}>
        {heading}
        <p className={messageClass}>{message}</p>
      </div>
      {dismissButton}
    </div>
  );
}

export function DashedNotice({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-xl border border-dashed border-line bg-surface px-3 py-2.5', className)}>
      {children}
    </div>
  );
}
