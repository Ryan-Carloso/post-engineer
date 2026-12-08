'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { useUpdateSlotMutation } from '@/lib/api';
import { DESCRIPTION_MAX_LENGTH } from '@/lib/post-composer/compose';
import { useI18n } from '@/lib/i18n/provider';
import { SECTION_LABEL_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';

const draftFrom = (description: string | null): string => (description === null ? '' : description);

export const DescriptionSection = ({
  description,
  slotId,
  canEdit = false,
}: {
  description: string | null;
  slotId?: string;
  canEdit?: boolean;
}) => {
  const { t } = useI18n();
  const update = useUpdateSlotMutation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(draftFrom(description));
  const text = description?.trim() ? description : null;

  const handleSave = (): void => {
    if (slotId === undefined) return;
    update.mutate(
      { slotId, description: draft.trim() },
      { onSuccess: () => setEditing(false) },
    );
  };

  return (
    <section aria-label={t('posts.descriptionLabel')} className="mt-6">
      <div className="flex items-baseline justify-between gap-3">
        <p className={cn(SECTION_LABEL_CLASS, 'tracking-wide')}>{t('posts.descriptionLabel')}</p>
        {text !== null && !editing && (
          <p className="text-xs text-muted-foreground">{t('posts.descriptionCount', { count: text.length })}</p>
        )}
      </div>
      {editing ? (
        <div className="mt-2">
          <label className="sr-only" htmlFor="slot-description">{t('posts.descriptionLabel')}</label>
          <textarea
            id="slot-description"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={6}
            maxLength={DESCRIPTION_MAX_LENGTH}
            className="w-full rounded-xl border border-input px-3 py-2 text-sm text-primary focus:border-primary focus:outline-none"
          />
          {update.isError && (
            <p className="mt-2 text-sm text-destructive" role="alert">{t('posts.descriptionSaveError')}</p>
          )}
          <div className="mt-2 flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={handleSave}
              disabled={update.isPending || draft.trim() === ''}
            >
              {t('posts.save')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => { setEditing(false); setDraft(draftFrom(description)); }}
              disabled={update.isPending}
            >
              {t('posts.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="mt-2 rounded-xl bg-secondary px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words text-primary">
            {text ?? t('posts.descriptionNone')}
          </p>
          {canEdit && slotId !== undefined && (
            <button
              type="button"
              onClick={() => { setDraft(draftFrom(description)); setEditing(true); }}
              className="mt-2 rounded-xl border border-input px-4 py-2 text-sm font-semibold text-primary hover:bg-background"
            >
              {t('posts.editDescription')}
            </button>
          )}
        </>
      )}
    </section>
  );
};
