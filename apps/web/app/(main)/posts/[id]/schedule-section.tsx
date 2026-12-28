'use client';

import { useI18n } from '@/lib/i18n/provider';
import type { ScheduledSlot, SlotDetailPayload } from '@/lib/api';
import { PropertyRow } from '@/components/ui/detail-page';

export const ScheduleSection = ({
  slot,
  timezone,
  publishMode,
}: {
  slot: ScheduledSlot;
  timezone: string;
  publishMode: SlotDetailPayload['schedule']['publishMode'];
}) => {
  const { t } = useI18n();
  if (publishMode === 'asap' && slot.status !== 'published') {
    return (
      <PropertyRow label={t('posts.asapLabel')} groupLabel={t('posts.scheduleLabel')}>
        {t('posts.asapHint')}
      </PropertyRow>
    );
  }
  return (
    <PropertyRow label={t('posts.timezoneLabel')} groupLabel={t('posts.scheduleLabel')}>
      {timezone}
    </PropertyRow>
  );
};
