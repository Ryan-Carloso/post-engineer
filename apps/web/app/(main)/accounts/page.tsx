'use client';

import type { ReactNode } from 'react';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { useSocialAccountsQuery } from '@/lib/api';
import { useAccountListErrorTelemetry } from '@/lib/account-card-telemetry';
import { AccountsFrame } from './accounts-frame';
import { useI18n } from '@/lib/i18n/provider';
import {
  BloggerAccountsSection,
  BlueskyAccountsSection,
  DevtoAccountsSection,
  FacebookAccountsSection,
  FanvueAccountsSection,
  HashnodeAccountsSection,
  InstagramAccountsSection,
  KickAccountsSection,
  LinkedinAccountsSection,
  MastodonAccountsSection,
  PinterestAccountsSection,
  RumbleAccountsSection,
  TelegramAccountsSection,
  GhostAccountsSection,
  ThreadsAccountsSection,
  ThreespeakAccountsSection,
  TumblrAccountsSection,
  WordpressAccountsSection,
  YoutubeAccountsSection,
} from './provider-sections';

export default function AccountsPage(): ReactNode {
  const { t } = useI18n();
  const accountsQuery = useSocialAccountsQuery();
  useAccountListErrorTelemetry(accountsQuery.error?.message ?? null);
  const loaded = accountsQuery.data !== undefined || accountsQuery.isError;
  return (
    <AccountsFrame>
      <DeferredLoading loading={!loaded} label={t('accounts.loading')}>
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
          <TumblrAccountsSection />
          <ThreespeakAccountsSection />
          <RumbleAccountsSection />
          <TelegramAccountsSection />
          <GhostAccountsSection />
          <WordpressAccountsSection />
          <BloggerAccountsSection />
          <MastodonAccountsSection />
          <DevtoAccountsSection />
          <HashnodeAccountsSection />
        </main>
      </DeferredLoading>
    </AccountsFrame>
  );
}
