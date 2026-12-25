'use client';

import type { ReactNode } from 'react';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { useSocialAccountsQuery } from '@/lib/api';
import { useAccountListErrorTelemetry } from '@/lib/account-card-telemetry';
import type { AccountProvider } from '@/lib/contracts/providers';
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

const SECTIONS: readonly { provider: AccountProvider; Section: () => ReactNode }[] = [
  { provider: 'youtube', Section: YoutubeAccountsSection },
  { provider: 'instagram', Section: InstagramAccountsSection },
  { provider: 'bluesky', Section: BlueskyAccountsSection },
  { provider: 'linkedin', Section: LinkedinAccountsSection },
  { provider: 'threads', Section: ThreadsAccountsSection },
  { provider: 'facebook', Section: FacebookAccountsSection },
  { provider: 'pinterest', Section: PinterestAccountsSection },
  { provider: 'fanvue', Section: FanvueAccountsSection },
  { provider: 'kick', Section: KickAccountsSection },
  { provider: 'tumblr', Section: TumblrAccountsSection },
  { provider: '3speak', Section: ThreespeakAccountsSection },
  { provider: 'rumble', Section: RumbleAccountsSection },
  { provider: 'telegram', Section: TelegramAccountsSection },
  { provider: 'ghost', Section: GhostAccountsSection },
  { provider: 'wordpress', Section: WordpressAccountsSection },
  { provider: 'blogger', Section: BloggerAccountsSection },
  { provider: 'mastodon', Section: MastodonAccountsSection },
  { provider: 'devto', Section: DevtoAccountsSection },
  { provider: 'hashnode', Section: HashnodeAccountsSection },
];

export default function AccountsPage(): ReactNode {
  const { t } = useI18n();
  const accountsQuery = useSocialAccountsQuery();
  useAccountListErrorTelemetry(accountsQuery.error?.message ?? null);
  const loaded = accountsQuery.data !== undefined || accountsQuery.isError;
  const connected = new Set(accountsQuery.data?.accounts.map((account) => account.provider));
  const connectedSections = SECTIONS.filter(({ provider }) => connected.has(provider));
  const availableSections = SECTIONS.filter(({ provider }) => !connected.has(provider));
  return (
    <AccountsFrame>
      <DeferredLoading loading={!loaded} label={t('accounts.loading')}>
        <main className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
          {connectedSections.map(({ provider, Section }) => <Section key={provider} />)}
          {connectedSections.length > 0 && availableSections.length > 0 ? (
            <h2 key="available" className="col-span-full mt-4 text-base font-semibold text-ink">
              {t('accounts.availableTitle')}
            </h2>
          ) : null}
          {availableSections.map(({ provider, Section }) => <Section key={provider} />)}
        </main>
      </DeferredLoading>
    </AccountsFrame>
  );
}
