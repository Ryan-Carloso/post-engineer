'use client';

import Link from 'next/link';
import { BellOff, Check } from 'lucide-react';
import type { ScheduledSlot } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { ProviderIcon } from '@/components/provider-icon';
import { useDismissAttentionMutation } from '@/lib/api-attention-dismiss';
import type { MuteChange } from '@/lib/api-attention-mute';
import { attentionCauseKey, mutableCauses, type AttentionCause } from '@/lib/attention-mutes';
import { isSocialProvider } from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import { providerLabel } from '@/lib/publish-user-notice';
import { COMPACT_BUTTON, COMPACT_ICON_BUTTON, slotPersonaName } from './attention-list';
import { INTL_TAG } from './calendar-days';
import { retryGroups, type RetryGroup } from './home-days';
import { MUTED_REASON_KEYS } from './muted-alerts';
import type { PostJoins } from './post-joins';

interface RetryingGroupProps {
  group: RetryGroup;
  joins: PostJoins;
  muteFailed: boolean;
  onMute: (cause: AttentionCause) => void;
}

function RetryingGroup({ group, joins, muteFailed, onMute }: RetryingGroupProps) {
  const { t, locale } = useI18n();
  const dismiss = useDismissAttentionMutation();
  const { cause, posts } = group;
  const [mutable] = mutableCauses([cause]);
  const time = new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <section data-testid="retrying-group" className="px-4 py-3">
      <div className="flex items-center gap-3 [&_svg]:shrink-0">
        {isSocialProvider(cause.provider) && <ProviderIcon provider={cause.provider} />}
        <h3 className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-ink">{providerLabel(cause.provider)}</span>
          <span className="block text-xs text-muted-text">{t(mutable === undefined ? 'home.retryReasonOther' : MUTED_REASON_KEYS[mutable.code])}</span>
        </h3>
        {mutable !== undefined && (
          <Button type="button" size="sm" variant="outline" className={COMPACT_BUTTON} onClick={() => onMute(mutable)} data-testid="attention-mute">
            <BellOff aria-hidden />
            {t('home.mute')}
          </Button>
        )}
      </div>
      {muteFailed && <InlineFieldError message={t('home.muteError')} />}
      <ul className="mt-2">
        {posts.map(({ slot, nextRetryAt }) => {
          const personaName = slotPersonaName(slot, joins, t('posts.personaFallback'));
          const dismissesThis = dismiss.variables?.some((item) => item.slotId === slot.id) === true;
          return (
            <li key={slot.id} data-testid="retrying-post" className="flex min-w-0 items-center gap-2 py-1">
              <div className="min-w-0 flex-1">
                <Link href={`/posts/${slot.id}`} className="block min-h-0 truncate text-sm text-ink-soft hover:text-ink hover:underline">{slot.title ?? t('posts.unknownTitle')}</Link>
                <span className="flex gap-2 text-xs text-muted-text">
                  {personaName !== null && <span className="truncate">{personaName}</span>}
                  {nextRetryAt !== null && <time dateTime={nextRetryAt} className="shrink-0">{t('home.retryAt', { time: time.format(new Date(nextRetryAt)) })}</time>}
                </span>
                {dismiss.isError && dismissesThis && <InlineFieldError message={t('home.markHandledError')} />}
              </div>
              <Button type="button" size="icon" variant="ghost" aria-label={t('home.markHandled')} title={t('home.markHandled')} className={COMPACT_ICON_BUTTON} disabled={dismiss.isPending && dismissesThis} onClick={() => dismiss.mutate([{ slotId: slot.id, ...cause }])} data-testid="retrying-dismiss">
                <Check aria-hidden />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface RetryingListProps {
  slots: readonly ScheduledSlot[];
  joins: PostJoins;
  failedMute: MuteChange | null;
  onMute: (cause: AttentionCause) => void;
}

export function RetryingList({ slots, joins, failedMute, onMute }: RetryingListProps) {
  const failedKey = failedMute === null || !failedMute.muted ? null : attentionCauseKey(failedMute.cause);
  return (
    <div className="divide-y divide-hairline">
      {retryGroups(slots).map((group) => {
        const key = attentionCauseKey(group.cause);
        return <RetryingGroup key={key} group={group} joins={joins} muteFailed={key === failedKey} onMute={onMute} />;
      })}
    </div>
  );
}
