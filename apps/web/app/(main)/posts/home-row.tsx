'use client';

import Link from 'next/link';
import { RotateCcw } from 'lucide-react';
import type { ScheduledSlot } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { ProviderIcon } from '@/components/provider-icon';
import { SpinnerIcon } from '@/lib/ui';
import { useI18n } from '@/lib/i18n/provider';
import type { SocialProvider } from '@/lib/contracts/providers';
import { formatTime } from './post-card';
import { PublishAccountNotices } from './publish-user-notice';
import { SlotThumb } from './slot-thumb';
import { failureCopy, visibleFailures } from './[id]/post-failure-notice';
import { shownAt } from './home-days';

const RECONNECT_CODES: ReadonlySet<string> = new Set(['token_expired', 'token_missing', 'disconnected', 'insufficient_scopes']);
const MAX_ICONS = 4;

export interface HomeRowFacts {
  personaName: string | null;
  providers: readonly SocialProvider[];
}

function RowMeta({ facts }: { facts: HomeRowFacts }) {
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

export function HomeRow({ slot, facts }: { slot: ScheduledSlot; facts: HomeRowFacts }) {
  const { t, locale } = useI18n();
  const title = slot.title ?? t('posts.unknownTitle');
  return (
    <Link
      href={`/posts/${slot.id}`}
      aria-label={t('posts.cardOpenDetail', { title })}
      data-status={slot.status}
      className="group flex items-center gap-4 rounded-2xl p-2 transition-colors hover:bg-card focus-visible:outline-2 focus-visible:outline-brand"
    >
      <SlotThumb media={slot.media} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-base leading-snug font-medium text-ink">{title}</span>
        <RowMeta facts={facts} />
      </span>
      {slot.status === 'publishing' ? (
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-brand [&_svg]:size-4">
          <SpinnerIcon />
          {t('home.publishing')}
        </span>
      ) : (
        <span className="shrink-0 pr-2 text-sm text-muted-text tabular-nums">{formatTime(shownAt(slot), locale)}</span>
      )}
    </Link>
  );
}

interface AttentionRowProps {
  slot: ScheduledSlot;
  facts: HomeRowFacts;
  retrying: boolean;
  retryFailed: boolean;
  onRetry: () => void;
}

export function AttentionRow({ slot, facts, retrying, retryFailed, onRetry }: AttentionRowProps) {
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
          <h2 className="line-clamp-2 text-base leading-snug font-medium text-ink">
            <Link href={`/posts/${slot.id}`} className="inline min-h-0 hover:underline">{title}</Link>
          </h2>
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
      </div>
    </li>
  );
}
