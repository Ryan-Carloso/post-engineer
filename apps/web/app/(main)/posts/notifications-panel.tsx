'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Bell, Check, ExternalLink, RotateCcw } from 'lucide-react';
import type { AttentionDismissal, ScheduledSlot } from '@/lib/api';
import { useCommentNoticesQuery, useCommentSeenMutation, type CommentNotice } from '@/lib/api-comment-notices';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ProviderIcon } from '@/components/provider-icon';
import { useRetrySlotMutation } from '@/lib/api-slot-retry';
import { useDismissAttentionMutation } from '@/lib/api-attention-dismiss';
import { useI18n } from '@/lib/i18n/provider';
import { useScheduleRangeQuery } from '@/lib/schedule-range';
import { isSocialProvider, type SocialProvider } from '@/lib/contracts/providers';
import { usePostJoins, type PostJoins } from './post-joins';
import { PublishAccountNotices } from './publish-user-notice';
import { SlotThumb } from './slot-thumb';
import { SLOT_DISMISSAL, attentionSlots, homeRange } from './home-days';
import { failureCopy, visibleFailures } from './[id]/post-failure-notice';

const RECONNECT_CODES: ReadonlySet<string> = new Set(['token_expired', 'token_missing', 'disconnected', 'insufficient_scopes']);
const MAX_ICONS = 4;
const NO_NOTICES: CommentNotice[] = [];

interface RowFacts {
  personaName: string | null;
  providers: readonly SocialProvider[];
}

function RowMeta({ facts }: { facts: RowFacts }) {
  return (
    <span className="mt-1.5 flex min-w-0 items-center gap-2 text-sm text-muted-text">
      {facts.providers.length > 0 && (
        <span className="flex shrink-0 items-center gap-1.5 [&_svg]:size-4">
          {facts.providers.slice(0, MAX_ICONS).map((provider) => <ProviderIcon key={provider} provider={provider} />)}
          {facts.providers.length > MAX_ICONS && <span className="text-xs tabular-nums">+{facts.providers.length - MAX_ICONS}</span>}
        </span>
      )}
      {facts.personaName !== null && <span className="truncate">{facts.personaName}</span>}
    </span>
  );
}

function dismissalsForSlot(slot: ScheduledSlot): AttentionDismissal[] {
  const legs = new Map<string, AttentionDismissal>();
  const add = (provider: string, accountId: string, code: string): void => {
    legs.set(`${provider}:${accountId}:${code}`, { slotId: slot.id, provider, accountId, code });
  };
  for (const failure of visibleFailures(slot.providerFailures, slot.userNotices)) {
    add(failure.provider, failure.accountId, failure.code);
  }
  if (slot.userNotices !== undefined) {
    for (const notice of slot.userNotices) {
      add(notice.provider, notice.accountId, notice.code);
    }
  }
  if (legs.size === 0) return [{ slotId: slot.id, ...SLOT_DISMISSAL }];
  return [...legs.values()];
}

interface AttentionRowProps {
  slot: ScheduledSlot;
  facts: RowFacts;
  retrying: boolean;
  retryFailed: boolean;
  onRetry: () => void;
  dismissing: boolean;
  dismissFailed: boolean;
  onDismiss: () => void;
  selected: boolean;
  onToggleSelect: () => void;
}

