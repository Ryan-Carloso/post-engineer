'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Check, RotateCcw, TriangleAlert } from 'lucide-react';
import type { AttentionDismissal, ScheduledSlot } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { ProviderIcon } from '@/components/provider-icon';
import { Card } from '@/components/ui/card';
import { useRetrySlotMutation } from '@/lib/api-slot-retry';
import { useDismissAttentionMutation } from '@/lib/api-attention-dismiss';
import { useI18n } from '@/lib/i18n/provider';
import { isSocialProvider, type SocialProvider } from '@/lib/contracts/providers';
import type { PostJoins } from './post-joins';
import { PublishAccountNotices } from './publish-user-notice';
import { SlotThumb } from './slot-thumb';
import { SLOT_DISMISSAL } from './home-days';
import { failureCopy, visibleFailures } from './[id]/post-failure-notice';

const RECONNECT_CODES: ReadonlySet<string> = new Set(['token_expired', 'token_missing', 'disconnected', 'insufficient_scopes']);
const MAX_ICONS = 4;
const PREVIEW = 3;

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

type DismissLeg = Omit<AttentionDismissal, 'slotId'>;

export function dismissLegsFor(slot: ScheduledSlot): DismissLeg[] {
  const legs = new Map<string, DismissLeg>();
  for (const failure of visibleFailures(slot.providerFailures, slot.userNotices)) {
    legs.set(`${failure.provider}:${failure.accountId}:${failure.code}`, {
      provider: failure.provider,
      accountId: failure.accountId,
      code: failure.code,
    });
  }
  if (slot.userNotices !== undefined) {
    for (const notice of slot.userNotices) {
      legs.set(`${notice.provider}:${notice.accountId}:${notice.code}`, {
        provider: notice.provider,
        accountId: notice.accountId,
        code: notice.code,
      });
    }
  }
  if (legs.size === 0) return [{ ...SLOT_DISMISSAL }];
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
}

function AttentionRow({ slot, facts, retrying, retryFailed, onRetry, dismissing, dismissFailed, onDismiss }: AttentionRowProps) {
  const { t } = useI18n();
  const title = slot.title ?? t('posts.unknownTitle');
  const notices = slot.userNotices;
  const failures = visibleFailures(slot.providerFailures, notices);
  const mustReconnect = notices?.some((notice) => RECONNECT_CODES.has(notice.code)) === true;
  const canRetry = slot.status === 'failed' && !mustReconnect;
  const unexplained = failures.length === 0 && (notices === undefined || notices.length === 0);
  return (
    <li data-testid="attention-row" className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 items-start gap-4">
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
      <div className="flex shrink-0 gap-2 pl-20 sm:pl-0">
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

function rowFacts(slot: ScheduledSlot, joins: PostJoins, removedLabel: string): RowFacts {
  const schedule = joins.scheduleById.get(slot.scheduleId);
  if (schedule === undefined) return { personaName: null, providers: [] };
  const personaName = schedule.personaId === null ? null : joins.personaNameById.get(schedule.personaId) ?? removedLabel;
  return { personaName, providers: schedule.providers.filter(isSocialProvider) };
}

export function AttentionSection({ slots, joins }: { slots: ScheduledSlot[]; joins: PostJoins }) {
  const { t } = useI18n();
  const retry = useRetrySlotMutation();
  const dismiss = useDismissAttentionMutation();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  if (slots.length === 0) return null;
  const shown = expanded ? slots : slots.slice(0, PREVIEW);
  const hidden = slots.length - shown.length;
  return (
    <Card as="section" variant="clipped" padding="none" aria-label={t('home.attention')} data-testid="home-attention" className="mt-6 border-destructive/35">
      <div className="flex items-center gap-3 bg-destructive-soft/50 py-2 pr-2 pl-4 text-destructive">
        <TriangleAlert aria-hidden className="size-5 shrink-0" />
        <h2 className="min-w-0 flex-1 text-base leading-snug font-semibold">
          {slots.length === 1 ? t('home.headlineAttentionOne') : t('home.headlineAttentionMany', { count: slots.length })}
        </h2>
        <Button type="button" variant="outline" className="shrink-0 bg-card text-destructive" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('home.attentionHide') : t('home.attentionShow')}
        </Button>
      </div>
      {open && (
        <div className="p-4 sm:px-5">
          <ul className="divide-y divide-hairline">
            {shown.map((slot) => (
              <AttentionRow
                key={slot.id}
                slot={slot}
                facts={rowFacts(slot, joins, t('posts.personaFallback'))}
                retrying={retry.isPending}
                retryFailed={retry.isError && retry.variables === slot.id}
                onRetry={() => retry.mutate(slot.id)}
                dismissing={dismiss.isPending && dismiss.variables?.slotId === slot.id}
                dismissFailed={dismiss.isError && dismiss.variables?.slotId === slot.id}
                onDismiss={() => dismiss.mutate({ slotId: slot.id, legs: dismissLegsFor(slot) })}
              />
            ))}
          </ul>
          {hidden > 0 && (
            <Button type="button" variant="ghost" size="sm" className="mt-4 text-ink hover:bg-sunken" onClick={() => setExpanded(true)}>
              {t('home.showMore', { count: hidden })}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
