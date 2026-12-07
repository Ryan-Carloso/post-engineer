'use client';

import type { OAuthConnectProvider } from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import { useOAuthProviderConfigured } from '@/lib/oauth-configured-context';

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
  const configured = useOAuthProviderConfigured(provider);
  const { t } = useI18n();
  const start = (): void => {
    void oauth.startOAuth();
  };
  return {
    onConnect: configured ? start : () => undefined,
    connectError: oauth.error,
    connectDisabled: oauth.isLoading,
    unavailableMessage: configured ? null : t('accounts.notConfigured'),
    reconnect: configured ? start : undefined,
  };
}
