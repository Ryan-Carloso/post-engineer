'use client';

import type { ReactNode } from 'react';
import AccountCard from '@/components/account-card';
import {
  useInstagramAccountsQuery,
  useLinkedinAccountsQuery,
  useThreadsAccountsQuery,
  useFacebookAccountsQuery,
  useYouTubeAccountsQuery,
} from '@/lib/api';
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
import type { OAuthConnectProvider } from '@/lib/contracts/providers';
import { ProviderAccountsSection, storedLabelOrigin, storedName, type StoredNameAccount } from './provider-accounts-section';
import { LinkedinAccountCard } from './linkedin-account-card';
import { useOAuthConnect } from './use-oauth-connect';

export function YoutubeAccountsSection(): ReactNode {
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

export function InstagramAccountsSection(): ReactNode {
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

export function LinkedinAccountsSection(): ReactNode {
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

export function ThreadsAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="threads" query={useThreadsAccountsQuery()} oauth={useThreadsOAuth()} />;
}

export function FacebookAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="facebook" query={useFacebookAccountsQuery()} oauth={useFacebookOAuth()} />;
}

export function PinterestAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="pinterest" query={usePinterestAccountsQuery()} oauth={usePinterestOAuth()} />;
}

export function FanvueAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="fanvue" query={useFanvueAccountsQuery()} oauth={useFanvueOAuth()} />;
}

export function KickAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="kick" query={useKickAccountsQuery()} oauth={useKickOAuth()} />;
}
