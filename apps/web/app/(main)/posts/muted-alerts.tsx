'use client';

import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { ProviderIcon } from '@/components/provider-icon';
import type { MuteChange } from '@/lib/api-attention-mute';
import { attentionCauseKey, type AttentionMute, type MutableAttentionCode } from '@/lib/attention-mutes';
import { isSocialProvider } from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import { providerLabel } from '@/lib/publish-user-notice';

const REASON_KEYS = {
  rc_quota: 'home.mutedReasonRcQuota',
  upload_limit: 'home.mutedReasonUploadLimit',
} as const satisfies Record<MutableAttentionCode, string>;

interface MutedAlertsProps {
  mutes: readonly AttentionMute[];
  failed: MuteChange | null;
  onUnmute: (mute: AttentionMute) => void;
}

export function MutedAlerts({ mutes, failed, onUnmute }: MutedAlertsProps) {
  const { t } = useI18n();
  if (mutes.length === 0) return null;
  const failedKey = failed === null || failed.muted ? null : attentionCauseKey(failed.cause);
  return (
    <section aria-label={t('home.mutedTitle')} data-testid="notifications-muted" className="border-t border-hairline">
      <h3 className="pt-4 text-sm font-semibold text-ink">{t('home.mutedTitle')}</h3>
      <ul className="divide-y divide-hairline">
        {mutes.map((mute) => {
          const key = attentionCauseKey(mute);
          return (
            <li key={key} data-testid="muted-alert" className="py-3">
              <div className="flex items-center gap-3 [&_svg]:size-4">
                {isSocialProvider(mute.provider) && <ProviderIcon provider={mute.provider} />}
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate font-medium text-ink">{mute.accountName === null ? providerLabel(mute.provider) : mute.accountName}</p>
                  <p className="text-muted-text">{t(REASON_KEYS[mute.code])}</p>
                </div>
                <Button type="button" size="sm" variant="outline" className="shrink-0" onClick={() => onUnmute(mute)}>
                  <Bell aria-hidden />
                  {t('home.unmute')}
                </Button>
              </div>
              {failedKey === key && <InlineFieldError message={t('home.muteError')} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
