'use client';

import { AlertIcon, ChartIcon } from '@/lib/ui';
import { cn } from '@/lib/utils';

interface MetricsStatePanelProps {
  tone: 'error' | 'empty';
  message: string;
  action?: React.ReactNode;
}

export function MetricsStatePanel({ tone, message, action }: MetricsStatePanelProps): React.ReactElement {
  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line bg-surface px-6 py-14 text-center"
    >
      <span className={cn(
        'flex size-11 items-center justify-center rounded-full [&>svg]:size-5',
        tone === 'error' ? 'bg-destructive-soft text-destructive' : 'bg-card text-muted-text shadow-sm',
      )}>
        {tone === 'error' ? <AlertIcon /> : <ChartIcon />}
      </span>
      <p className="max-w-md text-sm text-ink-soft">{message}</p>
      {action}
    </div>
  );
}
