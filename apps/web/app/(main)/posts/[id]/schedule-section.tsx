'use client';

import { useI18n } from '@/lib/i18n/provider';
import type { ScheduledSlot, SlotDetailPayload } from '@/lib/api';
import { formatDateTime } from '@/lib/format-datetime';
import { SectionLabel } from '@/components/ui/section-label';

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
      <section aria-label={t('posts.scheduleLabel')} className="mt-6">
        <SectionLabel>{t('posts.asapLabel')}</SectionLabel>
        <p className="mt-1 text-sm leading-6 text-primary">{t('posts.asapHint')}</p>
      </section>
    );
  }
  return (
    <section aria-label={t('posts.scheduleLabel')} className="mt-6">
      <SectionLabel>
        {publishedAt ? t('posts.publishedOnLabel') : t('posts.scheduledForLabel')}
      </SectionLabel>
      <p className="mt-1 text-sm font-semibold text-primary">
        {formatDateTime(shownAt, locale, timezone)}{' '}
        <span className="font-normal text-muted-foreground">({timezone})</span>
      </p>
    </section>
  );
};
