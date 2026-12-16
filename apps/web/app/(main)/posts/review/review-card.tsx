'use client';

import Image from 'next/image';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Clock, Film, Image as ImageIcon, RefreshCw, TriangleAlert } from 'lucide-react';
import type { ScheduleConfig, ScheduledSlot } from '@/lib/api';
import type { AccountOption } from '@/lib/account-options';
import type { ReviewDecision } from '@/lib/approval-review';
import { useI18n } from '@/lib/i18n/provider';
import { useRescheduleSlotMutation } from '@/lib/api-slot-reschedule';
import { Button } from '@/components/ui/button';
import { ProviderIcon } from '@/components/provider-icon';
import { cn } from '@/lib/utils';
import { formatDate, formatTime } from '../post-card';
import { RescheduleEditor } from '../reschedule-editor';

const SWIPE_THRESHOLD_PX = 96;
const SWIPE_EXIT_MS = 160;
const REVEAL_DISTANCE_PX = 120;
const MAX_ACCOUNT_ICONS = 6;

function CardMedia({ slot }: { slot: ScheduledSlot }) {
  const { t } = useI18n();
  const media = slot.media ?? null;
  const title = slot.title ?? t('posts.unknownTitle');
  if (media?.kind === 'image' && media.url !== null) {
    return (
      <Image
        src={media.url}
        alt={title}
        fill
        unoptimized
        draggable={false}
        sizes="(max-width: 768px) 100vw, 480px"
        className="object-contain"
      />
    );
  }
  if (media?.kind === 'upload' && media.url !== null) {
    return (
      <video
        data-no-swipe
        src={media.url}
        controls
        playsInline
        preload="metadata"
        aria-label={t('posts.approvalMediaVideo')}
        className="size-full object-contain"
      />
    );
  }
  const KindIcon = media?.kind === 'image' ? ImageIcon : media?.kind === 'upload' ? Film : Clock;
  return (
    <div
      data-media-kind={media?.kind ?? 'unknown'}
      className="flex size-full flex-col items-center justify-center gap-2 text-muted-text"
    >
      <KindIcon className="size-8" aria-hidden />
      <span className="text-sm">{t('posts.reviewNoMedia')}</span>
    </div>
  );
}

function DecisionReveal({ decision, opacity }: { decision: ReviewDecision; opacity: number }) {
  const { t } = useI18n();
  const approve = decision === 'approve';
  return (
    <span
      aria-hidden
      data-testid={`review-swipe-${decision}`}
      style={{ opacity }}
      className={cn(
        'pointer-events-none absolute top-4 z-20 rounded-lg border-2 px-3 py-1 text-sm font-bold tracking-wide uppercase',
        approve
          ? 'right-4 rotate-6 border-success text-success'
          : 'left-4 -rotate-6 border-destructive text-destructive',
      )}
    >
      {approve ? t('posts.reviewApprove') : t('posts.reviewReject')}
    </span>
  );
}

