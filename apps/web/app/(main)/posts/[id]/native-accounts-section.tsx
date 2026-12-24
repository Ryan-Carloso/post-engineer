'use client';

import { PROVIDER_LABELS } from '@/lib/account-options';
import { useNativeResyncMutation } from '@/lib/api-native-resync';
import { formatDateTime } from '@/lib/format-datetime';
import { useI18n } from '@/lib/i18n/provider';
import { InlineFieldError } from '@/components/ui/form-field';
import type { NativeAccountSummary } from '@/lib/native/accounts';
import { nativeEventTimes } from '@/lib/native/types';
import { SectionLabel } from '@/components/ui/section-label';
import { Button } from '@/components/ui/button';

type StatusKey =
  | 'posts.nativeScheduled'
  | 'posts.nativePublished'
  | 'posts.nativeOutOfSync'
  | 'posts.nativeCheck';

const STATUS_KEY: Record<NativeAccountSummary['status'], StatusKey> = {
  scheduled: 'posts.nativeScheduled',
  confirmed: 'posts.nativePublished',
  out_of_sync: 'posts.nativeOutOfSync',
  cancelled: 'posts.nativeCheck',
  unknown: 'posts.nativeCheck',
};

function isLocked(publishAt: string, now: Date): boolean {
  const times = nativeEventTimes(publishAt, now);
  return times !== null && now.getTime() >= times.freezeAt.getTime();
}

const NativeAccountRow = ({
  slotId,
  account,
  timezone,
  locale,
}: {
  slotId: string;
  account: NativeAccountSummary;
  timezone: string;
  locale: 'pt' | 'en';
}) => {
  const { t } = useI18n();
  const network = PROVIDER_LABELS[account.provider];
  const testId = `${account.provider}-${account.accountId}`;
  const statusKey = STATUS_KEY[account.status];
  const statusVars: Record<string, string> = { network };
  if (account.status === 'scheduled') statusVars.time = formatDateTime(account.publishAt, locale, timezone);
  if (account.status === 'out_of_sync') {
    statusVars.reason = account.outOfSyncReason ?? t('posts.nativeOutOfSyncReason');
  }

  return (
    <li
      data-testid={`native-account-${testId}`}
      className="rounded-xl bg-card px-3.5 py-3 text-sm text-primary"
    >
      <p className="font-semibold">{account.accountLabel}</p>
      <p className="mt-1 text-muted-foreground">{t(statusKey, statusVars)}</p>
      {isLocked(account.publishAt, new Date()) ? (
        <p data-testid={`native-locked-${testId}`} className="mt-2 text-xs text-muted-foreground">
          {t('posts.nativeLocked', { network })}
        </p>
      ) : (
        <NativeAccountActions slotId={slotId} account={account} network={network} testId={testId} />
      )}
    </li>
  );
};

const NativeAccountActions = ({
  slotId,
  account,
  network,
  testId,
}: {
  slotId: string;
  account: NativeAccountSummary;
  network: string;
  testId: string;
}) => {
  const { t } = useI18n();
  const resync = useNativeResyncMutation(slotId);
  if (account.status !== 'out_of_sync') return null;
  if (!account.canResync) {
    if (account.remoteUrl === null) return null;
    return (
      <a
        href={account.remoteUrl}
        target="_blank"
        rel="noopener noreferrer"
        data-testid={`native-open-${testId}`}
        className="mt-2 inline-block rounded-full bg-secondary px-4 py-2 text-sm font-bold text-primary hover:bg-sunken"
      >
        {t('posts.nativeOpen', { network })}
      </a>
    );
  }
  return (
    <>
      <Button variant="ghost"
        type="button"
        data-testid={`native-resync-${testId}`}
        disabled={resync.isPending}
        onClick={() => resync.mutate({ provider: account.provider, accountId: account.accountId })}
        className="mt-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-on-ink hover:bg-accent-hover disabled:opacity-50"
      >
        {resync.isPending ? t('posts.nativeResyncPending') : t('posts.nativeResync', { network })}
      </Button>
      {resync.isError && (
        <InlineFieldError data-testid={`native-resync-error-${testId}`} message={t('posts.nativeResyncError', { network })} />
      )}
    </>
  );
};

export const NativeAccountsSection = ({
  slotId,
  nativeAccounts,
  timezone,
  locale,
}: {
  slotId: string;
  nativeAccounts: readonly NativeAccountSummary[];
  timezone: string;
  locale: 'pt' | 'en';
}) => {
  const { t } = useI18n();
  if (nativeAccounts.length === 0) return null;

  return (
    <section aria-label={t('posts.nativeAccountsLabel')} data-testid="native-accounts-section" className="mt-6">
      <SectionLabel>{t('posts.nativeAccountsLabel')}</SectionLabel>
      <ul className="mt-3 space-y-3">
        {nativeAccounts.map((account) => (
          <NativeAccountRow
            key={`${account.provider}:${account.accountId}`}
            slotId={slotId}
            account={account}
            timezone={timezone}
            locale={locale}
          />
        ))}
      </ul>
    </section>
  );
};