function AttentionRow({ slot, facts, retrying, retryFailed, onRetry, dismissing, dismissFailed, onDismiss, selected, onToggleSelect }: AttentionRowProps) {
  const { t } = useI18n();
  const title = slot.title ?? t('posts.unknownTitle');
  const notices = slot.userNotices;
  const failures = visibleFailures(slot.providerFailures, notices);
  const mustReconnect = notices?.some((notice) => RECONNECT_CODES.has(notice.code)) === true;
  const canRetry = slot.status === 'failed' && !mustReconnect;
  const unexplained = failures.length === 0 && (notices === undefined || notices.length === 0);
  return (
    <li data-testid="attention-row" className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex min-w-0 items-start gap-3">
        <input
          type="checkbox"
          data-testid="attention-select"
          aria-label={t('home.notificationsSelectRow')}
          checked={selected}
          onChange={onToggleSelect}
          className="mt-1 size-4 shrink-0 accent-ink"
        />
        <SlotThumb media={slot.media} />
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-base leading-snug font-medium text-ink">
            <Link href={`/posts/${slot.id}`} className="inline min-h-0 hover:underline">{title}</Link>
          </h3>
          {failures.map((failure) => (
            <p key={`${failure.provider}:${failure.accountId}:${failure.code}`} className="mt-1 text-sm text-destructive">
              {failureCopy(t, failure)}
            </p>
          ))}
          {unexplained && (
            <p className="mt-1 text-sm text-destructive">
              {t(slot.status === 'expired' ? 'posts.cardExpired' : 'posts.cardFailedPermanent')}
            </p>
          )}
          <PublishAccountNotices userNotices={notices} compact />
          <RowMeta facts={facts} />
          {retryFailed && <InlineFieldError message={t('posts.retryError')} />}
          {dismissFailed && <InlineFieldError message={t('home.markHandledError')} />}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2 pl-7">
        {mustReconnect && (
          <Button asChild size="sm"><Link href="/personas#networks">{t('home.fixReconnect')}</Link></Button>
        )}
        {canRetry && (
          <Button type="button" size="sm" disabled={retrying} onClick={onRetry}>
            <RotateCcw aria-hidden />
            {t('posts.retryButton')}
          </Button>
        )}
        {!mustReconnect && !canRetry && (
          <Button asChild size="sm" variant="outline"><Link href={`/posts/${slot.id}`}>{t('home.openPost')}</Link></Button>
        )}
        <Button type="button" size="sm" variant="outline" disabled={dismissing} onClick={onDismiss} data-testid="attention-dismiss">
          <Check aria-hidden />
          {t('home.markHandled')}
        </Button>
      </div>
    </li>
  );
}

