'use client';

import Link from 'next/link';
import { CalendarPlus, RotateCcw, TriangleAlert } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useRetrySlotMutation } from '@/lib/api-approval';
import { useI18n } from '@/lib/i18n/provider';
import { FAILED_MEDIA_RETENTION_DAYS } from '@/lib/publisher/media-retention';
import type { PublishUserNotice } from '@/lib/publish-user-notice';
import { NEW_POST_HREF } from '../day-section';
import { PublishAccountNotices } from '../publish-user-notice';

type SlotRetry = 'available' | 'media_expired' | null;

export function PostFailureNotice({
  slotId,
  status,
  error,
  retry,
  userNotices,
}: {
  slotId: string;
  status: string;
  error?: string | null;
  retry: SlotRetry;
  userNotices?: readonly PublishUserNotice[];
}) {
  const { t } = useI18n();
  const retryMutation = useRetrySlotMutation();
  const failed = status === 'failed';
  const partial = status === 'published' && retry !== null;
  const hasError = typeof error === 'string' && error.length > 0;

  return (
    <>
      {(failed || partial) && (
        <div
          data-post-failure
          className="mt-4 rounded-2xl border border-destructive/25 bg-destructive-soft px-4 py-3.5"
        >
          <p className="flex items-start gap-2 text-sm leading-snug font-semibold text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{failed ? t('posts.cardFailedPermanent') : t('posts.retryPartial')}</span>
          </p>
          {hasError && (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs font-semibold text-destructive underline-offset-4 hover:underline">
                {t('posts.cardDetails')}
              </summary>
              <p className="mt-2 font-mono text-xs leading-relaxed wrap-break-word whitespace-pre-wrap text-ink-soft">
                {error}
              </p>
            </details>
          )}
          {retry === 'available' ? (
            <>
              <p className="mt-2 text-xs text-ink-soft">{t('posts.retryKeptHint', { days: FAILED_MEDIA_RETENTION_DAYS })}</p>
              <Button
                type="button"
                size="sm"
                className="mt-3"
                data-testid="detail-retry"
                onClick={() => retryMutation.mutate(slotId)}
                disabled={retryMutation.isPending}
              >
                <RotateCcw className="size-4" aria-hidden />
                {t('posts.retryButton')}
              </Button>
              {retryMutation.isError && (
                <p className="mt-2 text-sm text-destructive" role="alert">
                  {t('posts.retryError')}
                </p>
              )}
            </>
          ) : (
            <>
              {retry === 'media_expired' && (
                <p data-testid="detail-retry-expired" className="mt-2 text-xs text-ink-soft">
                  {t('posts.retryMediaExpired')}
                </p>
              )}
              <Button asChild size="sm" className="mt-3">
                <Link href={NEW_POST_HREF}>
                  <CalendarPlus className="size-4" aria-hidden />
                  {t('posts.cardScheduleAgain')}
                </Link>
              </Button>
            </>
          )}
        </div>
      )}
      <PublishAccountNotices userNotices={userNotices} />
    </>
  );
}
