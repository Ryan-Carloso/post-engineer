'use client';

import type { ReactNode } from 'react';
import type { ScheduledSlot } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { SlotCard, type PostJoins } from './post-joins';

export function DayPosts({
  isLoading,
  slots,
  joins,
  hasAccess,
  empty,
  accountsError = false,
  onRetryAccounts,
}: {
  isLoading: boolean;
  slots: ScheduledSlot[];
  joins: PostJoins;
  hasAccess: boolean;
  empty: ReactNode;
  accountsError?: boolean;
  onRetryAccounts?: () => void;
}) {
  const { t } = useI18n();
  if (isLoading) return <DeferredLoading loading label={t('posts.loadingPosts')} className="py-6" />;
  if (slots.length === 0) return <>{empty}</>;
  return (
    <div className="space-y-2">
      {accountsError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-line bg-card px-3 py-2 text-sm text-muted-foreground"
        >
          <span>{t('posts.loadErrorAccounts')}</span>
          <button
            type="button"
            onClick={onRetryAccounts}
            className="shrink-0 font-semibold text-primary underline-offset-2 hover:underline"
          >
            {t('posts.loadErrorRetry')}
          </button>
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 sm:max-md:grid-cols-2">
        {slots.map((slot) => (
          <SlotCard key={slot.id} slot={slot} joins={joins} timeOnly hasAccess={hasAccess} />
        ))}
      </div>
    </div>
  );
}
