'use client';

import { useSlotDispatchRetryMutation } from '@/lib/api-slot-dispatch';
import { useI18n } from '@/lib/i18n/provider';

export const DispatchNotice = ({ slotId }: { slotId: string }) => {
  const { t } = useI18n();
  const retry = useSlotDispatchRetryMutation(slotId);

  return (
    <section
      role="alert"
      data-testid="dispatch-notice"
      aria-label={t('posts.dispatchMissingLabel')}
      className="mt-6 rounded-xl bg-sunken px-3.5 py-3 text-sm text-primary"
    >
      <p className="font-semibold">{t('posts.dispatchMissingLabel')}</p>
      <p className="mt-1 text-muted-foreground">{t('posts.dispatchMissingHint')}</p>
      <button
        type="button"
        data-testid="dispatch-retry"
        disabled={retry.isPending}
        onClick={() => retry.mutate()}
        className="mt-3 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-on-ink hover:bg-accent-hover disabled:opacity-50"
      >
        {retry.isPending ? t('posts.dispatchRetryPending') : t('posts.dispatchRetry')}
      </button>
      {retry.isError && (
        <p role="alert" data-testid="dispatch-retry-error" className="mt-2 text-xs text-destructive">
          {t('posts.dispatchRetryError')}
        </p>
      )}
    </section>
  );
};
