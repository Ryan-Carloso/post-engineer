'use client';

import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { AWAITING_APPROVAL_TINT_CLASS } from '@/components/event-status-mark';
import { CALENDAR_GROUP_BAR_CLASS } from './calendar-adapter';
import { CALENDAR_GROUP_KEY, POST_STATUS_FILTER_ORDER } from './status';

export function CalendarLegend() {
  const { t } = useI18n();
  return (
    <ul aria-label={t('posts.calendarLegend')} className="mb-2 flex flex-wrap gap-x-3 gap-y-1 px-1">
      {POST_STATUS_FILTER_ORDER.map((group) => (
        <li key={group} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            aria-hidden
            className={cn(
              'flex h-3.5 w-5 overflow-hidden rounded-sm bg-card',
              group === 'awaitingApproval' && AWAITING_APPROVAL_TINT_CLASS,
            )}
          >
            <span className={cn('w-1 shrink-0', CALENDAR_GROUP_BAR_CLASS[group])} />
          </span>
          {t(CALENDAR_GROUP_KEY[group])}
        </li>
      ))}
    </ul>
  );
}
