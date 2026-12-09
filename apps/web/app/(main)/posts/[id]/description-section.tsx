'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { useUpdateSlotMutation } from '@/lib/api';
import { DESCRIPTION_MAX_LENGTH } from '@/lib/post-composer/compose';
import { useI18n } from '@/lib/i18n/provider';
import { SaveOrRetryButton } from './save-or-retry-button';

const draftFrom = (description: string | null): string => (description === null ? '' : description);

export const DescriptionSection = ({
  description,
  slotId,
  canEdit = false,
  retryAfterSave = false,
}: {
  description: string | null;
  slotId?: string;
  canEdit?: boolean;
  retryAfterSave?: boolean;
}) => {
  const { t } = useI18n();
  const update = useUpdateSlotMutation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(draftFrom(description));
  const text = description?.trim() ? description : null;

  const handleSave = (onSuccess: () => void): void => {
    if (slotId === undefined) return;
    update.mutate(
      { slotId, description: draft.trim() },
      { onSuccess },
    );
  };

  return (
    <section aria-label={t('posts.descriptionLabel')} className="mt-6">
      <p className="text-xs font-semibold text-muted-foreground">{t('posts.descriptionLabel')}</p>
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
          <div className="mt-2 flex flex-wrap gap-2">
            <SaveOrRetryButton
              slotId={slotId ?? ''}
              dirty={draft.trim() !== draftFrom(description).trim()}
              retryAfterSave={retryAfterSave}
              savePending={update.isPending}
              saveDisabled={draft.trim() === ''}
              onSave={handleSave}
              onDone={() => setEditing(false)}
            />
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
          <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap break-words text-primary">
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
