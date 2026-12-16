'use client';

import { useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { SlotDetailPayload } from '@/lib/api';
import { RescheduleEditor } from '../reschedule-editor';

export const RescheduleSection = ({
  slot,
  timezone,
  publishMode,
}: {
  slot: SlotDetailPayload['slot'];
  timezone: string;
  publishMode: SlotDetailPayload['schedule']['publishMode'];
}) => {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  const failed = slot.status === 'failed';
  const mediaGone = failed && slot.retry === 'media_expired';
  const canReschedule =
    (slot.status === 'ready' || slot.status === 'awaiting_approval' || (failed && !mediaGone)) &&
    publishMode === 'scheduled';

  if (!canReschedule) return null;

  return (
    <section className="mt-6">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {t('posts.reschedule')}
      </p>
      {failed && !editing && <p className="mt-2 text-xs text-muted-foreground">{t('posts.rescheduleFailedHint')}</p>}
      {editing ? (
        <RescheduleEditor
          slotId={slot.id}
          slotAt={slot.slotAt}
          timezone={timezone}
          onDone={() => {
            setSaveFailed(false);
            setEditing(false);
          }}
          onCancel={() => {
            setSaveFailed(false);
            setEditing(false);
          }}
          onFailed={() => {
            setSaveFailed(true);
            setEditing(true);
          }}
          initialError={saveFailed}
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="mt-2 rounded-xl border border-input px-4 py-2 text-sm font-semibold text-primary hover:bg-background"
        >
          {t('posts.reschedule')}
        </button>
      )}
    </section>
  );
};
