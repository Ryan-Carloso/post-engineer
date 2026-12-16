'use client';

import type { ReactNode } from 'react';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { AccountsSkeleton } from './accounts-skeleton';
import AccountCard from '@/components/account-card';
import {
  useInstagramAccountsQuery,
  useLinkedinAccountsQuery,
  useSocialAccountsQuery,
  useThreadsAccountsQuery,
  useFacebookAccountsQuery,
  useYouTubeAccountsQuery,
} from '@/lib/api';
import { useAccountListErrorTelemetry } from '@/lib/account-card-telemetry';
import {
  BlueskyAccountsSection,
  RumbleAccountsSection,
} from './credential-accounts-sections';
import { usePinterestAccountsQuery } from '@/lib/pinterest-accounts';
import { useFanvueAccountsQuery } from '@/lib/fanvue-accounts';
import { useKickAccountsQuery } from '@/lib/kick-accounts';
import { useUploadStore } from '@/lib/store';
import { useYouTubeOAuth } from '@/lib/oauth/google-handler';
import { useInstagramOAuth } from '@/lib/oauth/instagram-handler';
import { useLinkedInOAuth } from '@/lib/oauth/linkedin-handler';
import { useThreadsOAuth } from '@/lib/oauth/threads-handler';
import { useFacebookOAuth } from '@/lib/oauth/facebook-handler';
import { usePinterestOAuth } from '@/lib/oauth/pinterest-handler';
import { useFanvueOAuth } from '@/lib/oauth/fanvue-handler';
import { useKickOAuth } from '@/lib/oauth/kick-handler';
import { useI18n } from '@/lib/i18n/provider';
import { whatsappUrl } from '@/lib/public-links';
import { AccountsHeader } from './accounts-header';
import type { OAuthConnectProvider } from '@/lib/contracts/providers';
import { ProviderAccountsSection, storedLabelOrigin, storedName, type StoredNameAccount } from './provider-accounts-section';
import { ThreespeakAccountsSection } from './threespeak-accounts-section';
import { TelegramAccountsSection } from './telegram-accounts-section';
import { useOAuthConnect } from './use-oauth-connect';

