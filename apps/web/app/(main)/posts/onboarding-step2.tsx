'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ChevronRight } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ProviderIcon } from '@/components/provider-icon';
import { ERROR_CODES } from '@/lib/error-codes';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { useOAuthFlow } from '@/lib/oauth/oauth-flow';
import {
  isOAuthProvider,
  isSocialProvider,
  SOCIAL_PROVIDERS,
  type OAuthProvider,
  type SocialProvider,
} from '@/lib/providers/registry';
import { META_PROVIDERS } from '@/lib/contracts/providers';
import { whatsappUrl } from '@/lib/public-links';
import type { AccountSyncStatus } from '@/lib/types';
import { useOnboardingWizardStore } from '@/lib/onboarding-wizard';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { useSocialAccountsQuery } from '@/lib/social-accounts-queries';
import { INPUT_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { TelegramSetupGuide, telegramConnectErrorKey, type TelegramChatKind } from '@/components/telegram-setup-guide';
import { WizardFooter } from './onboarding-steps';

const ONE_TAP_PROVIDERS: readonly SocialProvider[] = ['youtube', 'pinterest', 'linkedin'];
const MORE_PROVIDERS = SOCIAL_PROVIDERS.filter((provider) => !ONE_TAP_PROVIDERS.includes(provider));

const PROVIDER_DESCRIPTIONS: Record<SocialProvider, TranslationKey> = {
  youtube: 'accounts.youtubeDescription',
  instagram: 'accounts.instagramDescription',
  bluesky: 'accounts.blueskyDescription',
  linkedin: 'accounts.linkedinDescription',
  threads: 'accounts.threadsDescription',
  facebook: 'accounts.facebookDescription',
  pinterest: 'accounts.pinterestDescription',
  fanvue: 'accounts.fanvueDescription',
  '3speak': 'accounts.threespeakDescription',
  rumble: 'accounts.rumbleDescription',
  telegram: 'accounts.telegramDescription',
};

export const ONBOARDING_OAUTH_CONFIG: Record<
  OAuthProvider,
  { startUrl: string; popupTitle: string; successType: string; errorType: string; queryKey: readonly string[] }
> = {
  youtube: {
    startUrl: '/api/google-oauth/start',
    popupTitle: 'YouTube OAuth',
    successType: 'youtube-oauth-success',
    errorType: 'youtube-oauth-error',
    queryKey: ['social-accounts'],
  },
  instagram: {
    startUrl: '/api/instagram-auth/start',
    popupTitle: 'Instagram OAuth',
    successType: 'instagram-oauth-success',
    errorType: 'instagram-oauth-error',
    queryKey: ['social-accounts'],
  },
  linkedin: {
    startUrl: '/api/linkedin-auth/start',
    popupTitle: 'LinkedIn OAuth',
    successType: 'linkedin-oauth-success',
    errorType: 'linkedin-oauth-error',
    queryKey: ['social-accounts'],
  },
  threads: {
    startUrl: '/api/threads-auth/start',
    popupTitle: 'Threads OAuth',
    successType: 'threads-oauth-success',
    errorType: 'threads-oauth-error',
    queryKey: ['social-accounts'],
  },
  facebook: {
    startUrl: '/api/facebook-auth/start',
    popupTitle: 'Facebook OAuth',
    successType: 'facebook-oauth-success',
    errorType: 'facebook-oauth-error',
    queryKey: ['social-accounts'],
  },
  pinterest: {
    startUrl: '/api/pinterest-auth/start',
    popupTitle: 'Pinterest OAuth',
    successType: 'pinterest-oauth-success',
    errorType: 'pinterest-oauth-error',
    queryKey: ['social-accounts'],
  },
  fanvue: {
    startUrl: '/api/fanvue-auth/start',
    popupTitle: 'Fanvue OAuth',
    successType: 'fanvue-oauth-success',
    errorType: 'fanvue-oauth-error',
    queryKey: ['social-accounts'],
  },
};

type CredentialProvider = Exclude<SocialProvider, OAuthProvider>;

interface CredentialConnectConfig {
  endpoint: string;
  handleField: string;
  passwordField: string;
  titleKey: TranslationKey;
  hintKey: TranslationKey;
  handleLabelKey: TranslationKey;
  passwordLabelKey: TranslationKey;
  submitLabelKey: TranslationKey;
  securityHintKey: TranslationKey;
  errorKey: TranslationKey;
  credentialRejectedKey?: TranslationKey;
}

const CREDENTIAL_CONFIG: Record<CredentialProvider, CredentialConnectConfig> = {
  bluesky: {
    endpoint: '/api/bluesky-connect',
    handleField: 'handle',
    passwordField: 'appPassword',
    titleKey: 'accounts.blueskyConnectTitle',
    hintKey: 'accounts.blueskyConnectHint',
    handleLabelKey: 'accounts.blueskyHandleLabel',
    passwordLabelKey: 'accounts.blueskyPasswordLabel',
    submitLabelKey: 'accounts.blueskyConnect',
    securityHintKey: 'accounts.blueskySecurityHint',
    errorKey: 'accounts.blueskyConnectError',
  },
  '3speak': {
    endpoint: '/api/threespeak-connect',
    handleField: 'username',
    passwordField: 'postingKey',
    titleKey: 'accounts.threespeakConnectTitle',
    hintKey: 'accounts.threespeakConnectHint',
    handleLabelKey: 'accounts.threespeakHandleLabel',
    passwordLabelKey: 'accounts.threespeakPasswordLabel',
    submitLabelKey: 'accounts.threespeakConnect',
    securityHintKey: 'accounts.threespeakSecurityHint',
    errorKey: 'accounts.threespeakConnectError',
    credentialRejectedKey: 'accounts.threespeakCredentialRejected',
  },
  rumble: {
    endpoint: '/api/rumble-connect',
    handleField: 'channelId',
    passwordField: 'accessToken',
    titleKey: 'accounts.rumbleConnectTitle',
    hintKey: 'accounts.rumbleConnectHint',
    handleLabelKey: 'accounts.rumbleChannelLabel',
    passwordLabelKey: 'accounts.rumbleTokenLabel',
    submitLabelKey: 'accounts.rumbleConnect',
    securityHintKey: 'accounts.rumbleSecurityHint',
    errorKey: 'accounts.rumbleConnectError',
  },
  telegram: {
    endpoint: '/api/telegram-connect',
    handleField: 'chatId',
    passwordField: 'botToken',
    titleKey: 'accounts.telegramConnectTitle',
    hintKey: 'accounts.telegramConnectHint',
    handleLabelKey: 'accounts.telegramChatLabel',
    passwordLabelKey: 'accounts.telegramTokenLabel',
    submitLabelKey: 'accounts.telegramConnect',
    securityHintKey: 'accounts.telegramSecurityHint',
    errorKey: 'accounts.telegramConnectError',
  },
};

function connectedProviders(accounts: Array<{ provider: string; status?: AccountSyncStatus }>): Set<SocialProvider> {
  const connected = new Set<SocialProvider>();
  for (const account of accounts) {
    if (isSocialProvider(account.provider) && account.status !== 'error') connected.add(account.provider);
  }
  return connected;
}

function isMetaProvider(provider: SocialProvider): boolean {
  return (META_PROVIDERS as readonly string[]).includes(provider);
}

function providerHintKey(provider: SocialProvider): TranslationKey {
  if (isMetaProvider(provider)) return 'onboarding.step2AskHint';
  return isOAuthProvider(provider) ? 'onboarding.step2OAuthHint' : 'onboarding.step2KeyHint';
}

export function WizardConnectStep() {
  const { t } = useI18n();
  const next = useOnboardingWizardStore((s) => s.next);
  const [selected, setSelected] = useState<SocialProvider | null>(null);
  const [showMore, setShowMore] = useState(false);
  const accountsQuery = useSocialAccountsQuery();
  const connected = connectedProviders(accountsQuery.data?.accounts ?? []);

  if (selected !== null) {
    return <WizardStepTwoConnect provider={selected} onBack={() => setSelected(null)} />;
  }

  const loading = accountsQuery.isPending;
  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-2xl">{t('onboarding.step2Title')}</DialogTitle>
        <DialogDescription className="text-base leading-6">{t('onboarding.step2Body')}</DialogDescription>
      </DialogHeader>
      {accountsQuery.isError ? (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-sunken px-3 py-2 text-sm text-ink-soft">
          <span>{t('accounts.loadError')}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="shrink-0"
            onClick={() => void accountsQuery.refetch()}
          >
            {t('accounts.tryAgain')}
          </Button>
        </div>
      ) : null}
      {loading ? (
        <p className="text-sm text-muted-text" role="status">
          {t('onboarding.step2Loading')}
        </p>
      ) : null}
      <div className="flex flex-col gap-1" aria-busy={loading}>
        <p className="px-1 text-sm font-semibold text-ink">{t('onboarding.step2EasySection')}</p>
        {ONE_TAP_PROVIDERS.map((provider) => (
          <ProviderRow key={provider} provider={provider} connected={connected.has(provider)} onSelect={setSelected} />
        ))}
        <Button
          type="button"
          variant="ghost"
          className="mt-2 h-11 w-full justify-between px-3 text-base"
          aria-expanded={showMore}
          onClick={() => setShowMore((value) => !value)}
          data-testid="onboarding-more-networks"
        >
          {t('onboarding.step2MoreSection')}
          <ChevronRight className={cn('size-4 transition-transform', showMore && 'rotate-90')} aria-hidden />
        </Button>
        {showMore ? (
          <>
            <p className="rounded-xl bg-warning-soft px-3 py-2 text-sm leading-5 text-ink-soft">
              {t('onboarding.step2MetaNotice')}{' '}
              <a href={whatsappUrl()} target="_blank" rel="noreferrer" className="font-semibold underline">
                {t('onboarding.step2MetaLink')}
              </a>
            </p>
            {MORE_PROVIDERS.map((provider) => (
              <ProviderRow key={provider} provider={provider} connected={connected.has(provider)} onSelect={setSelected} />
            ))}
          </>
        ) : null}
      </div>
      <WizardFooter>
        {connected.size > 0 ? (
          <Button type="button" size="lg" className="h-12 w-full text-base" onClick={next}>
            {t('onboarding.continue')}
          </Button>
        ) : (
          <Button type="button" size="lg" variant="outline" className="h-12 w-full text-base" onClick={next}>
            {t('onboarding.skip')}
          </Button>
        )}
      </WizardFooter>
    </>
  );
}

