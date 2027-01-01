'use client';

import { useState, type ReactNode } from 'react';
import { Folder } from 'lucide-react';
import AccountCard from '@/components/account-card';
import type { AccountTileAction } from '@/components/account-tile';
import { ProviderIcon } from '@/components/provider-icon';
import { ApiKeyConnectDialog, KeyConnectDialog, WordpressConnectDialog } from '@/components/ui/social-accounts-section';
import { MastodonConnectDialog } from '@/components/ui/mastodon-connect-dialog';
import { TelegramSetupGuide, telegramConnectErrorKey, type TelegramChatKind } from '@/components/telegram-setup-guide';
import { GhostSetupGuide, ghostConnectErrorKey } from '@/components/ghost-setup-guide';
import {
  useBlueskyAccountsQuery,
  useFacebookAccountsQuery,
  useInstagramAccountsQuery,
  useLinkedinAccountsQuery,
  useThreadsAccountsQuery,
  useThreespeakAccountsQuery,
  useYouTubeAccountsQuery,
} from '@/lib/api';
import { useMastodonAccountsQuery } from '@/lib/social-accounts-queries';
import type { AccountProvider, DirectConnectProvider, OAuthConnectProvider } from '@/lib/contracts/providers';
import type { PublicAccountItem } from '@/lib/providers/registry';
import { ERROR_CODES } from '@/lib/error-codes';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { useBloggerAccountsQuery, useDevtoAccountsQuery, useGhostAccountsQuery, useTelegramAccountsQuery, useTumblrAccountsQuery, useWordpressAccountsQuery } from '@/lib/social-accounts-queries';
import { usePinterestAccountsQuery } from '@/lib/pinterest-accounts';
import { usePinterestBoardDialog } from '@/lib/pinterest-boards';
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
import { useTumblrOAuth } from '@/lib/oauth/tumblr-handler';
import { useBloggerOAuth } from '@/lib/oauth/blogger-handler';
import { useMastodonOAuth } from '@/lib/oauth/mastodon-handler';
import { ProviderAccountsSection, storedLabelOrigin, storedName, type AccountListQuery, type StoredNameAccount } from './provider-accounts-section';
import { useApiKeyConnect, useKeyConnect } from './use-key-connect';
import { useWordpressConnect } from '@/lib/use-wordpress-connect';
import { useOAuthConnect } from './use-oauth-connect';
import { mastodonHandle } from '@/lib/mastodon-text';
export { HashnodeAccountsSection } from './hashnode-accounts-section';

export function YoutubeAccountsSection(): ReactNode {
  const oauth = useYouTubeOAuth();
  const connect = useOAuthConnect('youtube', oauth);
  const selectedIds = useUploadStore((state) => state.selectedAccountIds.youtube);
  const toggle = useUploadStore((state) => state.toggleSelectedAccount);
  return (
    <ProviderAccountsSection
      provider="youtube"
      icon={<ProviderIcon provider="youtube" />}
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
      icon={<ProviderIcon provider="instagram" />}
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
      icon={<ProviderIcon provider="linkedin" />}
      labelKey="accounts.linkedinLabel"
      descriptionKey="accounts.linkedinDescription"
      query={useLinkedinAccountsQuery()}
      renderAccount={(account, onDisconnect) => <AccountCard key={account.recordId} type="linkedin" name={account.accountName || account.providerAccountId} thumbnail={account.profilePictureUrl} storedDisplayName={account.accountMetadata?.name ?? undefined} labelOrigin={account.accountName ? 'stored' : 'provider_id'} error={account.status === 'error'} onReconnect={connect.reconnect} showDisconnect onDisconnect={() => onDisconnect(account.providerAccountId, account.accountName || account.providerAccountId)} />}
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

function StoredOAuthAccountsSection<Account extends PublicAccountItem & StoredOAuthAccount>({ provider, query, oauth, tileAction }: { provider: OAuthConnectProvider; query: AccountListQuery<Account>; oauth: { startOAuth: () => Promise<void>; error: string | null; isLoading: boolean }; tileAction?: (account: Account) => AccountTileAction }): ReactNode {
  const connect = useOAuthConnect(provider, oauth);
  return (
    <ProviderAccountsSection
      provider={provider}
      icon={<ProviderIcon provider={provider} />}
      labelKey={`accounts.${provider}Label`}
      descriptionKey={`accounts.${provider}Description`}
      query={query}
      renderAccount={(account, onDisconnect) => <AccountCard key={account.recordId} type={provider} name={storedName(account)} labelOrigin={storedLabelOrigin(account)} thumbnail={account.profilePictureUrl} error={account.status === 'error'} onReconnect={connect.reconnect} tileAction={tileAction?.(account)} showDisconnect onDisconnect={() => onDisconnect(account.providerAccountId, storedName(account))} />}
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
  const { t } = useI18n();
  const openBoardDialog = usePinterestBoardDialog((state) => state.open);
  return (
    <StoredOAuthAccountsSection
      provider="pinterest"
      query={usePinterestAccountsQuery()}
      oauth={usePinterestOAuth()}
      tileAction={({ providerAccountId, defaultBoard }) => ({
        label: defaultBoard === undefined ? t('accounts.boardChoose') : t('accounts.boardChange', { board: defaultBoard.name }),
        icon: <Folder aria-hidden />,
        attention: defaultBoard === undefined,
        onClick: () => openBoardDialog({ accountId: providerAccountId, onlyIfMissing: false }),
      })}
    />
  );
}

export function FanvueAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="fanvue" query={useFanvueAccountsQuery()} oauth={useFanvueOAuth()} />;
}

export function KickAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="kick" query={useKickAccountsQuery()} oauth={useKickOAuth()} />;
}

export function TumblrAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="tumblr" query={useTumblrAccountsQuery()} oauth={useTumblrOAuth()} />;
}

