'use client';

import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { ProviderIcon } from '@/components/provider-icon';
import type { MuteChange } from '@/lib/api-attention-mute';
import { attentionCauseKey, type AttentionMute, type MutableAttentionCode } from '@/lib/attention-mutes';
import { isSocialProvider } from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import { providerLabel } from '@/lib/publish-user-notice';
import { COMPACT_BUTTON } from './attention-list';

export const MUTED_REASON_KEYS = {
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
  const failedKey = failed === null || failed.muted ? null : attentionCauseKey(failed.cause);
  return (
    <ul className="divide-y divide-hairline">
      {mutes.map((mute) => {
        const key = attentionCauseKey(mute);
        return (
          <li key={key} data-testid="muted-alert" className="px-4 py-3">
            <div className="flex items-center gap-3 [&_svg]:shrink-0">
              {isSocialProvider(mute.provider) && <ProviderIcon provider={mute.provider} />}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink">{mute.accountName === null ? providerLabel(mute.provider) : mute.accountName}</p>
                <p className="text-xs text-muted-text">{t(MUTED_REASON_KEYS[mute.code])}</p>
              </div>
              <Button type="button" size="sm" variant="outline" className={COMPACT_BUTTON} onClick={() => onUnmute(mute)}>{t('home.unmute')}</Button>
            </div>
            {failedKey === key && <InlineFieldError message={t('home.muteError')} />}
          </li>
        );
      })}
    </ul>
  );
}