function ProviderRow({
  provider,
  connected,
  onSelect,
}: {
  provider: SocialProvider;
  connected: boolean;
  onSelect: (provider: SocialProvider) => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      data-testid={`onboarding-provider-${provider}`}
      onClick={() => onSelect(provider)}
      className="flex min-h-14 w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-sunken focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted">
        <ProviderIcon provider={provider} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold text-ink">{PROVIDER_LABELS[provider]}</span>
        <span className="block text-xs text-muted-text">{t(providerHintKey(provider))}</span>
      </span>
      {connected ? (
        <span className="flex shrink-0 items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">
          <Check className="size-3.5" aria-hidden />
          {t('onboarding.connected')}
        </span>
      ) : (
        <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
      )}
    </button>
  );
}

function WizardStepTwoConnect({ provider, onBack }: { provider: SocialProvider; onBack: () => void }) {
  const { t } = useI18n();
  const next = useOnboardingWizardStore((s) => s.next);
  const accountsQuery = useSocialAccountsQuery();
  const connected = (accountsQuery.data?.accounts ?? []).some(
    (account) => account.provider === provider && account.status !== 'error',
  );

  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11 shrink-0"
            onClick={onBack}
            aria-label={t('onboarding.back')}
            data-testid="onboarding-provider-back"
          >
            <ArrowLeft aria-hidden />
          </Button>
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted">
            <ProviderIcon provider={provider} />
          </span>
          <DialogTitle className="text-xl">{PROVIDER_LABELS[provider]}</DialogTitle>
        </div>
        <DialogDescription className="text-base leading-6">{t(PROVIDER_DESCRIPTIONS[provider])}</DialogDescription>
      </DialogHeader>
      {accountsQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('accounts.loadError')}
        </p>
      ) : null}
      {isOAuthProvider(provider) ? (
        <OAuthConnectView provider={provider} connected={connected} />
      ) : (
        <CredentialConnectView provider={provider} connected={connected} />
      )}
      <WizardFooter showBack={false}>
        {connected ? (
          <Button type="button" size="lg" className="h-12 w-full text-base" onClick={next}>
            {t('onboarding.continue')}
          </Button>
        ) : (
          <Button
            type="button"
            size="lg"
            variant="outline"
            className="h-12 w-full text-base"
            onClick={next}
          >
            {t('onboarding.skip')}
          </Button>
        )}
      </WizardFooter>
    </>
  );
}