export function ReviewCard({
  slot,
  schedule,
  personaName,
  accounts,
  expired,
  onDecide,
}: {
  slot: ScheduledSlot;
  schedule: ScheduleConfig | undefined;
  personaName: string;
  accounts: AccountOption[];
  expired: boolean;
  onDecide: (decision: ReviewDecision) => void;
}) {
  const { t, locale } = useI18n();
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [decisive, setDecisive] = useState<ReviewDecision | null>(null);
  const [rescheduling, setRescheduling] = useState(false);
  const [rescheduleFailed, setRescheduleFailed] = useState(false);
  const reschedule = useRescheduleSlotMutation();

  const handleRescheduleSave = (slotAt: string) => {
    setRescheduleFailed(false);
    setRescheduling(false);
    reschedule.mutate(
      { slotId: slot.id, slotAt },
      {
        onError: () => {
          setRescheduleFailed(true);
          setRescheduling(true);
        },
      },
    );
  };
  const startRef = useRef<number | null>(null);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (exitTimer.current !== null) clearTimeout(exitTimer.current);
    },
    [],
  );

  const flyOut = (decision: ReviewDecision) => {
    if (decisive !== null) return;
    setDragging(false);
    setDecisive(decision);
    setOffset(decision === 'approve' ? 640 : -640);
    exitTimer.current = setTimeout(() => onDecide(decision), SWIPE_EXIT_MS);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (decisive !== null) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest('[data-no-swipe]') !== null) return;
    startRef.current = event.clientX;
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (startRef.current === null) return;
    setOffset(event.clientX - startRef.current);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (startRef.current === null) return;
    const delta = event.clientX - startRef.current;
    startRef.current = null;
    if (delta >= SWIPE_THRESHOLD_PX) {
      flyOut('approve');
      return;
    }
    if (delta <= -SWIPE_THRESHOLD_PX) {
      flyOut('reject');
      return;
    }
    setDragging(false);
    setOffset(0);
  };

  const handlePointerCancel = () => {
    startRef.current = null;
    setDragging(false);
    setOffset(0);
  };

  const title = slot.title ?? t('posts.unknownTitle');
  const caption =
    slot.description !== undefined && slot.description !== null && slot.description.length > 0
      ? slot.description
      : t('posts.unknownCaption');
  const when = `${formatDate(slot.slotAt, locale)} · ${formatTime(slot.slotAt, locale)}`;
  const asap = schedule?.publishMode === 'asap';
  const reveal = Math.min(1, Math.abs(offset) / REVEAL_DISTANCE_PX);

  return (
    <article
      data-testid="review-card"
      data-slot-id={slot.id}
      className="relative touch-pan-y overflow-hidden rounded-2xl border border-line bg-card shadow-[0_10px_30px_rgba(13,43,69,0.10)] select-none"
    >
      <div
        data-testid="review-drag-surface"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        style={{
          transform: `translate3d(${offset}px, 0, 0) rotate(${offset / 24}deg)`,
          transition: dragging ? 'none' : `transform ${SWIPE_EXIT_MS}ms ease-out`,
        }}
        className="relative"
      >
        {offset > 0 && <DecisionReveal decision="approve" opacity={reveal} />}
        {offset < 0 && <DecisionReveal decision="reject" opacity={reveal} />}
        <div className="relative aspect-4/5 max-h-[32vh] w-full overflow-hidden bg-black sm:max-h-[52vh]">
          <CardMedia slot={slot} />
        </div>
        <div className="space-y-2 p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5',
                asap ? 'bg-warning-soft text-warning' : 'bg-info-soft text-primary',
              )}
            >
              {asap ? t('posts.reviewAsapBadge') : t('posts.reviewScheduledBadge')}
            </span>
            <span className="text-muted-foreground">{when}</span>
          </div>
          <h2 className="text-base leading-snug font-bold text-primary">{title}</h2>
          <p className="max-h-24 overflow-y-auto pr-1 text-sm leading-snug whitespace-pre-line text-ink sm:max-h-40">{caption}</p>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">
              <span className="sr-only">{t('posts.cardPersonaLabel')}: </span>
              {personaName}
            </span>
            {accounts.length > 0 && (
              <span className="flex shrink-0 items-center gap-1.5">
                {accounts.slice(0, MAX_ACCOUNT_ICONS).map((account) => (
                  <ProviderIcon key={`${account.provider}:${account.id}`} provider={account.provider} />
                ))}
              </span>
            )}
          </div>
          {expired && (
            <div
              data-no-swipe
              data-testid="review-expired"
              className="mt-1 rounded-lg border border-warning/30 bg-warning-soft/70 px-3 py-2 text-xs font-medium text-warning"
            >
              <p className="flex items-start gap-1.5">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {t('posts.approvalExpired')}
              </p>
              {schedule !== undefined &&
                (rescheduling ? (
                  <RescheduleEditor
                    key={rescheduleFailed ? 'reschedule-error' : 'reschedule-edit'}
                    slotId={slot.id}
                    slotAt={slot.slotAt}
                    timezone={schedule.timezone}
                    onSave={handleRescheduleSave}
                    onCancel={() => {
                      setRescheduleFailed(false);
                      setRescheduling(false);
                    }}
                    initialError={rescheduleFailed}
                  />
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="review-reschedule"
                    className="mt-2"
                    onClick={() => setRescheduling(true)}
                  >
                    <RefreshCw className="size-4" aria-hidden />
                    {t('posts.reschedule')}
                  </Button>
                ))}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