export default function AccountsPage(): React.ReactElement {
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

function MetaRestrictedNotice(): ReactNode {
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

function YoutubeAccountsSection(): ReactNode {
  const oauth = useYouTubeOAuth();
  const connect = useOAuthConnect('youtube', oauth);
  const selectedIds = useUploadStore((state) => state.selectedAccountIds.youtube);
  const toggle = useUploadStore((state) => state.toggleSelectedAccount);
  return (
    <ProviderAccountsSection
      provider="youtube"
      labelKey="accounts.youtubeLabel"
      descriptionKey="accounts.youtubeDescription"
      query={useYouTubeAccountsQuery()}
      renderAccount={(account, onDisconnect) => <AccountCard key={account.recordId} type="youtube" name={account.channelName} email={account.email} thumbnail={account.thumbnail} customUrl={account.customUrl} onSelect={() => toggle('youtube', account.channelId)} selected={selectedIds.includes(account.channelId)} error={account.status === 'error'} onReconnect={connect.reconnect} showDisconnect onDisconnect={() => onDisconnect(account.channelId, account.channelName)} />}
      onConnect={connect.onConnect}
      connectError={connect.connectError}
      connectDisabled={connect.connectDisabled}
      unavailableMessage={connect.unavailableMessage}
    />
  );
}

function InstagramAccountsSection(): ReactNode {
  const oauth = useInstagramOAuth();
  const connect = useOAuthConnect('instagram', oauth);
  const selectedIds = useUploadStore((state) => state.selectedAccountIds.instagram);
  const toggle = useUploadStore((state) => state.toggleSelectedAccount);
  return (
    <ProviderAccountsSection
      provider="instagram"
      labelKey="accounts.instagramLabel"
      descriptionKey="accounts.instagramDescription"
      query={useInstagramAccountsQuery()}
      renderAccount={(account, onDisconnect) => <AccountCard key={account.recordId} type="instagram" name={`@${account.username}`} storedDisplayName={account.name} thumbnail={account.profilePictureUrl} onSelect={() => toggle('instagram', account.igUserId)} selected={selectedIds.includes(account.igUserId)} error={account.status === 'error'} onReconnect={connect.reconnect} showDisconnect onDisconnect={() => onDisconnect(account.igUserId, `@${account.username}`)} />}
      onConnect={connect.onConnect}
      connectError={connect.connectError}
      connectDisabled={connect.connectDisabled}
      unavailableMessage={connect.unavailableMessage}
    />
  );
}

function LinkedinAccountsSection(): ReactNode {
  const oauth = useLinkedInOAuth();
  const connect = useOAuthConnect('linkedin', oauth);
  return (
    <ProviderAccountsSection
      provider="linkedin"
      labelKey="accounts.linkedinLabel"
      descriptionKey="accounts.linkedinDescription"
      query={useLinkedinAccountsQuery()}
      renderAccount={(account, onDisconnect) => <LinkedinAccountCard key={account.recordId} name={account.accountName || account.providerAccountId} thumbnail={account.profilePictureUrl} storedDisplayName={account.accountMetadata?.name ?? undefined} labelOrigin={account.accountName ? 'stored' : 'provider_id'} isOrganization={account.providerAccountId.startsWith('urn:li:organization:')} error={account.status === 'error'} onReconnect={connect.reconnect} showDisconnect onDisconnect={() => onDisconnect(account.providerAccountId, account.accountName || account.providerAccountId)} />}
      onConnect={connect.onConnect}
      connectError={connect.connectError}
      connectDisabled={connect.connectDisabled}
      unavailableMessage={connect.unavailableMessage}
    />
  );
}

interface StoredOAuthAccount extends StoredNameAccount {
  status?: string;
  profilePictureUrl?: string;
}

function StoredOAuthAccountsSection<Account extends StoredOAuthAccount>({ provider, query, oauth }: { provider: OAuthConnectProvider; query: Parameters<typeof ProviderAccountsSection<Account>>[0]['query']; oauth: { startOAuth: () => Promise<void>; error: string | null; isLoading: boolean } }): ReactNode {
  const connect = useOAuthConnect(provider, oauth);
  return (
    <ProviderAccountsSection
      provider={provider}
      labelKey={`accounts.${provider}Label`}
      descriptionKey={`accounts.${provider}Description`}
      query={query}
      renderAccount={(account, onDisconnect) => <AccountCard key={account.recordId} type={provider} name={storedName(account)} labelOrigin={storedLabelOrigin(account)} thumbnail={account.profilePictureUrl} error={account.status === 'error'} onReconnect={connect.reconnect} showDisconnect onDisconnect={() => onDisconnect(account.providerAccountId, storedName(account))} />}
      onConnect={connect.onConnect}
      connectError={connect.connectError}
      connectDisabled={connect.connectDisabled}
      unavailableMessage={connect.unavailableMessage}
    />
  );
}

function ThreadsAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="threads" query={useThreadsAccountsQuery()} oauth={useThreadsOAuth()} />;
}

function FacebookAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="facebook" query={useFacebookAccountsQuery()} oauth={useFacebookOAuth()} />;
}

function PinterestAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="pinterest" query={usePinterestAccountsQuery()} oauth={usePinterestOAuth()} />;
}

function FanvueAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="fanvue" query={useFanvueAccountsQuery()} oauth={useFanvueOAuth()} />;
}

function KickAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="kick" query={useKickAccountsQuery()} oauth={useKickOAuth()} />;
}

function LinkedinAccountCard({ name, thumbnail, storedDisplayName, labelOrigin, isOrganization, showDisconnect, onDisconnect, error, onReconnect }: { name: string; thumbnail?: string; storedDisplayName?: string; labelOrigin?: 'stored' | 'provider_id'; isOrganization: boolean; showDisconnect?: boolean; onDisconnect?: () => void; error?: boolean; onReconnect?: () => void }): ReactNode {
  const { t } = useI18n();
  return <div className="relative"><AccountCard type="linkedin" name={name} thumbnail={thumbnail} storedDisplayName={storedDisplayName} labelOrigin={labelOrigin} showDisconnect={showDisconnect} onDisconnect={onDisconnect} error={error} onReconnect={onReconnect} /><span className="absolute top-2 right-2 rounded border border-info/30 bg-info-soft px-1.5 py-0.5 text-[10px] font-semibold text-info">{t(isOrganization ? 'accounts.pageBadge' : 'accounts.memberBadge')}</span></div>;
}


