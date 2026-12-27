'use client';

import { useI18n } from '@/lib/i18n/provider';
import type { ScheduledSlot, SlotDetailPayload } from '@/lib/api';
import { formatDateTime } from '@/lib/format-datetime';
import { PropertyRow } from '@/components/ui/detail-page';

export const ScheduleSection = ({
  slot,
  timezone,
  publishMode,
  locale,
}: {
  slot: ScheduledSlot;
  timezone: string;
  publishMode: SlotDetailPayload['schedule']['publishMode'];
  locale: 'pt' | 'en';
}) => {
  const { t } = useI18n();
  const publishedAt = slot.status === 'published' ? slot.publishedAt : null;
  const shownAt = publishedAt ?? slot.slotAt;
  if (publishedAt === null && publishMode === 'asap') {
    return (
      <PropertyRow label={t('posts.asapLabel')} groupLabel={t('posts.scheduleLabel')}>
        {t('posts.asapHint')}
      </PropertyRow>
    );
  }
  return (
    <PropertyRow
      label={publishedAt ? t('posts.publishedOnLabel') : t('posts.scheduledForLabel')}
      groupLabel={t('posts.scheduleLabel')}
    >
      {formatDateTime(shownAt, locale, timezone)}{' '}
      <span className="block text-xs text-muted-text">({timezone})</span>
    </PropertyRow>
  );
};
