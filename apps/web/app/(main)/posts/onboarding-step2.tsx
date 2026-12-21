'use client';

import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ChevronRight } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { Badge } from '@/components/ui/badge';
import { ProviderIcon } from '@/components/provider-icon';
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
import { META_PROVIDERS, QUICK_CONNECT_PROVIDERS, isWebOnlyConnectProvider } from '@/lib/contracts/providers';
import { MetaNotice } from '@/components/ui/meta-notice';
import type { AccountSyncStatus } from '@/lib/types';
import { useOnboardingWizardStore } from '@/lib/onboarding-wizard';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { useWordpressConnect } from '@/lib/use-wordpress-connect';
import { useSocialAccountsQuery } from '@/lib/social-accounts-queries';
import { INPUT_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';
import Link from 'next/link';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { TelegramSetupGuide, telegramConnectErrorKey, type TelegramChatKind } from '@/components/telegram-setup-guide';
import { GhostSetupGuide, ghostConnectErrorKey } from '@/components/ghost-setup-guide';
import { WizardFooter } from './onboarding-steps';
import { CREDENTIAL_CONFIG, ONBOARDING_OAUTH_CONFIG, PROVIDER_DESCRIPTIONS, type CredentialProvider } from './onboarding-connect-config';
import { PanelDescription, PanelHeader, PanelTitle } from '@/components/ui/panel';

export { ONBOARDING_OAUTH_CONFIG } from './onboarding-connect-config';

const MORE_PROVIDERS = SOCIAL_PROVIDERS.filter((provider) => !QUICK_CONNECT_PROVIDERS.includes(provider));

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
  if (isWebOnlyConnectProvider(provider)) return 'onboarding.step2WebOnlyHint';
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
      <PanelHeader>
        <PanelTitle className="text-2xl">{t('onboarding.step2Title')}</PanelTitle>
        <PanelDescription className="text-base leading-6">{t('onboarding.step2Body')}</PanelDescription>
      </PanelHeader>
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
        {QUICK_CONNECT_PROVIDERS.map((provider) => (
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
            <MetaNotice message={t('onboarding.step2MetaNotice')} linkLabel={t('onboarding.step2MetaLink')} />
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
        <Badge variant="success" className="shrink-0 gap-1">
          <Check className="size-3.5" aria-hidden />
          {t('onboarding.connected')}
        </Badge>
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
  let connectView: ReactNode;
  if (isWebOnlyConnectProvider(provider)) {
    connectView = (
      <div className="grid gap-3 rounded-xl border border-hairline bg-surface p-4 text-sm text-muted-text">
        <p>{t('onboarding.step2WebOnlyNotice')}</p>
        <Link href="/accounts" className="font-semibold text-ink underline underline-offset-2">
          {t('onboarding.step2WebOnlyLink')}
        </Link>
      </div>
    );
  } else if (isMetaProvider(provider)) {
    connectView = (
      <MetaNotice message={t('onboarding.step2MetaNotice')} linkLabel={t('onboarding.step2MetaLink')} />
    );
  } else if (isOAuthProvider(provider)) {
    connectView = <OAuthConnectView provider={provider} connected={connected} />;
  } else if (provider === 'wordpress') {
    connectView = <WordpressCredentialConnectView connected={connected} />;
  } else {
    connectView = <CredentialConnectView provider={provider} connected={connected} />;
  }

  return (
    <>
      <PanelHeader>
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
          <PanelTitle className="text-xl">{PROVIDER_LABELS[provider]}</PanelTitle>
        </div>
        <PanelDescription className="text-base leading-6">{t(PROVIDER_DESCRIPTIONS[provider])}</PanelDescription>
      </PanelHeader>
      {accountsQuery.isError ? (
        <InlineFieldError className="mt-0" message={t('accounts.loadError')} />
      ) : null}
      {connectView}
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
        <InlineFieldError className="mt-0" message={oauth.error} />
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
  if (provider === 'telegram' || provider === 'ghost') {
    const body: unknown = await response.json().catch(() => null);
    const code = typeof body === 'object' && body !== null && 'code' in body ? body.code : undefined;
    return provider === 'telegram' ? telegramConnectErrorKey(code, chatKind) : ghostConnectErrorKey(code);
  }
  const config = CREDENTIAL_CONFIG[provider];
  if (config.credentialRejectedKey) {
    const body: unknown = await response.json().catch(() => null);
    const code = (body as { code?: unknown } | null)?.code;
    return code === config.credentialRejectedCode ? config.credentialRejectedKey : config.errorKey;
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
    const needsHandle = config.handleField !== undefined;
    if ((needsHandle && !handle.trim()) || !appPassword.trim()) {
      setError(t('onboarding.step2MissingFields'));
      return;
    }
    setPending(true);
    setError(null);
    try {
      const formData = new FormData();
      if (config.handleField !== undefined) formData.append(config.handleField, handle.trim());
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
      {config.handleField !== undefined && config.handleLabelKey !== undefined ? (
        <FieldLabel>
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
        </FieldLabel>
      ) : null}
      {provider === 'ghost' ? <GhostSetupGuide /> : null}
      <FieldLabel>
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
      </FieldLabel>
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
        <InlineFieldError className="mt-0" data-testid={`${provider}-connect-error`} message={error} />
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

function WordpressCredentialConnectView({ connected }: { connected: boolean }) {
  const { t } = useI18n();
  const connect = useWordpressConnect();
  const { siteUrl, username, applicationPassword, error, pending, onSiteUrlChange, onUsernameChange, onPasswordChange, onSubmit } =
    connect.dialogProps;
  return (
    <form
      className="grid gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <p className="text-sm leading-5 text-muted-text">{t('accounts.wordpressConnectHint')}</p>
      <FieldLabel>
        {t('accounts.wordpressSiteUrlLabel')}
        <input
          data-testid="wordpress-site-url-input"
          type="text"
          inputMode="url"
          value={siteUrl}
          onChange={(event) => onSiteUrlChange(event.target.value)}
          autoComplete="off"
          required
          className={cn(INPUT_CLASS, 'min-h-12 text-base')}
        />
      </FieldLabel>
      <FieldLabel>
        {t('accounts.wordpressUsernameLabel')}
        <input
          data-testid="wordpress-username-input"
          type="text"
          value={username}
          onChange={(event) => onUsernameChange(event.target.value)}
          autoComplete="off"
          required
          className={cn(INPUT_CLASS, 'min-h-12 text-base')}
        />
      </FieldLabel>
      <FieldLabel>
        {t('accounts.wordpressApplicationPasswordLabel')}
        <input
          data-testid="wordpress-password-input"
          type="password"
          value={applicationPassword}
          onChange={(event) => onPasswordChange(event.target.value)}
          autoComplete="off"
          required
          className={cn(INPUT_CLASS, 'min-h-12 text-base')}
        />
      </FieldLabel>
      <Button
        type="submit"
        size="lg"
        data-testid="wordpress-connect-button"
        disabled={pending}
        className="h-12 w-full text-base"
      >
        {t('accounts.wordpressConnect')}
      </Button>
      {error ? (
        <InlineFieldError className="mt-0" data-testid="wordpress-connect-error" message={error} />
      ) : null}
      {connected ? (
        <p className="flex items-center gap-1.5 text-sm font-semibold text-success">
          <Check className="size-4" aria-hidden />
          {t('onboarding.connected')}
        </p>
      ) : null}
      <p className="text-xs leading-4 text-faint">{t('accounts.wordpressSecurityHint')}</p>
    </form>
  );
}
