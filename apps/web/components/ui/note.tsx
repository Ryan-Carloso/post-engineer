import type { ReactNode } from 'react';
import { X } from 'lucide-react';

import { cn } from '@/lib/utils';

export type NoteTone = 'warning' | 'info';

const TONE_CLASSES: Record<NoteTone, { shell: string; title: string }> = {
  warning: { shell: 'bg-warning-soft', title: 'text-warning' },
  info: { shell: 'bg-info-soft', title: 'text-info' },
};

export function Note({
  title,
  message,
  tone = 'warning',
  onDismiss,
  dismissLabel,
  testId,
}: {
  title?: string;
  message: ReactNode;
  tone?: NoteTone;
  testId?: string;
} & (
  | { onDismiss: () => void; dismissLabel: string }
  | { onDismiss?: undefined; dismissLabel?: undefined }
)) {
  const toneClasses = TONE_CLASSES[tone];
  const shellClass = cn('relative rounded-2xl px-4 py-3 ring-1 ring-hairline', toneClasses.shell);
  const contentClass = cn(onDismiss ? 'pr-8' : undefined);
  const titleClass = cn('text-sm font-semibold', toneClasses.title);
  const messageClass = cn('text-sm text-ink-soft', title ? 'mt-1' : undefined);
  const heading = title ? <p className={titleClass}>{title}</p> : null;
  const dismissButton = onDismiss ? (
    <button
      type="button"
      aria-label={dismissLabel}
      onClick={onDismiss}
      className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-sunken hover:text-ink"
    >
      <X className="size-4" aria-hidden />
    </button>
  ) : null;
  return (
    <div data-testid={testId} role="status" className={shellClass}>
      <div className={contentClass}>
        {heading}
        <p className={messageClass}>{message}</p>
      </div>
      {dismissButton}
    </div>
  );
}