function OAuthConnectView({ provider, connected }: { provider: OAuthProvider; connected: boolean }) {
  const { t } = useI18n();
  const oauth = useOAuthFlow(ONBOARDING_OAUTH_CONFIG[provider]);
  return (
    <div className="grid gap-3">
      <Button
        type="button"
        size="lg"
        className="h-12 w-full text-base"
        onClick={() => void oauth.startOAuth()}
        disabled={oauth.isLoading}
      >
        {t(connected ? 'accounts.connectAnother' : 'accounts.connectFirst')}
      </Button>
      {oauth.error ? (
        <p role="alert" className="text-sm text-destructive">
          {oauth.error}
        </p>
      ) : null}
      {connected ? (
        <p className="flex items-center gap-1.5 text-sm font-semibold text-success">
          <Check className="size-4" aria-hidden />
          {t('onboarding.connected')}
        </p>
      ) : null}
    </div>
  );
}

async function credentialErrorKey(
  response: Response,
  provider: CredentialProvider,
  chatKind: TelegramChatKind,
): Promise<TranslationKey> {
  if (provider === 'telegram') {
    const body: unknown = await response.json().catch(() => null);
    const code = typeof body === 'object' && body !== null && 'code' in body ? body.code : undefined;
    return telegramConnectErrorKey(code, chatKind);
  }
  const config = CREDENTIAL_CONFIG[provider];
  if (config.credentialRejectedKey) {
    const body: unknown = await response.json().catch(() => null);
    const code = (body as { code?: unknown } | null)?.code;
    return code === ERROR_CODES.THREESPEAK_CREDENTIAL_REJECTED ? config.credentialRejectedKey : config.errorKey;
  }
  return config.errorKey;
}

