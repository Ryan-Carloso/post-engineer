'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { ERROR_CODES } from '@/lib/error-codes';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { useWordpressConnect } from '@/lib/use-wordpress-connect';
import { INPUT_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { TelegramSetupGuide, telegramConnectErrorKey, type TelegramChatKind } from '@/components/telegram-setup-guide';
import { errorCodeOf, hashnodeErrorKey, isHashnodeTokenRejection } from '@/lib/hashnode-ui';
import { GhostSetupGuide, ghostConnectErrorKey } from '@/components/ghost-setup-guide';
import { CREDENTIAL_CONFIG, type CredentialProvider } from './onboarding-connect-config';

async function credentialFailure(
  response: Response,
  provider: CredentialProvider,
  chatKind: TelegramChatKind,
): Promise<{ key: TranslationKey; code: unknown }> {
  const body: unknown = await response.json().catch(() => null);
  const code = errorCodeOf(body);
  const credentialErrorKeys: Record<CredentialProvider, ((code: unknown) => TranslationKey) | null> = {
    bluesky: null,
    '3speak': null,
    rumble: null,
    telegram: (errorCode) => telegramConnectErrorKey(errorCode, chatKind),
    ghost: ghostConnectErrorKey,
    wordpress: null,
    devto: null,
    hashnode: hashnodeErrorKey,
  };
  const credentialErrorKey = credentialErrorKeys[provider];
  if (credentialErrorKey) {
    return { key: credentialErrorKey(code), code };
  }
  const config = CREDENTIAL_CONFIG[provider];
  if (config.credentialRejectedKey) {
    return {
      key: code === ERROR_CODES.THREESPEAK_CREDENTIAL_REJECTED ? config.credentialRejectedKey : config.errorKey,
      code,
    };
  }
  return { key: config.errorKey, code };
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
  const handleRequired = config.handleField !== undefined && provider !== 'hashnode';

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
    const trimmedHandle = handle.trim();
    if ((handleRequired && trimmedHandle === '') || !appPassword.trim()) {
      setError(t('onboarding.step2MissingFields'));
      return;
    }
    setPending(true);
    setError(null);
    try {
      const formData = new FormData();
      if (trimmedHandle !== '' && config.handleField !== undefined) formData.append(config.handleField, trimmedHandle);
      formData.append(config.passwordField, appPassword);
      if (provider === 'telegram') formData.append('chatType', chatKind);
      const response = await fetch(config.endpoint, { method: 'POST', body: formData });
      if (!response.ok) {
        const failure = await credentialFailure(response, provider, chatKind);
        const hashnodeTokenRejected =
          provider === 'hashnode' && response.status === 401 && isHashnodeTokenRejection(failure.code);
        if (!hashnodeTokenRejected) {
          notifyIfSessionExpired(response);
        }
        setError(t(failure.key));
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
    handleRequired,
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

export function CredentialConnectView({ provider, connected }: { provider: CredentialProvider; connected: boolean }) {
  const { t } = useI18n();
  const {
    config,
    handle,
    handleRequired,
    appPassword,
    pending,
    error,
    setHandle,
    setAppPassword,
    connect,
    chatKind,
    setChatKind,
  } = useCredentialConnect(provider);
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
      {provider === 'ghost' ? <GhostSetupGuide /> : null}
      {config.handleLabelKey !== undefined ? (
        <FieldLabel>
          {t(config.handleLabelKey)}
          <input
            data-testid={`${provider}-handle-input`}
            type="text"
            value={handle}
            onChange={(event) => setHandle(event.target.value)}
            autoComplete="off"
            required={handleRequired}
            className={cn(INPUT_CLASS, 'min-h-12 text-base')}
          />
        </FieldLabel>
      ) : null}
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

export function WordpressCredentialConnectView({ connected }: { connected: boolean }) {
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