export function BloggerAccountsSection(): ReactNode {
  return <StoredOAuthAccountsSection provider="blogger" query={useBloggerAccountsQuery()} oauth={useBloggerOAuth()} />;
}

type KeyConnectPrefix = Exclude<DirectConnectProvider, '3speak'> | 'threespeak';

interface KeyConnectAccountsSectionProps<Account> {
  provider: AccountProvider;
  icon: ReactNode;
  prefix: KeyConnectPrefix;
  query: AccountListQuery<Account>;
  fields: (handle: string, secret: string) => Record<string, string>;
  handleLabelKey: TranslationKey;
  passwordLabelKey: TranslationKey;
  rejectedMessage?: (code: unknown) => string;
  guide?: ReactNode;
  renderAccount: (account: Account, onDisconnect: (providerAccountId: string, label: string) => void, show: (handle?: string) => void) => ReactNode;
}

function KeyConnectAccountsSection<Account extends PublicAccountItem>(props: KeyConnectAccountsSectionProps<Account>): ReactNode {
  const { t } = useI18n();
  const keys = useKeyConnect({
    endpoint: `/api/${props.prefix}-connect`,
    fields: props.fields,
    failureMessage: t(`accounts.${props.prefix}ConnectError`),
    rejectedMessage: props.rejectedMessage,
    onConnected: () => void props.query.refetch(),
  });
  return (
    <ProviderAccountsSection
      provider={props.provider}
      icon={props.icon}
      labelKey={`accounts.${props.prefix}Label`}
      descriptionKey={`accounts.${props.prefix}Description`}
      query={props.query}
      renderAccount={(account, onDisconnect) => props.renderAccount(account, onDisconnect, keys.show)}
      onConnect={() => keys.show()}
      dialog={keys.open ? (
        <KeyConnectDialog
          idPrefix={props.prefix}
          title={t(`accounts.${props.prefix}ConnectTitle`)}
          hint={t(`accounts.${props.prefix}ConnectHint`)}
          guide={props.guide}
          handleLabel={t(props.handleLabelKey)}
          passwordLabel={t(props.passwordLabelKey)}
          submitLabel={t(`accounts.${props.prefix}Connect`)}
          securityHint={t(`accounts.${props.prefix}SecurityHint`)}
          closeLabel={t('accounts.closeDialog')}
          {...keys.dialogProps}
        />
      ) : null}
    />
  );
}

export function BlueskyAccountsSection(): ReactNode {
  return (
    <KeyConnectAccountsSection
      provider="bluesky"
      icon={<ProviderIcon provider="bluesky" />}
      prefix="bluesky"
      query={useBlueskyAccountsQuery()}
      fields={(handle, appPassword) => ({ handle, appPassword })}
      handleLabelKey="accounts.blueskyHandleLabel"
      passwordLabelKey="accounts.blueskyPasswordLabel"
      renderAccount={(account, onDisconnect, show) => <AccountCard key={account.recordId} type="bluesky" name={account.displayName ?? account.handle} thumbnail={account.avatar} error={account.status === 'error'} onReconnect={() => show(account.handle)} showDisconnect onDisconnect={() => onDisconnect(account.did, account.displayName ?? account.handle)} />}
    />
  );
}