function NoticeRow({ notice, failed, onSeen }: { notice: CommentNotice; failed: boolean; onSeen: () => void }) {
  const { t } = useI18n();
  return (
    <li data-testid="comment-notice" className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <h3 className="line-clamp-2 text-base leading-snug font-medium text-ink">
          <Link href={`/posts/${notice.postId}`} className="inline min-h-0 hover:underline">{notice.title ?? t('posts.unknownTitle')}</Link>
        </h3>
        <p className="mt-1.5 flex items-center gap-2 text-sm text-muted-text [&_svg]:size-4">
          <ProviderIcon provider={notice.provider} />
          {notice.count === 1 ? t('home.commentsHeadlineOne') : t('home.commentsHeadlineMany', { count: notice.count })}
        </p>
        {failed && <InlineFieldError message={t('home.commentsSeenError')} />}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {notice.url !== null && (
          <Button asChild size="sm">
            <a href={notice.url} target="_blank" rel="noopener noreferrer" onClick={onSeen}>
              <ExternalLink aria-hidden />
              {t('home.commentsOpen', { network: PROVIDER_LABELS[notice.provider] })}
            </a>
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={onSeen}>
          <Check aria-hidden />
          {t('home.commentsSeen')}
        </Button>
      </div>
    </li>
  );
}

function rowFacts(slot: ScheduledSlot, joins: PostJoins, removedLabel: string): RowFacts {
  const schedule = slot.schedule;
  if (schedule === undefined || schedule === null) return { personaName: null, providers: [] };
  const personaName = schedule.personaId === null || joins.isLoading ? null : joins.personaNameById.get(schedule.personaId) ?? removedLabel;
  return { personaName, providers: schedule.providers.filter(isSocialProvider) };
}

interface NotificationsBellProps {
  slots: ScheduledSlot[];
  joins: PostJoins;
  notices: CommentNotice[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function NotificationsBell({ slots, joins, notices, open, onOpenChange }: NotificationsBellProps) {
  const { t } = useI18n();
  const retry = useRetrySlotMutation();
  const dismiss = useDismissAttentionMutation();
  const seen = useCommentSeenMutation();
  const badgeCount = slots.length + notices.length;
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const selectedSlots = slots.filter((slot) => selectedIds.has(slot.id));
  const allSelected = slots.length > 0 && selectedSlots.length === slots.length;

  const toggleSlot = (slotId: string): void => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(slotId)) next.delete(slotId);
      else next.add(slotId);
      return next;
    });
  };
  const toggleAll = (): void => {
    setSelectedIds(allSelected ? new Set() : new Set(slots.map((slot) => slot.id)));
  };
  const dismissSelected = (): void => {
    dismiss.mutate(selectedSlots.flatMap(dismissalsForSlot), { onSuccess: () => setSelectedIds(new Set()) });
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('home.notifications')}
          data-testid="notifications-trigger"
          className="relative size-10 shrink-0 rounded-full hover:bg-sunken"
        >
          <Bell aria-hidden className="size-5" />
          {badgeCount > 0 && (
            <span
              data-testid="notifications-badge"
              className="absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-xs font-semibold text-white tabular-nums"
            >
              {badgeCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={8} className="w-96 rounded-2xl p-0" data-testid="notifications-panel" aria-label={t('home.notifications')}>
        <div className="flex items-center gap-3 border-b border-hairline px-4 py-3">
          <h2 className="min-w-0 flex-1 text-base font-semibold text-ink">{t('home.notifications')}</h2>
        </div>
        <div className="max-h-[60vh] overflow-y-auto px-4 py-2">
          {badgeCount === 0 ? (
            <p className="py-6 text-sm text-muted-text">{t('home.notificationsEmpty')}</p>
          ) : (
            <>
              {slots.length > 0 && (
                <section aria-label={t('home.notificationsProblems')} data-testid="notifications-problems">
                  <div className="flex items-center gap-3 pt-2">
                    <h3 className="min-w-0 flex-1 text-sm font-semibold text-destructive">{t('home.notificationsProblems')}</h3>
                    <label className="flex shrink-0 items-center gap-2 text-sm text-muted-text">
                      <input
                        type="checkbox"
                        data-testid="notifications-select-all"
                        checked={allSelected}
                        onChange={toggleAll}
                        className="size-4 accent-ink"
                      />
                      {t('home.notificationsSelectAll')}
                    </label>
                  </div>
                  <ul className="divide-y divide-hairline">
                    {slots.map((slot) => (
                      <AttentionRow
                        key={slot.id}
                        slot={slot}
                        facts={rowFacts(slot, joins, t('posts.personaFallback'))}
                        retrying={retry.isPending && retry.variables === slot.id}
                        retryFailed={retry.isError && retry.variables === slot.id}
                        onRetry={() => retry.mutate(slot.id)}
                        dismissing={dismiss.isPending && dismiss.variables?.some((item) => item.slotId === slot.id) === true}
                        dismissFailed={dismiss.isError && dismiss.variables?.some((item) => item.slotId === slot.id) === true}
                        onDismiss={() => dismiss.mutate(dismissalsForSlot(slot))}
                        selected={selectedIds.has(slot.id)}
                        onToggleSelect={() => toggleSlot(slot.id)}
                      />
                    ))}
                  </ul>
                  {selectedSlots.length > 0 && (
                    <div className="py-3">
                      <Button type="button" size="sm" disabled={dismiss.isPending} onClick={dismissSelected} data-testid="notifications-bulk-dismiss" className="w-full">
                        <Check aria-hidden />
                        {t('home.markSelected', { count: selectedSlots.length })}
                      </Button>
                    </div>
                  )}
                </section>
              )}
              {notices.length > 0 && (
                <section aria-label={t('home.notificationsComments')} data-testid="notifications-comments" className={slots.length > 0 ? 'border-t border-hairline' : undefined}>
                  <h3 className="pt-4 text-sm font-semibold text-ink">{t('home.notificationsComments')}</h3>
                  <ul className="divide-y divide-hairline">
                    {notices.map((notice) => (
                      <NoticeRow
                        key={notice.id}
                        notice={notice}
                        failed={seen.isError && seen.variables === notice.id}
                        onSeen={() => seen.mutate(notice.id)}
                      />
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function NotificationsPanel() {
  const [open, setOpen] = useState(false);
  const joins = usePostJoins(open);
  const loadedNotices = useCommentNoticesQuery().data;
  const notices = loadedNotices === undefined ? NO_NOTICES : loadedNotices;
  const [now] = useState(() => new Date());
  const range = useMemo(() => homeRange(now), [now]);
  const query = useScheduleRangeQuery(range.key, range.from, range.to, true);
  const slots = query.data?.slots;
  const attention = useMemo(
    () => (slots === undefined ? [] : attentionSlots(slots, now, query.data?.dismissals)),
    [slots, query.data?.dismissals, now],
  );
  return <NotificationsBell slots={attention} joins={joins} notices={notices} open={open} onOpenChange={setOpen} />;
}