function useCredentialConnect(provider: CredentialProvider) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const config = CREDENTIAL_CONFIG[provider];
  const [handle, setHandle] = useState('');
  const [appPassword, setAppPassword] = useState('');
  const [chatKind, setChatKind] = useState<TelegramChatKind>('channel');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editHandle = (value: string): void => {
    setHandle(value);
    if (error !== null) setError(null);
  };
  const editPassword = (value: string): void => {
    setAppPassword(value);
    if (error !== null) setError(null);
  };

  const connect = async (): Promise<void> => {
    if (pending) return;
    if (!handle.trim() || !appPassword.trim()) {
      setError(t('onboarding.step2MissingFields'));
      return;
    }
    setPending(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append(config.handleField, handle.trim());
      formData.append(config.passwordField, appPassword);
      if (provider === 'telegram') formData.append('chatType', chatKind);
      const response = await fetch(config.endpoint, { method: 'POST', body: formData });
      if (!response.ok) {
        notifyIfSessionExpired(response);
        setError(t(await credentialErrorKey(response, provider, chatKind)));
        setAppPassword('');
        return;
      }
      setHandle('');
      setAppPassword('');
      await queryClient.invalidateQueries({ queryKey: ['social-accounts'] });
    } catch {
      setError(t(config.errorKey));
      setAppPassword('');
    } finally {
      setPending(false);
    }
  };

  return {
    config,
    handle,
    appPassword,
    pending,
    error,
    setHandle: editHandle,
    setAppPassword: editPassword,
    connect,
    chatKind,
    setChatKind,
  };
}

function CredentialConnectView({ provider, connected }: { provider: CredentialProvider; connected: boolean }) {
  const { t } = useI18n();
  const { config, handle, appPassword, pending, error, setHandle, setAppPassword, connect, chatKind, setChatKind } =
    useCredentialConnect(provider);
  return (
    <form
      className="grid gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void connect();
      }}
    >
      <p className="text-sm leading-5 text-muted-text">{t(config.hintKey)}</p>
      {provider === 'telegram' ? <TelegramSetupGuide kind={chatKind} onKindChange={setChatKind} /> : null}
      <label className="text-sm font-medium text-ink-soft">
        {t(config.handleLabelKey)}
        <input
          data-testid={`${provider}-handle-input`}
          type="text"
          value={handle}
          onChange={(event) => setHandle(event.target.value)}
          autoComplete="off"
          required
          className={cn(INPUT_CLASS, 'min-h-12 text-base')}
        />
      </label>
      <label className="text-sm font-medium text-ink-soft">
        {t(config.passwordLabelKey)}
        <input
          data-testid={`${provider}-password-input`}
          type="password"
          value={appPassword}
          onChange={(event) => setAppPassword(event.target.value)}
          autoComplete="off"
          required
          className={cn(INPUT_CLASS, 'min-h-12 text-base')}
        />
      </label>
      <Button
        type="submit"
        size="lg"
        data-testid={`${provider}-connect-button`}
        disabled={pending}
        className="h-12 w-full text-base"
      >
        {t(config.submitLabelKey)}
      </Button>
      {error ? (
        <p role="alert" data-testid={`${provider}-connect-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {connected ? (
        <p className="flex items-center gap-1.5 text-sm font-semibold text-success">
          <Check className="size-4" aria-hidden />
          {t('onboarding.connected')}
        </p>
      ) : null}
      <p className="text-xs leading-4 text-faint">{t(config.securityHintKey)}</p>
    </form>
  );
}
