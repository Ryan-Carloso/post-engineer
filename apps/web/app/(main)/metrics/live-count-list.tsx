'use client';

import { RollingNumber } from '@/components/motion/rolling-number';
import { cn } from '@/lib/utils';
import type { LiveCountView } from '@/lib/contracts/metrics';

interface LiveCountListProps {
  live: readonly LiveCountView[];
  label: (entry: LiveCountView) => string;
  formatNumber: (value: number) => string;
  formatDate: (iso: string) => string;
  unreadLabel: string;
  readLabel: (date: string) => string;
  perDayLabel: (count: string) => string;
  missingViewsLabel: string;
  limit?: number;
  className?: string;
}

function byViews(a: LiveCountView, b: LiveCountView): number {
  return (b.views ?? -1) - (a.views ?? -1) || a.postId.localeCompare(b.postId);
}

export function LiveCountList({ live, label, formatNumber, formatDate, unreadLabel, readLabel, perDayLabel, missingViewsLabel, limit, className }: LiveCountListProps) {
  if (live.length === 0) return null;
  const shown = [...live].sort(byViews).slice(0, limit);
  return (
    <ul className={cn('divide-y divide-hairline', className)}>
      {shown.map((entry) => (
        <li key={`${entry.postId}:${entry.provider}:${entry.externalId}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
          <span className="min-w-0">
            <span className="block font-semibold wrap-break-word text-ink">{label(entry)}</span>
            <span className="block text-xs text-muted-text">
              {entry.fetchedAt === null ? unreadLabel : readLabel(formatDate(entry.fetchedAt))}
            </span>
          </span>
          <span className="shrink-0 text-right text-ink tabular-nums">
            <span className="block"><RollingNumber value={entry.views === null ? missingViewsLabel : formatNumber(entry.views)} amount={entry.views} /></span>
            {entry.viewsPerDay !== null && (
              <span className="block text-xs text-muted-text">{perDayLabel(formatNumber(entry.viewsPerDay))}</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
