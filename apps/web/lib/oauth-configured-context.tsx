'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { OAuthConnectProvider } from '@/lib/contracts/providers';

export interface OAuthProviderConfigEntry {
  configured: boolean;
  missingEnvVars: string[];
}

export interface OAuthProviderConfigValue {
  selfHosted: boolean;
  providers: Record<OAuthConnectProvider, OAuthProviderConfigEntry>;
}

const OAuthConfiguredContext = createContext<OAuthProviderConfigValue | null>(null);

export function OAuthConfiguredProvider({
  configured,
  children,
}: {
  configured: OAuthProviderConfigValue | null;
  children: ReactNode;
}): ReactNode {
  return <OAuthConfiguredContext.Provider value={configured}>{children}</OAuthConfiguredContext.Provider>;
}

export function useOAuthProviderConfig(provider: OAuthConnectProvider): {
  configured: boolean;
  selfHosted: boolean;
  missingEnvVars: string[];
} {
  const value = useContext(OAuthConfiguredContext);
  if (value === null) {
    const configured = true;
    const selfHosted = false;
    const missingEnvVars: string[] = [];
    return { configured, selfHosted, missingEnvVars };
  }
  const entry = value.providers[provider];
  const configured = entry.configured;
  const selfHosted = value.selfHosted;
  const missingEnvVars = entry.missingEnvVars;
  return { configured, selfHosted, missingEnvVars };
}

export function useOAuthProviderConfigured(provider: OAuthConnectProvider): boolean {
  return useOAuthProviderConfig(provider).configured;
}
