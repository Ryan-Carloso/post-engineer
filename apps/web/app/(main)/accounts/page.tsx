'use client';

import type { ReactNode } from 'react';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { MetaNotice } from '@/components/ui/meta-notice';
import { whatsappUrl } from '@/lib/public-links';
import { AccountsSkeleton } from './accounts-skeleton';
import { useSocialAccountsQuery } from '@/lib/api';
import { useAccountListErrorTelemetry } from '@/lib/account-card-telemetry';
import {
  BlueskyAccountsSection,
  RumbleAccountsSection,
} from './credential-accounts-sections';
import { AccountsHeader } from './accounts-header';
import { useI18n } from '@/lib/i18n/provider';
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

export default function AccountsPage(): ReactNode {
  const { t } = useI18n();
  const accountsQuery = useSocialAccountsQuery();
  useAccountListErrorTelemetry(accountsQuery.error?.message ?? null);
  const loaded = accountsQuery.data !== undefined || accountsQuery.isError;
  return (
    <BoneyardSkeleton name="accounts" loading={!loaded} fallback={<AccountsSkeleton />}>
      {loaded ? (
        <div className="mx-auto flex w-full max-w-375 flex-col gap-5 lg:gap-6">
          <AccountsHeader />
          <MetaNotice testId="meta-restricted-notice" title={t('accounts.metaRestrictedTitle')} hint={t('accounts.metaRestrictedHint')} linkLabel="WhatsApp" href={whatsappUrl()} />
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
