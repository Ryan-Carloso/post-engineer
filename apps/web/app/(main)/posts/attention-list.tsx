'use client';

import Link from 'next/link';
import { BellOff, Check } from 'lucide-react';
import type { AttentionDismissal, ScheduledSlot } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { ProviderIcon } from '@/components/provider-icon';
import { useDismissAttentionMutation } from '@/lib/api-attention-dismiss';
import { useRetrySlotMutation } from '@/lib/api-slot-retry';
import type { MuteChange } from '@/lib/api-attention-mute';
import { attentionCauseKey, mutableCauses, type AttentionCause } from '@/lib/attention-mutes';
import { isSocialProvider } from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import { providerLabel } from '@/lib/publish-user-notice';
import type { PostJoins } from './post-joins';
import { noticeText } from './publish-user-notice';
import { SlotThumb } from './slot-thumb';
import { SLOT_DISMISSAL, slotLegs } from './home-days';
import { failureCopy, visibleFailures } from './[id]/post-failure-notice';

const RECONNECT_CODES: ReadonlySet<string> = new Set(['token_expired', 'token_missing', 'disconnected', 'insufficient_scopes']);
const MAX_ICONS = 4;

export const COMPACT_BUTTON = 'h-8 min-h-0 px-2.5 text-xs pointer-coarse:min-h-11';
export const COMPACT_ICON_BUTTON = 'size-8 min-h-0 text-muted-text pointer-coarse:size-11';

function dismissalsForSlot(slot: ScheduledSlot): AttentionDismissal[] {
  const legs = slotLegs(slot);
  if (legs.length === 0) return [{ slotId: slot.id, ...SLOT_DISMISSAL }];
  return legs.map(({ provider, accountId, code }) => ({ slotId: slot.id, provider, accountId, code }));
}

export function slotPersonaName(slot: ScheduledSlot, joins: PostJoins, removedLabel: string): string | null {
  const personaId = slot.schedule?.personaId;
  if (typeof personaId !== 'string' || joins.isLoading) return null;
  return joins.personaNameById.get(personaId) ?? removedLabel;
}

function useSlotReasons(slot: ScheduledSlot): { key: string; text: string }[] {
  const { t } = useI18n();
  const reasons = visibleFailures(slot.providerFailures, slot.userNotices).map((failure) => ({
    key: attentionCauseKey(failure),
    text: failureCopy(t, failure),
  }));
  if (slot.userNotices !== undefined) {
    for (const notice of slot.userNotices) reasons.push({ key: attentionCauseKey(notice), text: noticeText(t, notice) });
  }
  if (reasons.length > 0) return reasons;
  return [{ key: slot.status, text: t(slot.status === 'expired' ? 'posts.cardExpired' : 'posts.cardFailedPermanent') }];
}

function RowMeta({ slot, joins }: { slot: ScheduledSlot; joins: PostJoins }) {
  const { t } = useI18n();
  if (!slot.schedule) return null;
  const personaName = slotPersonaName(slot, joins, t('posts.personaFallback'));
  const providers = slot.schedule.providers.filter(isSocialProvider);
  return (
    <span className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-text [&_svg]:size-3.5 [&_svg]:shrink-0">
      {providers.slice(0, MAX_ICONS).map((provider) => <ProviderIcon key={provider} provider={provider} />)}
      {providers.length > MAX_ICONS && <span className="tabular-nums">+{providers.length - MAX_ICONS}</span>}
      {personaName !== null && <span className="truncate">{personaName}</span>}
    </span>
  );
}

interface AttentionRowProps {
  slot: ScheduledSlot;
  joins: PostJoins;
  retry: ReturnType<typeof useRetrySlotMutation>;
  dismiss: ReturnType<typeof useDismissAttentionMutation>;
  muteFailed: boolean;
  onMute: (cause: AttentionCause) => void;
}

