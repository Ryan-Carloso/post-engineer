'use client';

import { useEffect, useRef, type ReactNode } from 'react';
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

const NETWORKS_HASH = '#networks';

function scrollToNetworks(section: HTMLElement | null): void {
  if (section === null || window.location.hash !== NETWORKS_HASH) return;
  if (typeof section.scrollIntoView === 'function') section.scrollIntoView({ block: 'start' });
}

export function AccountsSection(): ReactNode {
  const { t } = useI18n();
  const sectionRef = useRef<HTMLElement>(null);
  const accountsQuery = useSocialAccountsQuery();
  useAccountListErrorTelemetry(accountsQuery.error?.message ?? null);
  const loaded = accountsQuery.data !== undefined || accountsQuery.isError;
  const connected = new Set(accountsQuery.data?.accounts.map((account) => account.provider));
  const connectedSections = SECTIONS.filter(({ provider }) => connected.has(provider));
  const availableSections = SECTIONS.filter(({ provider }) => !connected.has(provider));

  useEffect(() => {
    if (loaded) scrollToNetworks(sectionRef.current);
  }, [loaded]);

  return (
    <AccountsFrame sectionRef={sectionRef}>
      <DeferredLoading loading={!loaded} label={t('accounts.loading')}>
        <div className="space-y-10">
          {connectedSections.length > 0 && (
            <div className="grid grid-cols-1 items-start gap-x-6 gap-y-8 md:grid-cols-2">
              {connectedSections.map(({ provider, Section }) => <Section key={provider} />)}
            </div>
          )}
          {availableSections.length > 0 && (
            <div>
              {connectedSections.length > 0 && <h3 className="mb-4 text-xl font-semibold tracking-tight text-ink">{t('accounts.availableTitle')}</h3>}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {availableSections.map(({ provider, Section }) => <Section key={provider} />)}
              </div>
            </div>
          )}
        </div>
      </DeferredLoading>
    </AccountsFrame>
  );
}
