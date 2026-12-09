'use client';

import { RotateCcw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useRetrySlotMutation } from '@/lib/api-approval';
import { useI18n } from '@/lib/i18n/provider';

export const SaveOrRetryButton = ({
  slotId,
  dirty,
  retryAfterSave,
  savePending,
  saveDisabled = false,
  onSave,
  onDone,
}: {
  slotId: string | undefined;
  dirty: boolean;
  retryAfterSave: boolean;
  savePending: boolean;
  saveDisabled?: boolean;
  onSave: (onSuccess: () => void) => void;
  onDone: () => void;
}) => {
  const { t } = useI18n();
  const retry = useRetrySlotMutation();
  const showRetry = retryAfterSave && dirty;

  const handleClick = (): void => {
    if (!showRetry) {
      onSave(onDone);
      return;
    }
    onSave(() => {
      if (slotId !== undefined) retry.mutate(slotId, { onSuccess: onDone });
    });
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        data-testid={showRetry ? 'detail-retry' : undefined}
        onClick={handleClick}
        disabled={savePending || retry.isPending || saveDisabled}
      >
        {showRetry && <RotateCcw className="size-4" aria-hidden />}
        {showRetry ? t('posts.retryButton') : t('posts.save')}
      </Button>
      {retry.isError && (
        <p className="w-full text-sm text-destructive" role="alert">
          {t('posts.retryError')}
        </p>
      )}
    </>
  );
};