function AttentionRow({ slot, joins, retry, dismiss, muteFailed, onMute }: AttentionRowProps) {
  const { t } = useI18n();
  const reasons = useSlotReasons(slot);
  const mustReconnect = slot.userNotices?.some((notice) => RECONNECT_CODES.has(notice.code)) === true;
  const canRetry = slot.status === 'failed' && !mustReconnect;
  const dismissesThis = dismiss.variables?.some((item) => item.slotId === slot.id) === true;
  return (
    <li data-testid="attention-row" className="flex min-w-0 items-start gap-3 px-4 py-3">
      <SlotThumb media={slot.media} className="mt-0.5 size-10 rounded-lg" />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm font-medium text-ink">
          <Link href={`/posts/${slot.id}`} className="min-h-0 hover:underline">{slot.title ?? t('posts.unknownTitle')}</Link>
        </h3>
        {reasons.map((reason) => (
          <p key={reason.key} title={reason.text} className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-text">{reason.text}</p>
        ))}
        <RowMeta slot={slot} joins={joins} />
        {mustReconnect && (
          <Button asChild size="sm" variant="outline" className={`mt-2.5 ${COMPACT_BUTTON}`}><Link href="/personas#networks">{t('home.fixReconnect')}</Link></Button>
        )}
        {canRetry && (
          <Button type="button" size="sm" variant="outline" className={`mt-2.5 ${COMPACT_BUTTON}`} disabled={retry.isPending && retry.variables === slot.id} onClick={() => retry.mutate(slot.id)}>
            {t('posts.retryButton')}
          </Button>
        )}
        {retry.isError && retry.variables === slot.id && <InlineFieldError message={t('posts.retryError')} />}
        {dismiss.isError && dismissesThis && <InlineFieldError message={t('home.markHandledError')} />}
        {muteFailed && <InlineFieldError message={t('home.muteError')} />}
      </div>
      <div className="flex shrink-0">
        {mutableCauses(slotLegs(slot)).map((cause) => {
          const label = `${t('home.mute')} ${providerLabel(cause.provider)}`;
          return (
            <Button key={attentionCauseKey(cause)} type="button" size="icon" variant="ghost" aria-label={label} title={label} className={COMPACT_ICON_BUTTON} onClick={() => onMute(cause)} data-testid="attention-mute">
              <BellOff aria-hidden />
            </Button>
          );
        })}
        <Button type="button" size="icon" variant="ghost" aria-label={t('home.markHandled')} title={t('home.markHandled')} className={COMPACT_ICON_BUTTON} disabled={dismiss.isPending && dismissesThis} onClick={() => dismiss.mutate(dismissalsForSlot(slot))} data-testid="attention-dismiss">
          <Check aria-hidden />
        </Button>
      </div>
    </li>
  );
}

interface AttentionListProps {
  slots: readonly ScheduledSlot[];
  joins: PostJoins;
  failedMute: MuteChange | null;
  onMute: (cause: AttentionCause) => void;
}

export function AttentionList({ slots, joins, failedMute, onMute }: AttentionListProps) {
  const { t } = useI18n();
  const retry = useRetrySlotMutation();
  const dismiss = useDismissAttentionMutation();
  if (slots.length === 0) return null;
  const failedKey = failedMute === null || !failedMute.muted ? null : attentionCauseKey(failedMute.cause);
  return (
    <section aria-label={t('home.notificationsNeedsUser')} data-testid="notifications-needs-user">
      <ul className="divide-y divide-hairline">
        {slots.map((slot) => (
          <AttentionRow
            key={slot.id}
            slot={slot}
            joins={joins}
            retry={retry}
            dismiss={dismiss}
            muteFailed={slotLegs(slot).some((leg) => attentionCauseKey(leg) === failedKey)}
            onMute={onMute}
          />
        ))}
      </ul>
      {slots.length > 1 && (
        <div className="border-t border-hairline px-4 py-2">
          <Button type="button" size="sm" variant="ghost" className={`w-full text-muted-text ${COMPACT_BUTTON}`} disabled={dismiss.isPending} onClick={() => dismiss.mutate(slots.flatMap(dismissalsForSlot))} data-testid="notifications-dismiss-all">
            {t('home.markAllHandled')}
          </Button>
        </div>
      )}
    </section>
  );
}
