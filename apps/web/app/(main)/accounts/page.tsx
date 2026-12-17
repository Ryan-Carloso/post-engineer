'use client';

import type { ReactNode } from 'react';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { AccountsSkeleton } from './accounts-skeleton';
import { useSocialAccountsQuery } from '@/lib/api';
import { useAccountListErrorTelemetry } from '@/lib/account-card-telemetry';
import {
  BlueskyAccountsSection,
  RumbleAccountsSection,
} from './credential-accounts-sections';
import { AccountsHeader } from './accounts-header';
import { useI18n } from '@/lib/i18n/provider';
import { whatsappUrl } from '@/lib/public-links';
import {
  FacebookAccountsSection,
  FanvueAccountsSection,
  InstagramAccountsSection,
  KickAccountsSection,
  LinkedinAccountsSection,
  PinterestAccountsSection,
  ThreadsAccountsSection,
  YoutubeAccountsSection,
} from './provider-sections';
import { ThreespeakAccountsSection } from './threespeak-accounts-section';
import { TelegramAccountsSection } from './telegram-accounts-section';

export function MetaRestrictedNotice(): ReactNode {
  const { t } = useI18n();
  return (
    <div data-testid="meta-restricted-notice" className="rounded-2xl bg-warning-soft px-4 py-3 ring-1 ring-hairline">
      <p className="text-sm font-semibold text-warning">{t('accounts.metaRestrictedTitle')}</p>
      <p className="mt-1 text-sm text-ink-soft">
        {t('accounts.metaRestrictedHint')}{' '}
        <a href={whatsappUrl()} target="_blank" rel="noreferrer" className="font-semibold underline">
          WhatsApp
        </a>
      </p>
    </div>
  );
}

export default function AccountsPage(): ReactNode {
  const accountsQuery = useSocialAccountsQuery();
  useAccountListErrorTelemetry(accountsQuery.error?.message ?? null);
  const loaded = accountsQuery.data !== undefined || accountsQuery.isError;
  return (
    <BoneyardSkeleton name="accounts" loading={!loaded} fallback={<AccountsSkeleton />}>
      {loaded ? (
        <div className="mx-auto flex w-full max-w-375 flex-col gap-5 lg:gap-6">
          <AccountsHeader />
          <MetaRestrictedNotice />
          <main className="flex flex-col gap-5 lg:gap-6">
            <YoutubeAccountsSection />
            <InstagramAccountsSection />
            <BlueskyAccountsSection />
            <LinkedinAccountsSection />
            <ThreadsAccountsSection />
            <FacebookAccountsSection />
            <PinterestAccountsSection />
            <FanvueAccountsSection />
            <KickAccountsSection />
            <ThreespeakAccountsSection />
            <RumbleAccountsSection />
            <TelegramAccountsSection />
          </main>
        </div>
      ) : null}
    </BoneyardSkeleton>
  );
}