function threespeakConnectErrorKey(code: unknown): TranslationKey {
  if (code === ERROR_CODES.THREESPEAK_CREDENTIAL_REJECTED) return 'accounts.threespeakCredentialRejected';
  if (code === ERROR_CODES.THREESPEAK_UNAVAILABLE) return 'accounts.threespeakUnavailable';
  return 'accounts.threespeakConnectError';
}

export function ThreespeakAccountsSection(): ReactNode {
  const { t } = useI18n();
  return (
    <KeyConnectAccountsSection
      provider="3speak"
      icon={<ProviderIcon provider="3speak" />}
      prefix="threespeak"
      query={useThreespeakAccountsQuery()}
      fields={(username, postingKey) => ({ username, postingKey })}
      handleLabelKey="accounts.threespeakHandleLabel"
      passwordLabelKey="accounts.threespeakPasswordLabel"
      rejectedMessage={(code) => t(threespeakConnectErrorKey(code))}
      renderAccount={(account, onDisconnect, show) => (
        <AccountCard key={account.recordId} type="3speak" name={storedName(account)} labelOrigin={storedLabelOrigin(account)} error={account.status === 'error'} notice={account.pausedReason === 'rc_quota' ? t('accounts.threespeakRcQuotaPaused') : undefined} onReconnect={() => show(account.providerAccountId)} showDisconnect onDisconnect={() => onDisconnect(account.providerAccountId, storedName(account))} />
      )}
    />
  );
}

export function MastodonAccountsSection(): ReactNode {
  const { t } = useI18n();
  const oauth = useMastodonOAuth();
  const [open, setOpen] = useState(false);
  const [instance, setInstance] = useState('');
  const query = useMastodonAccountsQuery();
  const close = (): void => {
    if (oauth.isLoading) return;
    setOpen(false);
  };
  const submit = (): void => {
    void oauth.startOAuth(instance.trim()).then((connected) => {
      if (!connected) return;
      setOpen(false);
      setInstance('');
    });
  };
  return (
    <ProviderAccountsSection
      provider="mastodon"
      icon={<ProviderIcon provider="mastodon" />}
      labelKey="accounts.mastodonLabel"
      descriptionKey="accounts.mastodonDescription"
      query={query}
      renderAccount={(account, onDisconnect) => (
        <AccountCard
          key={account.recordId}
          type="mastodon"
          name={account.displayName || mastodonHandle(account.acct, account.instance)}
          email={mastodonHandle(account.acct, account.instance)}
          thumbnail={account.profilePictureUrl}
          storedDisplayName={account.displayName}
          error={account.status === 'error'}
          onReconnect={() => {
            setInstance(account.instance);
            setOpen(true);
          }}
          showDisconnect
          onDisconnect={() => onDisconnect(account.providerAccountId, account.displayName || mastodonHandle(account.acct, account.instance))}
        />
      )}
      onConnect={() => setOpen(true)}
      connectError={open ? null : oauth.error}
      connectDisabled={oauth.isLoading}
      dialog={open ? (
        <MastodonConnectDialog
          title={t('accounts.mastodonConnectTitle')}
          hint={t('accounts.mastodonConnectHint')}
          instanceLabel={t('accounts.mastodonInstanceLabel')}
          submitLabel={t('accounts.mastodonConnect')}
          securityHint={t('accounts.mastodonSecurityHint')}
          closeLabel={t('accounts.closeDialog')}
          instance={instance}
          error={oauth.error}
          pending={oauth.isLoading}
          onInstanceChange={setInstance}
          onSubmit={submit}
          onClose={close}
        />
      ) : null}
    />
  );
}

export function DevtoAccountsSection(): ReactNode {
  const { t } = useI18n();
  const query = useDevtoAccountsQuery();
  const keys = useApiKeyConnect({
    endpoint: '/api/devto-connect',
    field: 'apiKey',
    failureMessage: t('accounts.devtoConnectError'),
    rejectedMessage: (code) => code === ERROR_CODES.DEVTO_CREDENTIAL_REJECTED
      ? t('accounts.devtoCredentialRejected')
      : t('accounts.devtoConnectError'),
    onConnected: () => void query.refetch(),
  });
  return (
    <ProviderAccountsSection
      provider="devto"
      icon={<ProviderIcon provider="devto" />}
      labelKey="accounts.devtoLabel"
      descriptionKey="accounts.devtoDescription"
      query={query}
      renderAccount={(account, onDisconnect) => {
        const label = account.username !== undefined ? `@${account.username}` : storedName(account);
        return (
          <AccountCard
            key={account.recordId}
            type="devto"
            name={label}
            storedDisplayName={account.name ?? account.accountName ?? undefined}
            thumbnail={account.profilePictureUrl}
            error={account.status === 'error'}
            onReconnect={keys.show}
            showDisconnect
            onDisconnect={() => onDisconnect(account.providerAccountId, label)}
          />
        );
      }}
      onConnect={() => keys.show()}
      dialog={keys.open ? (
        <ApiKeyConnectDialog
          idPrefix="devto"
          title={t('accounts.devtoConnectTitle')}
          hint={t('accounts.devtoConnectHint')}
          apiKeyLabel={t('accounts.devtoApiKeyLabel')}
          submitLabel={t('accounts.devtoConnect')}
          securityHint={t('accounts.devtoSecurityHint')}
          closeLabel={t('accounts.closeDialog')}
          {...keys.dialogProps}
        />
      ) : null}
    />
  );
}

