'use client';

import Link from 'next/link';
import { Check } from 'lucide-react';
import type { ScheduledSlot } from '@/lib/api';
import { ProviderIcon } from '@/components/provider-icon';
import { Card } from '@/components/ui/card';
import { isSocialProvider } from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import { SpinnerIcon } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { AttentionCause } from '@/lib/attention-mutes';
import { failureCopy, visibleFailures } from './[id]/post-failure-notice';
import { ownerSlot } from './home-days';
import { PersonaMark } from './persona-mark';
import { formatTime } from './post-card';
import type { PostJoins } from './post-joins';
import { PublishAccountNotices } from './publish-user-notice';
import { slotPersona } from './slot-persona';
import { calendarGroupOf } from './status';

const MAX_ICONS = 4;

function SlotReason({ slot }: { slot: ScheduledSlot }) {
  const { t } = useI18n();
  const failures = visibleFailures(slot.providerFailures, slot.userNotices);
  const hasNotices = slot.userNotices !== undefined && slot.userNotices.length > 0;
  const unexplained = calendarGroupOf(slot.status) === 'failed' && failures.length === 0 && !hasNotices;
  const reasons = failures.map((failure) => ({ key: `${failure.provider}:${failure.accountId}:${failure.code}`, text: failureCopy(t, failure) }));
  if (unexplained) reasons.push({ key: slot.status, text: t(slot.status === 'expired' ? 'posts.cardExpired' : 'posts.cardFailedPermanent') });
  if (reasons.length === 0 && !hasNotices) return null;
  return (
    <div data-testid="week-post-reason">
      {reasons.map((reason) => (
        <p key={reason.key} title={reason.text} className="line-clamp-4 text-xs leading-snug font-medium text-destructive">{reason.text}</p>
      ))}
      <PublishAccountNotices userNotices={slot.userNotices} compact />
      <span className="mt-1.5 inline-block text-xs font-semibold text-destructive underline underline-offset-2">{t('home.openPost')}</span>
    </div>
  );
}

function SlotProgress({ slot, owned }: { slot: ScheduledSlot; owned: boolean }) {
  const { t } = useI18n();
  if (!owned && calendarGroupOf(slot.status) === 'failed') return <span className="text-xs text-muted-text">{t('posts.groupFailed')}</span>;
  if (slot.status === 'publishing' && slot.providerFailures?.some((failure) => failure.status === 'retrying') === true) {
    return <span className="text-xs text-muted-text">{t('home.notificationsRetrying')}</span>;
  }
  if (slot.status === 'published') {
    return <span role="img" aria-label={t('posts.groupPublished')} className="text-success"><Check aria-hidden className="size-4" /></span>;
  }
  if (slot.status === 'publishing') {
    return <span className="flex items-center gap-1 text-xs font-medium text-brand"><SpinnerIcon />{t('home.publishing')}</span>;
  }
  if (slot.status === 'cancelled') return <span className="text-xs text-muted-text">{t('posts.statusCancelled')}</span>;
  return null;
}

export function WeekPostCard({ slot, joins, mutes }: { slot: ScheduledSlot; joins: PostJoins; mutes: readonly AttentionCause[] }) {
  const { t, locale } = useI18n();
  const persona = slotPersona(slot, joins, { none: t('posts.noPersona'), removed: t('posts.personaFallback') });
  const schedule = slot.schedule;
  const providers = schedule === undefined || schedule === null ? [] : schedule.providers.filter(isSocialProvider);
  const owned = ownerSlot(slot, mutes);
  const failed = owned !== null && calendarGroupOf(slot.status) === 'failed';
  const title = slot.title ?? t('posts.unknownTitle');
  return (
    <Link
      href={`/posts/${slot.id}`}
      data-testid="week-post"
      data-status={slot.status}
      className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Card
        padding="none"
        className={cn(
          'flex flex-col gap-2 rounded-xl p-3 shadow-none transition-colors hover:border-ink/40',
          slot.status === 'published' && 'bg-surface',
          failed && 'border-destructive/35 bg-destructive-soft/50 hover:border-destructive/60',
        )}
      >
        <span className="flex items-center justify-between gap-2">
          <time dateTime={slot.slotAt} className="text-xl leading-tight font-semibold tracking-tight whitespace-nowrap text-ink tabular-nums">
            {formatTime(slot.slotAt, locale)}
          </time>
          <span title={persona.name}>
            <PersonaMark persona={persona} size={24} />
            <span className="sr-only">{persona.name}</span>
          </span>
        </span>
        <span title={title} className="line-clamp-2 text-sm leading-snug wrap-break-word text-ink-soft">{title}</span>
        {owned !== null && <SlotReason slot={owned} />}
        <span className="flex min-h-4 flex-wrap items-center justify-between gap-1">
          <span className="flex items-center gap-1.5 [&_svg]:size-3.5">
            {providers.slice(0, MAX_ICONS).map((provider) => <ProviderIcon key={provider} provider={provider} />)}
            {providers.length > MAX_ICONS && <span className="text-xs text-muted-text tabular-nums">+{providers.length - MAX_ICONS}</span>}
          </span>
          <SlotProgress slot={slot} owned={owned !== null} />
        </span>
      </Card>
    </Link>
  );
}
