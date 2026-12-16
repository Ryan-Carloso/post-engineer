'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { ArrowLeft, Check, CheckCircle2, Inbox, X } from 'lucide-react';
import { reviewCardFailureKey } from '@/lib/approval-approve-error';
import { isSlotExpired } from '@/lib/approval-queue';
import { useApprovalReview, reviewSecondsLeft, type ReviewDecision } from '@/lib/approval-review';
import { useMounted } from '@/hooks/use-mounted';
import { useI18n } from '@/lib/i18n/provider';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { resolveSlotAccounts } from '../post-card';
import type { PostJoins } from '../post-joins';
import { ReviewCard } from './review-card';

function BackToPosts({ label }: { label: string }) {
  return (
    <Button asChild variant="outline">
      <Link href="/posts" data-testid="review-back">
        <ArrowLeft className="size-4" aria-hidden />
        {label}
      </Link>
    </Button>
  );
}

function ReviewSkeleton() {
  return (
    <div aria-busy="true" data-testid="review-loading" className="mx-auto w-full max-w-lg space-y-3">
      <div className="skeleton-shimmer h-4 w-24 rounded" />
      <div className="skeleton-shimmer aspect-4/5 w-full rounded-2xl" />
      <div className="skeleton-shimmer h-10 w-full rounded-xl" />
    </div>
  );
}

export function ReviewDeck({ joins }: { joins: PostJoins }) {
  const { t } = useI18n();
  const mounted = useMounted();
  const review = useApprovalReview();
  const { active, remaining, pending, stage, undo, skip, failure } = review;
  const failureKey = active === null ? null : reviewCardFailureKey(failure, active.id);
  const schedule = active === null ? undefined : joins.scheduleById.get(active.scheduleId);
  const personaId = schedule?.personaId ?? null;
  const personaName =
    personaId === null ? t('posts.noPersona') : (joins.personaNameById.get(personaId) ?? t('posts.personaFallback'));
  const accounts = resolveSlotAccounts(schedule, joins.accountOptions);
  const expired = active !== null && schedule?.publishMode === 'scheduled' && isSlotExpired(active);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (active === null) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (
        event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable="true"]') !== null
      ) {
        return;
      }
      if (event.key === 'ArrowRight') {
        if (expired) return;
        event.preventDefault();
        stage(active.id, 'approve');
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stage(active.id, 'reject');
      } else if (event.key === ' ') {
        event.preventDefault();
        skip();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, expired, stage, skip]);

  const decide = (decision: ReviewDecision) => {
    if (active === null) return;
    stage(active.id, decision);
  };

  const loading = review.isLoading || joins.isLoading || joins.accountsLoading;

  return (
    <div className="mx-auto w-full max-w-lg">
      {!mounted || loading ? (
        <ReviewSkeleton />
      ) : review.isError || joins.isError || joins.accountsError ? (
        <EmptyState
          icon={Inbox}
          title={t('posts.loadError')}
          description={t('posts.subtitleLoadError')}
          action={
            <div className="flex items-center gap-3">
              <Button
                type="button"
                size="sm"
                data-testid="review-retry"
                onClick={() => {
                  review.refetch();
                  joins.refetch();
                }}
              >
                {t('posts.detailRetry')}
              </Button>
              <BackToPosts label={t('posts.reviewBackAction')} />
            </div>
          }
        />
      ) : review.total === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title={t('posts.reviewEmptyTitle')}
          description={t('posts.reviewEmptyBody')}
          action={<BackToPosts label={t('posts.reviewEmptyBack')} />}
        />
      ) : active === null ? (
        <EmptyState
          icon={CheckCircle2}
          title={t('posts.reviewStackEnd')}
          description={t('posts.reviewEmptyBody')}
          action={<BackToPosts label={t('posts.reviewBackAction')} />}
        />
      ) : (
        <>
          <div className="mb-3 flex items-center justify-between gap-3">
            <p data-testid="review-progress" className="text-sm font-semibold text-primary tabular-nums">
              {t('posts.reviewProgress', { current: review.current, total: review.total })}
            </p>
          </div>
          {review.truncated && (
            <p data-testid="review-truncated" className="mb-3 text-xs text-muted-foreground">
              {t('posts.reviewTruncated', { shown: remaining.length, count: review.total })}
            </p>
          )}
          {failureKey !== null && (
            <p role="alert" data-testid="review-error" className="mb-3 rounded-lg bg-destructive-soft px-3 py-2 text-sm text-destructive">
              {t(failureKey)}
            </p>
          )}
          <div className="relative pb-2">
            <ReviewCard
              key={active.id}
              slot={active}
              schedule={schedule}
              personaName={personaName}
              accounts={accounts}
              expired={expired}
              onDecide={decide}
            />
          </div>
          <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <Button
              type="button"
              variant="outline"
              data-testid="review-reject"
              className="h-12 border-destructive/40 text-destructive hover:bg-destructive-soft hover:text-destructive"
              onClick={() => decide('reject')}
            >
              <X className="size-5" aria-hidden />
              {t('posts.reviewReject')}
            </Button>
            <Button type="button" variant="ghost" data-testid="review-skip" onClick={skip} disabled={remaining.length <= 1}>
              {t('posts.reviewSkip')}
            </Button>
            <Button
              type="button"
              data-testid="review-approve"
              className="h-12 bg-success text-white hover:bg-success/90"
              onClick={() => decide('approve')}
              disabled={expired}
            >
              <Check className="size-5" aria-hidden />
              {t('posts.reviewApprove')}
            </Button>
          </div>
          <p className="mt-3 text-center text-xs text-muted-foreground sm:hidden">{t('posts.reviewSwipeHint')}</p>
          <p className="mt-3 hidden text-center text-xs text-muted-foreground sm:block">{t('posts.reviewKeyboardHint')}</p>
        </>
      )}

      {pending.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex flex-col items-center gap-2 px-4 sm:bottom-6">
          {pending.map((item) => (
            <div
              key={item.slotId}
              role="status"
              data-testid="review-undo-toast"
              className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border border-line bg-card px-3 py-2 shadow-[0_8px_24px_rgba(13,43,69,0.18)]"
            >
              <span className="min-w-0 flex-1 text-sm text-ink">
                {t(
                  item.decision === 'approve' ? 'posts.reviewStagedApprove' : 'posts.reviewStagedReject',
                  { seconds: reviewSecondsLeft(item.deadline, review.now) },
                )}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="review-undo"
                onClick={() => undo(item.slotId)}
              >
                {t('posts.reviewUndo')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