export function TelegramAccountsSection(): ReactNode {
  const { t } = useI18n();
  const [kind, setKind] = useState<TelegramChatKind>('channel');
  return (
    <KeyConnectAccountsSection
      provider="telegram"
      icon={<ProviderIcon provider="telegram" />}
      prefix="telegram"
      query={useTelegramAccountsQuery()}
      fields={(chatId, botToken) => ({ chatId, botToken, chatType: kind })}
      handleLabelKey="accounts.telegramChatLabel"
      passwordLabelKey="accounts.telegramTokenLabel"
      rejectedMessage={(code) => t(telegramConnectErrorKey(code, kind))}
      guide={<TelegramSetupGuide kind={kind} onKindChange={setKind} />}
      renderAccount={(account, onDisconnect, show) => <AccountCard key={account.recordId} type="telegram" name={storedName(account)} labelOrigin={storedLabelOrigin(account)} error={account.status === 'error'} onReconnect={() => { setKind(account.chatType === 'channel' ? 'channel' : 'group'); show(account.providerAccountId); }} showDisconnect onDisconnect={() => onDisconnect(account.providerAccountId, storedName(account))} />}
    />
  );
}

export function GhostAccountsSection(): ReactNode {
  const { t } = useI18n();
  return (
    <KeyConnectAccountsSection
      provider="ghost"
      icon={<ProviderIcon provider="ghost" />}
      prefix="ghost"
      query={useGhostAccountsQuery()}
      fields={(adminApiUrl, adminApiKey) => ({ adminApiUrl, adminApiKey })}
      handleLabelKey="accounts.ghostAdminUrlLabel"
      passwordLabelKey="accounts.ghostAdminKeyLabel"
      rejectedMessage={(code) => t(ghostConnectErrorKey(code))}
      guide={<GhostSetupGuide />}
      renderAccount={(account, onDisconnect, show) => <AccountCard key={account.recordId} type="ghost" name={storedName(account)} thumbnail={account.icon} labelOrigin={storedLabelOrigin(account)} error={account.status === 'error'} onReconnect={() => show(account.providerAccountId)} showDisconnect onDisconnect={() => onDisconnect(account.providerAccountId, storedName(account))} />}
    />
  );
}

export function WordpressAccountsSection(): ReactNode {
  const { t } = useI18n();
  const query = useWordpressAccountsQuery();
  const connect = useWordpressConnect(() => void query.refetch());
  return (
    <ProviderAccountsSection
      provider="wordpress"
      icon={<ProviderIcon provider="wordpress" />}
      labelKey="accounts.wordpressLabel"
      descriptionKey="accounts.wordpressDescription"
      query={query}
      renderAccount={(account, onDisconnect) => (
        <AccountCard
          key={account.recordId}
          type="wordpress"
          name={account.siteName ?? account.siteUrl}
          email={`${account.username}, ${account.siteUrl}`}
          thumbnail={account.avatar}
          storedDisplayName={account.siteName ?? undefined}
          error={account.status === 'error'}
          onReconnect={() => connect.show({ siteUrl: account.siteUrl, username: account.username })}
          showDisconnect
          onDisconnect={() => onDisconnect(account.providerAccountId, account.siteName ?? account.siteUrl)}
        />
      )}
      onConnect={() => connect.show()}
      dialog={connect.open ? (
        <WordpressConnectDialog
          title={t('accounts.wordpressConnectTitle')}
          hint={t('accounts.wordpressConnectHint')}
          siteUrlLabel={t('accounts.wordpressSiteUrlLabel')}
          usernameLabel={t('accounts.wordpressUsernameLabel')}
          passwordLabel={t('accounts.wordpressApplicationPasswordLabel')}
          submitLabel={t('accounts.wordpressConnect')}
          securityHint={t('accounts.wordpressSecurityHint')}
          closeLabel={t('accounts.closeDialog')}
          {...connect.dialogProps}
        />
      ) : null}
    />
  );
}
