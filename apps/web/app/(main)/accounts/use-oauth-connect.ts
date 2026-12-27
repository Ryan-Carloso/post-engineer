'use client';

import { PROVIDER_CONNECT_REQUIREMENT, type OAuthConnectProvider } from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import { useOAuthProviderConfig } from '@/lib/oauth-configured-context';

interface OAuthSession {
  startOAuth: () => Promise<void>;
  error: string | null;
  isLoading: boolean;
}

export function useOAuthConnect(provider: OAuthConnectProvider, oauth: OAuthSession): {
  onConnect: () => void;
  connectError: string | null;
  connectDisabled: boolean;
  unavailableMessage: string | null;
  reconnect: (() => void) | undefined;
} {
  const config = useOAuthProviderConfig(provider);
  const { t } = useI18n();
  const start = (): void => {
    void oauth.startOAuth();
  };
  const displayName = PROVIDER_CONNECT_REQUIREMENT[provider].displayName;
  let unavailableMessage: string | null = null;
  if (!config.configured && config.selfHosted && config.missingEnvVars.length > 0) {
    unavailableMessage = t('accounts.notConfiguredSelfHosted', { provider: displayName, envVars: config.missingEnvVars.join(', ') });
  } else if (!config.configured) {
    unavailableMessage = t('accounts.notConfiguredProvider', { provider: displayName });
  }
  return {
    onConnect: config.configured ? start : () => undefined,
    connectError: oauth.error,
    connectDisabled: oauth.isLoading,
    unavailableMessage,
    reconnect: config.configured ? start : undefined,
  };
}
